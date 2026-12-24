/**
 * Story 23.5 — repository statistics: git activity and storage.
 * (Archive contents and tree shape come from the quality pass, compute.ts.)
 *
 * Both are cached for 10 minutes; activity is also dropped on every commit.
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { git, onCommitted } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';

export interface ActivityStats {
  weeks: Array<{ week: string; you: number; agents: number }>;
  by_author: Array<{ author: string; commits: number }>;
  by_operation: Array<{ operation: string; commits: number }>;
  recent: Array<{ date: string; subject: string; author: string }>;
  total_commits: number;
  commits_last_year: number;
  first_commit: string | null;
}

export interface StorageStats {
  total_bytes: number;
  files: number;
  by_area: Array<{ area: string; bytes: number; files: number }>;
  attachments_by_kind: Array<{ kind: 'images' | 'documents' | 'other'; bytes: number; files: number }>;
  largest: Array<{ path: string; bytes: number }>;
  git_bytes: number;
}

const TTL_MS = 10 * 60 * 1000;
interface Cached<T> {
  at: number;
  value: T;
}
interface LogEntry {
  date: string;
  subject: string;
  provenance?: string;
}
/**
 * Story 25.3 — the parsed history behind the activity stats, so a new commit
 * costs one `git log <head>..HEAD` instead of re-reading the whole year.
 */
interface ActivityLog {
  head: string;
  entries: LogEntry[];
  total: number;
  first: string | null;
}
interface State {
  activity?: Cached<ActivityStats>;
  activityLog?: ActivityLog;
  /** Set by the commit listener: the cached summary is out of date. */
  activityStale?: boolean;
  /** When HEAD was last confirmed unchanged (for commits that don't notify). */
  activityCheckedAt?: number;
  /** One refresh at a time per state, shared by concurrent callers. */
  activityRefresh?: Promise<ActivityStats>;
  storage?: Cached<StorageStats>;
  unsubscribe?: () => void;
}
const states = new WeakMap<ServerContext, State>();
function stateFor(ctx: ServerContext): State {
  let s = states.get(ctx);
  if (!s) {
    const st: State = {};
    st.unsubscribe = onCommitted(ctx.dataRepoRoot, () => {
      // Story 25.3: keep the parsed history; the next read adds new commits.
      st.activityStale = true;
    });
    states.set(ctx, (s = st));
  }
  return s;
}
export function disposeStats(ctx: ServerContext): void {
  states.get(ctx)?.unsubscribe?.();
  states.delete(ctx);
}

/* ------------------------------------------------------------ activity */

/** "agent:claude-opus-5-5@2026-12-21/person-review-bulk" → "claude-opus-5-5 (person-review-bulk)"; "human" → "you". */
export function authorLabel(provenance: string | undefined): { label: string; agent: boolean } {
  const p = (provenance ?? 'human').trim();
  if (!p || p === 'human') return { label: 'you', agent: false };
  const m = /^agent:([^@/]+)(?:@[^/]*)?(?:\/(.+))?$/.exec(p);
  if (!m) return { label: p, agent: true };
  if (m[1] === 'human-ui') return { label: 'you', agent: false };
  return { label: m[2] ? `${m[1]} (${m[2]})` : m[1]!, agent: true };
}

/** Commit subject "approve(bulk-chunk): …" → a plain operation group. */
export function operationGroup(subject: string): string {
  const op = (/^([a-z_]+)/.exec(subject)?.[1] ?? 'other').toLowerCase();
  if (op === 'stage' || op === 'staged') return 'proposed';
  if (op === 'approve' || op === 'approved') return 'approved';
  if (op === 'reject' || op === 'rejected') return 'rejected';
  if (op.endsWith('_todo')) return 'to-dos';
  if (op.includes('saved_view')) return 'saved views';
  if (op.includes('attachment') || op === 'attachments') return 'media';
  return 'other';
}

/** Monday of the ISO week, as YYYY-MM-DD (UTC). */
export function weekOf(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

export function summariseLog(
  entries: Array<{ date: string; subject: string; provenance?: string }>,
  nowIso: string,
): Omit<ActivityStats, 'total_commits' | 'first_commit'> {
  const weeks = new Map<string, { you: number; agents: number }>();
  const now = new Date(nowIso);
  for (let i = 51; i >= 0; i--) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - i * 7);
    weeks.set(weekOf(d.toISOString()), { you: 0, agents: 0 });
  }
  const authors = new Map<string, number>(), ops = new Map<string, number>();
  for (const e of entries) {
    const a = authorLabel(e.provenance);
    const w = weeks.get(weekOf(e.date));
    if (w) w[a.agent ? 'agents' : 'you'] += 1;
    authors.set(a.label, (authors.get(a.label) ?? 0) + 1);
    const g = operationGroup(e.subject);
    ops.set(g, (ops.get(g) ?? 0) + 1);
  }
  const sorted = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1]);
  return {
    weeks: [...weeks.entries()].map(([week, v]) => ({ week, ...v })),
    by_author: sorted(authors).map(([author, commits]) => ({ author, commits })),
    by_operation: sorted(ops).map(([operation, commits]) => ({ operation, commits })),
    recent: entries.slice(0, 10).map((e) => ({ date: e.date, subject: e.subject, author: authorLabel(e.provenance).label })),
    commits_last_year: entries.length,
  };
}

const RS = '\x1e', FS = '\x1f';

function parseLog(raw: string): LogEntry[] {
  return raw
    .split(RS)
    .filter((r) => r.trim())
    .map((r) => {
      const [date, subject, body] = r.split(FS);
      const prov = /^provenance:\s*(.+)$/m.exec(body ?? '')?.[1]?.trim();
      return { date: (date ?? '').trim(), subject: (subject ?? '').trim(), ...(prov ? { provenance: prov } : {}) };
    });
}

const LOG_FORMAT = `--format=${RS}%cI${FS}%s${FS}%b`;

async function readFullLog(ctx: ServerContext, head: string, sinceIso: string): Promise<ActivityLog> {
  const raw = await git(ctx.dataRepoRoot, ['log', `--since=${sinceIso}`, LOG_FORMAT, head]);
  const total = Number.parseInt((await git(ctx.dataRepoRoot, ['rev-list', '--count', head])).trim(), 10) || 0;
  const first = (await git(ctx.dataRepoRoot, ['log', '--reverse', '--format=%cI', '--max-parents=0', head])).trim().split('\n')[0] || null;
  return { head, entries: parseLog(raw), total, first };
}

/** New commits since the cached head, or null when a full read is needed (no cache, history rewritten). */
async function readNewCommits(ctx: ServerContext, cached: ActivityLog, head: string): Promise<ActivityLog | null> {
  if (cached.head === head) return cached;
  try {
    await git(ctx.dataRepoRoot, ['merge-base', '--is-ancestor', cached.head, head]);
  } catch {
    return null; // not an ancestor (rewrite) or unknown object
  }
  const added = parseLog(await git(ctx.dataRepoRoot, ['log', LOG_FORMAT, `${cached.head}..${head}`]));
  return { head, entries: [...added, ...cached.entries], total: cached.total + added.length, first: cached.first };
}

/**
 * Story 25.3 — after a commit, a summary computed less than this long ago is
 * still served: a year of activity doesn't need to reflect the last few
 * seconds, and during an AI batch (a commit every ~100 ms) refreshing on
 * every request kept the page slow.
 */
let STALE_REUSE_MS = 5_000;
/** Test-only: change the stale-reuse window (0 = always refresh after a commit). */
export function setStatsStaleReuseMsForTests(ms: number | undefined): void {
  STALE_REUSE_MS = ms ?? 5_000;
}

export async function getActivity(ctx: ServerContext): Promise<ActivityStats> {
  const st = stateFor(ctx);
  if (st.activity) {
    const age = Date.now() - Math.max(st.activity.at, st.activityCheckedAt ?? 0);
    // A summary computed (or confirmed) moments ago is served as is.
    if (age < STALE_REUSE_MS) return st.activity.value;
    if (!st.activityStale && Date.now() - st.activity.at < TTL_MS && st.activityLog) {
      // 25.3 review: chunk flushes and bulk commits don't notify the commit
      // listener — a cheap HEAD check (at most every STALE_REUSE_MS) catches them.
      const head = await git(ctx.dataRepoRoot, ['rev-parse', 'HEAD']).then((h) => h.trim(), () => null);
      if (head !== null && head === st.activityLog.head) {
        st.activityCheckedAt = Date.now();
        return st.activity.value;
      }
    }
  }
  // 25.3 review: concurrent callers share one refresh, so an older result
  // can never overwrite a newer one.
  st.activityRefresh ??= refreshActivity(ctx, st).finally(() => {
    delete st.activityRefresh;
  });
  return st.activityRefresh;
}

async function refreshActivity(ctx: ServerContext, st: State): Promise<ActivityStats> {
  st.activityStale = false;
  const now = ctx.now();
  const sinceMs = new Date(now).getTime() - 365 * 24 * 3600 * 1000;
  const since = new Date(sinceMs).toISOString();
  // A full read when the TTL has run out keeps the first-commit date (and
  // everything else) honest even if incremental reads missed something.
  const ttlExpired = !st.activity || Date.now() - st.activity.at >= TTL_MS;
  let log: ActivityLog;
  try {
    const head = (await git(ctx.dataRepoRoot, ['rev-parse', 'HEAD'])).trim();
    let next: ActivityLog | null = null;
    if (st.activityLog && !ttlExpired) {
      // Any failure of the incremental read falls back to a full read.
      next = await readNewCommits(ctx, st.activityLog, head).catch(() => null);
    }
    next ??= await readFullLog(ctx, head, since);
    // Keep only the last year (the full read's --since does the same); keep
    // entries whose date doesn't parse rather than silently dropping them.
    log = {
      ...next,
      entries: next.entries.filter((e) => {
        const t = new Date(e.date).getTime();
        return Number.isNaN(t) || t >= sinceMs;
      }),
    };
    st.activityLog = log;
  } catch {
    if (st.activity && st.activityLog) {
      // 25.3 review: a transient git failure keeps the previous summary (and
      // retries soon) instead of caching zero commits for the TTL.
      st.activityStale = true;
      st.activityCheckedAt = Date.now();
      return st.activity.value;
    }
    // No commits yet.
    delete st.activityLog;
    log = { head: '', entries: [], total: 0, first: null };
  }
  const value: ActivityStats = { ...summariseLog(log.entries, now), total_commits: log.total, first_commit: log.first };
  st.activity = { at: Date.now(), value };
  delete st.activityCheckedAt;
  return value;
}

/* ------------------------------------------------------------ storage */

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.tif', '.tiff', '.heic', '.bmp']);
const DOC_EXT = new Set(['.pdf', '.doc', '.docx', '.txt', '.rtf', '.odt']);

export async function getStorage(ctx: ServerContext): Promise<StorageStats> {
  const st = stateFor(ctx);
  if (st.storage && Date.now() - st.storage.at < TTL_MS) return st.storage.value;
  const root = ctx.dataRepoRoot;
  const areas = new Map<string, { bytes: number; files: number }>();
  const kinds = { images: { bytes: 0, files: 0 }, documents: { bytes: 0, files: 0 }, other: { bytes: 0, files: 0 } };
  const largest: Array<{ path: string; bytes: number }> = [];
  let total = 0, files = 0;

  async function walk(dir: string, area: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full, area);
      } else if (e.isFile()) {
        let size = 0;
        try {
          size = (await stat(full)).size;
        } catch {
          continue;
        }
        total += size;
        files += 1;
        const a = areas.get(area) ?? { bytes: 0, files: 0 };
        a.bytes += size;
        a.files += 1;
        areas.set(area, a);
        if (area === 'attachments') {
          const ext = path.extname(e.name).toLowerCase();
          const k = IMAGE_EXT.has(ext) ? kinds.images : DOC_EXT.has(ext) ? kinds.documents : kinds.other;
          k.bytes += size;
          k.files += 1;
          const rel = path.relative(root, full).split(path.sep).join('/');
          if (largest.length < 10 || size > largest[largest.length - 1]!.bytes) {
            largest.push({ path: rel, bytes: size });
            largest.sort((x, y) => y.bytes - x.bytes);
            if (largest.length > 10) largest.pop();
          }
        }
      }
    }
  }
  for (const e of await readdir(root, { withFileTypes: true })) {
    if (e.name === '.git' || e.name.startsWith('.')) continue;
    if (e.isDirectory()) await walk(path.join(root, e.name), e.name);
  }
  let gitBytes = 0;
  try {
    const out = await git(root, ['count-objects', '-v']);
    const kib = (k: string) => Number.parseInt(new RegExp(`^${k}:\\s*(\\d+)`, 'm').exec(out)?.[1] ?? '0', 10);
    gitBytes = (kib('size') + kib('size-pack')) * 1024;
  } catch {
    // not a git repo
  }
  const value: StorageStats = {
    total_bytes: total,
    files,
    by_area: [...areas.entries()].map(([area, v]) => ({ area, ...v })).sort((x, y) => y.bytes - x.bytes),
    attachments_by_kind: (['images', 'documents', 'other'] as const).map((kind) => ({ kind, ...kinds[kind] })),
    largest,
    git_bytes: gitBytes,
  };
  st.storage = { at: Date.now(), value };
  return value;
}
