import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { git, gitEnv, gitPerformanceArgs } from '../git/exec.js';
import { parseStagingFile, validateStagedWriteFrontmatter } from './serialize.js';
import type { StagedWriteFrontmatter } from './types.js';
import { USERNAME_RE } from '../auth/store.js';

/**
 * Story 26.9 — decided proposals live in git history, not in `staging/`.
 *
 * The commit that records a decision deletes the staging file and carries
 * machine-readable trailers (`staged_decision`, `staged_request_id` or
 * `staged_request_ids`, `decided_at`, `reasoning_json` and, for an
 * edit-approve, `edited_payload`). The file as it was just before that commit
 * plus those trailers give back the decided proposal. Files that were already
 * decided when they were deleted (the one-time archive, 26.7 stage D) carry
 * their decision themselves.
 *
 * Free-text reasoning is never parsed for the decision.
 */

/** `staging/<batch_id>/<request_id>.md` — the only paths read from history. */
export const STAGING_PATH = /^staging\/[A-Za-z0-9_-]{1,100}\/[0-9A-HJKMNP-TV-Z]{26}\.md$/;

export interface DecisionTrailer {
  decision: 'approve' | 'reject';
  /** The human reasoning, exactly as typed (from `reasoning_json` when present). */
  reasoning: string | null;
  /** Edit-approve only: the payload that was applied. */
  editedPayload?: unknown;
  /** When the decision was made (absent in older commits: use the author date). */
  decidedAt?: string;
  /** Story 27.3 — who decided (auth mode only; absent in local mode and older commits). */
  decidedBy?: string;
}

/** Decode a value written by `encodeTrailerJson`. */
function decodeTrailerJson(value: string): unknown {
  return JSON.parse(value);
}

/**
 * JSON on one line, safe as a commit trailer: JSON.stringify escapes every
 * control character except DEL; DEL and the Unicode line separators are
 * escaped here.
 */
export function encodeTrailerJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/\x7F/g, '\\u007f')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

interface DecisionRecord {
  decision: 'approve' | 'reject';
  keys: Map<string, string>;
  blockLines: string[] | null;
  lineReasoning: string | null;
}

/**
 * Parse the decision trailers of a commit message. Returns request_id →
 * decision.
 *
 * - Keys are read only at the start of a line and outside the indented
 *   `reasoning: |` block, so reasoning text can never forge a decision (each
 *   block line is indented; a bulk reasoning is one line without control
 *   characters).
 * - Each `staged_decision:` line starts a new decision record, so a message
 *   that holds several decision commits (a squash) gives every one of them.
 *   Within a record the first occurrence of a key wins; across records the
 *   first decision for a request_id wins.
 * - The reasoning comes from `reasoning_json` (exact) when present; older
 *   messages fall back to the `reasoning:` block or line (git's message
 *   cleanup turns blank block lines into empty lines; they are kept).
 */
export function parseDecisionTrailers(message: string): Map<string, DecisionTrailer> {
  const out = new Map<string, DecisionTrailer>();
  const records: DecisionRecord[] = [];
  let current: DecisionRecord | null = null;
  let inBlock = false;
  for (const line of message.split('\n')) {
    if (inBlock) {
      if (line.startsWith('  ') || line === '') {
        current?.blockLines?.push(line.slice(2));
        continue;
      }
      inBlock = false;
    }
    if (line === 'reasoning: |') {
      inBlock = true;
      if (current && current.blockLines === null) current.blockLines = [];
      continue;
    }
    const m = /^([a-z_]+): ([^\n]*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!;
    const value = m[2]!;
    if (key === 'staged_decision') {
      current = value === 'approve' || value === 'reject' ? { decision: value, keys: new Map(), blockLines: null, lineReasoning: null } : null;
      if (current) records.push(current);
      continue;
    }
    if (!current) continue;
    if (key === 'reasoning') {
      if (current.lineReasoning === null) current.lineReasoning = value;
      continue;
    }
    if (!current.keys.has(key)) current.keys.set(key, value);
  }

  for (const r of records) {
    const decidedAt = r.keys.get('decided_at');
    let reasoning: string | null;
    const json = r.keys.get('reasoning_json');
    if (json !== undefined) {
      const v = decodeTrailerJson(json);
      reasoning = typeof v === 'string' ? v : null;
    } else if (r.blockLines !== null) {
      const lines = [...r.blockLines];
      while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
      reasoning = lines.join('\n');
    } else {
      reasoning = r.lineReasoning;
    }
    const decidedBy = r.keys.get('decided_by');
    const base = {
      decision: r.decision,
      ...(decidedAt !== undefined ? { decidedAt } : {}),
      ...(decidedBy !== undefined && USERNAME_RE.test(decidedBy) ? { decidedBy } : {}),
    };
    const single = r.keys.get('staged_request_id');
    if (single !== undefined) {
      // Older single decisions record `staged_request_id: <id>; <reasoning>`
      // as their reasoning; strip that prefix (git may have trimmed its space).
      if (json === undefined && reasoning !== null) {
        const prefix = `staged_request_id: ${single};`;
        if (reasoning.startsWith(prefix)) reasoning = reasoning.slice(prefix.length).replace(/^ /, '');
      }
      const entry: DecisionTrailer = { ...base, reasoning };
      const edited = r.keys.get('edited_payload');
      if (edited !== undefined) entry.editedPayload = decodeTrailerJson(edited);
      if (!out.has(single)) out.set(single, entry);
      continue;
    }
    const many = r.keys.get('staged_request_ids');
    if (many !== undefined) {
      for (const id of many.split(',').map((s) => s.trim()).filter(Boolean)) {
        if (!out.has(id)) out.set(id, { ...base, reasoning });
      }
    }
  }
  return out;
}

/** One object read by `catFileBatch`: null when git reports it missing. */
type CatFileResult = { type: string; content: Buffer } | null;

/**
 * Read many objects with ONE `git cat-file --batch` process (never one git
 * process per file: 36k files would take minutes). `specs` are object names
 * such as `<sha>` or `<sha>^:<path>`. The output is parsed as it arrives (no
 * second full copy). Throws on any git failure.
 */
export async function catFileBatch(cwd: string, specs: readonly string[]): Promise<CatFileResult[]> {
  if (specs.length === 0) return [];
  for (const s of specs) {
    if (/[\n\r]/.test(s)) throw new Error('cat-file: object names must be single-line');
  }
  const child = spawn('git', [...gitPerformanceArgs(), 'cat-file', '--batch'], { cwd, env: gitEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  const results: CatFileResult[] = [];
  const errChunks: Buffer[] = [];
  let pending: Buffer = Buffer.alloc(0);
  let parseError: Error | null = null;
  const parse = (): void => {
    for (;;) {
      if (results.length >= specs.length) return;
      const nl = pending.indexOf(0x0a);
      if (nl < 0) return;
      const header = pending.subarray(0, nl).toString('utf8');
      if (header.endsWith(' missing') || header.endsWith(' ambiguous')) {
        results.push(null);
        pending = pending.subarray(nl + 1);
        continue;
      }
      const m = /^[0-9a-f]+ (\S+) (\d+)$/.exec(header);
      if (!m) throw new Error(`git cat-file --batch: unexpected header '${header}'`);
      const size = Number(m[2]);
      if (pending.length < nl + 1 + size + 1) return; // wait for the rest
      results.push({ type: m[1]!, content: Buffer.from(pending.subarray(nl + 1, nl + 1 + size)) });
      pending = pending.subarray(nl + 1 + size + 1);
    }
  };
  child.stdout.on('data', (c: Buffer) => {
    if (parseError) return;
    pending = pending.length === 0 ? c : Buffer.concat([pending, c]);
    try {
      parse();
    } catch (err) {
      parseError = err as Error;
      child.kill();
    }
  });
  child.stderr.on('data', (c: Buffer) => errChunks.push(c));
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (parseError) reject(parseError);
      else if (code === 0) resolve();
      else reject(new Error(`git cat-file --batch failed (exit ${code ?? '?'}): ${Buffer.concat(errChunks).toString('utf8')}`));
    });
  });
  child.stdin.on('error', () => {
    // A failing git closes stdin early; the close handler reports the error.
  });
  child.stdin.end(specs.join('\n') + '\n');
  await done;
  if (results.length !== specs.length) throw new Error('git cat-file --batch: output ended early');
  return results;
}

/**
 * A deletion commit as the history walk needs it: its decision trailers,
 * parsed once (a bulk decision names hundreds of request ids; parsing its
 * message once per staging path was quadratic), and its author date.
 */
interface ParsedCommit {
  trailers: Map<string, DecisionTrailer>;
  authorDate: string | null;
}

/** Decision trailers and author date (ISO, UTC) of a raw commit object. */
function parseCommitObject(raw: Buffer): ParsedCommit {
  const text = raw.toString('utf8');
  const split = text.indexOf('\n\n');
  const headers = split >= 0 ? text.slice(0, split) : text;
  const message = split >= 0 ? text.slice(split + 2) : '';
  const author = /^author .* (\d+) [+-]\d{4}$/m.exec(headers);
  return { trailers: parseDecisionTrailers(message), authorDate: author ? new Date(Number(author[1]) * 1000).toISOString() : null };
}

export interface DecidedFromHistory {
  frontmatter: StagedWriteFrontmatter;
  body: string;
  /** Repo-relative staging path (the row's `file_path`). */
  path: string;
  /** The deletion commit whose decision was used. */
  commitSha: string;
  /** Set when the newest deletion recorded no decision and an older one was used. */
  fallbackFrom?: string;
}

/** The `skipped` message for a path none of whose deletions recorded a decision. */
export const NO_DECISION = 'deleted without a recorded decision';

/**
 * Merge a pre-deletion staging file with its deletion commit's decision.
 * Returns an error message when the deletion recorded no decision.
 */
function decide(
  raw: Buffer,
  commit: ParsedCommit,
): { frontmatter: StagedWriteFrontmatter; body: string } | string {
  const parsed = parseStagingFile(raw.toString('utf8'));
  const shapeErr = validateStagedWriteFrontmatter(parsed.frontmatter);
  if (shapeErr) return shapeErr;
  const fm = parsed.frontmatter;
  if (fm.status === 'approved' || fm.status === 'rejected') return { frontmatter: fm, body: parsed.body };
  const trailer = commit.trailers.get(fm.request_id);
  if (!trailer) return NO_DECISION;
  return {
    frontmatter: {
      ...fm,
      ...(trailer.editedPayload !== undefined ? { payload: trailer.editedPayload } : {}),
      status: trailer.decision === 'approve' ? 'approved' : 'rejected',
      human_decision: trailer.decision,
      human_reasoning: trailer.reasoning,
      updated: trailer.decidedAt ?? commit.authorDate ?? fm.updated,
      updated_by: trailer.decidedBy ? { kind: 'human', user: trailer.decidedBy } : { kind: 'human' },
    },
    body: parsed.body,
  };
}

/**
 * True when the repository has a commit at HEAD; false for a fresh repository
 * with an unborn HEAD. Throws when `cwd` is not a repository, or when HEAD
 * does not resolve although the repository has commits (a broken ref is a
 * git failure, never "no history").
 */
export async function repoHasCommits(cwd: string): Promise<boolean> {
  await git(cwd, ['rev-parse', '--git-dir']);
  try {
    await git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    return true;
  } catch {
    const any = await git(cwd, ['rev-list', '-n', '1', '--all']);
    if (any === '') return false;
    throw new Error('git: HEAD does not resolve to a commit although the repository has commits');
  }
}

async function assertFullHistory(cwd: string): Promise<void> {
  if ((await git(cwd, ['rev-parse', '--is-shallow-repository'])) === 'true') {
    throw new Error(
      'staging history: this is a shallow clone; decided proposals are recovered from full history (run `git fetch --unshallow` first)',
    );
  }
}

/** A commit range `from..to`: the commits reachable from `to` but not from `from`. */
export interface CommitRange {
  from: string;
  to: string;
}

/**
 * Every deletion of a staging .md path, newest first (topological order);
 * with `range`, only deletions made by commits in that range.
 */
async function stagingDeletions(cwd: string, relPath?: string, range?: CommitRange): Promise<Array<{ sha: string; path: string }>> {
  if (range && (range.from.startsWith('-') || range.to.startsWith('-'))) throw new Error('staging history: invalid commit range');
  const log = await git(cwd, [
    'log',
    '--full-history',
    '--topo-order',
    '--diff-filter=D',
    '--no-renames',
    '--name-only',
    '--format=%x00%H',
    ...(range ? [`${range.from}..${range.to}`] : []),
    '--',
    relPath ?? 'staging/',
  ]);
  const out: Array<{ sha: string; path: string }> = [];
  let sha: string | null = null;
  for (const line of log.split('\n')) {
    if (line.startsWith('\0')) {
      sha = line.slice(1);
      continue;
    }
    if (sha === null || line === '' || !line.endsWith('.md')) continue;
    out.push({ sha, path: line });
  }
  return out;
}

/** Paths per round of the history walk: bounds the objects held in memory at once. */
export const HISTORY_CHUNK_PATHS = 2000;

export interface HistoryWalkOptions {
  /** Only deletions made by commits in this range (an incremental index refresh). */
  range?: CommitRange;
  /** Paths per chunk (default HISTORY_CHUNK_PATHS); tests use small values. */
  chunkSize?: number;
}

/**
 * Walk every decided proposal recoverable from history, one per staging
 * path, handing each to `onDecided` as soon as it is read. The newest
 * deletion of a path is used; when it recorded no decision (a revert of a
 * revert, a manual `git rm`), the newest OLDER deletion that did is used and
 * reported in `warnings` (owner decision, 26.9 review). Paths with no
 * decision at all (message NO_DECISION), unreadable files and deleted `.md`
 * files outside `staging/<batch>/<request_id>.md` are returned in `skipped`.
 *
 * Memory stays bounded however long the history grows: paths are read in
 * chunks of `chunkSize`, each chunk with its own cat-file batches and commit
 * cache, and nothing of a decided proposal is kept after `onDecided` returns
 * (the 2026-12-30 OOM: holding ~39k decided proposals at once took a 1 GiB
 * container over its limit).
 *
 * Any git failure throws (never read as "no history"); a shallow clone is
 * refused.
 */
export async function forEachDecidedFromHistory(
  dataRepoRoot: string,
  onDecided: (d: DecidedFromHistory) => void,
  opts: HistoryWalkOptions = {},
): Promise<{ skipped: Array<{ path: string; message: string }>; warnings: Array<{ path: string; message: string }> }> {
  const skipped: Array<{ path: string; message: string }> = [];
  const warnings: Array<{ path: string; message: string }> = [];
  if (!(await repoHasCommits(dataRepoRoot))) return { skipped, warnings };
  await assertFullHistory(dataRepoRoot);
  const byPath = new Map<string, string[]>(); // path → deletion shas, newest first
  const oddReported = new Set<string>();
  for (const d of await stagingDeletions(dataRepoRoot, undefined, opts.range)) {
    if (!STAGING_PATH.test(d.path)) {
      if (!oddReported.has(d.path)) {
        oddReported.add(d.path);
        skipped.push({ path: d.path, message: 'not a staging/<batch>/<request_id>.md path; not read' });
      }
      continue;
    }
    const list = byPath.get(d.path);
    if (list) list.push(d.sha);
    else byPath.set(d.path, [d.sha]);
  }
  const allPaths = [...byPath.keys()];
  const chunkSize = Math.max(1, opts.chunkSize ?? HISTORY_CHUNK_PATHS);
  for (let c = 0; c < allPaths.length; c += chunkSize) {
    await walkChunk(dataRepoRoot, allPaths.slice(c, c + chunkSize), byPath, onDecided, skipped, warnings);
  }
  return { skipped, warnings };
}

/** One chunk of the history walk; the commit cache lives only as long as the chunk. */
async function walkChunk(
  dataRepoRoot: string,
  paths: string[],
  byPath: Map<string, string[]>,
  onDecided: (d: DecidedFromHistory) => void,
  skipped: Array<{ path: string; message: string }>,
  warnings: Array<{ path: string; message: string }>,
): Promise<void> {
  const commits = new Map<string, ParsedCommit>();
  const loadCommits = async (shas: string[]): Promise<void> => {
    const need = [...new Set(shas)].filter((s) => !commits.has(s));
    const objs = await catFileBatch(dataRepoRoot, need);
    need.forEach((s, i) => {
      const obj = objs[i];
      if (!obj || obj.type !== 'commit') throw new Error(`staging history: commit ${s} could not be read`);
      commits.set(s, parseCommitObject(obj.content));
    });
  };
  // Round k tries the k-th newest deletion of every path still undecided.
  let open = paths;
  const newestSha = (p: string): string => byPath.get(p)![0]!;
  for (let k = 0; open.length > 0; k++) {
    const round = open.filter((p) => byPath.get(p)!.length > k);
    // Paths with no deletion left stay skipped as "no decision".
    for (const p of open) if (byPath.get(p)!.length <= k) skipped.push({ path: p, message: NO_DECISION });
    if (round.length === 0) break;
    await loadCommits(round.map((p) => byPath.get(p)![k]!));
    const blobs = await catFileBatch(dataRepoRoot, round.map((p) => `${byPath.get(p)![k]}^:${p}`));
    const next: string[] = [];
    round.forEach((p, i) => {
      const sha = byPath.get(p)![k]!;
      const blob = blobs[i];
      blobs[i] = null; // let each blob go as soon as it is read
      if (!blob || blob.type !== 'blob') {
        if (k === 0) skipped.push({ path: p, message: 'file missing in the parent of its deletion commit' });
        else next.push(p);
        return;
      }
      let r: ReturnType<typeof decide>;
      try {
        r = decide(blob.content, commits.get(sha)!);
      } catch (err) {
        skipped.push({ path: p, message: (err as Error).message });
        return;
      }
      if (r === NO_DECISION) {
        next.push(p);
        return;
      }
      if (typeof r === 'string') {
        skipped.push({ path: p, message: r });
        return;
      }
      if (k === 0) onDecided({ ...r, path: p, commitSha: sha });
      else {
        onDecided({ ...r, path: p, commitSha: sha, fallbackFrom: newestSha(p) });
        warnings.push({ path: p, message: `newest deletion ${newestSha(p).slice(0, 8)} recorded no decision; used the decision of ${sha.slice(0, 8)}` });
      }
    });
    open = next;
  }
}

/**
 * Every decided proposal recoverable from history, collected in one array
 * (see `forEachDecidedFromHistory`, which the rebuild uses so it never holds
 * them all at once).
 */
export async function decidedFromHistory(dataRepoRoot: string, opts: HistoryWalkOptions = {}): Promise<{
  decided: DecidedFromHistory[];
  skipped: Array<{ path: string; message: string }>;
  warnings: Array<{ path: string; message: string }>;
}> {
  const decided: DecidedFromHistory[] = [];
  const { skipped, warnings } = await forEachDecidedFromHistory(dataRepoRoot, (d) => decided.push(d), opts);
  return { decided, skipped, warnings };
}

/**
 * One decided proposal, read from history by its staging path (the review
 * detail page), with the same newest-decision fallback as the rebuild.
 * Null when the path was never deleted, or no deletion recorded a decision.
 */
export async function readDecidedStagedWrite(dataRepoRoot: string, relPath: string): Promise<DecidedFromHistory | null> {
  if (!STAGING_PATH.test(relPath)) return null;
  if (!(await repoHasCommits(dataRepoRoot))) return null;
  await assertFullHistory(dataRepoRoot);
  const shas = (await stagingDeletions(dataRepoRoot, relPath)).filter((d) => d.path === relPath).map((d) => d.sha);
  for (const sha of shas) {
    const [commit, blob] = await catFileBatch(dataRepoRoot, [sha, `${sha}^:${relPath}`]);
    if (!commit || commit.type !== 'commit' || !blob || blob.type !== 'blob') continue;
    const r = decide(blob.content, parseCommitObject(commit.content));
    if (r === NO_DECISION) continue;
    if (typeof r === 'string') throw new Error(`staging history: ${relPath}: ${r}`);
    return { ...r, path: relPath, commitSha: sha, ...(sha !== shas[0] ? { fallbackFrom: shas[0]! } : {}) };
  }
  return null;
}

/**
 * A staged write by its staging path, whatever its status: the file on disk
 * (open, or decided but not archived yet), else the decided proposal from
 * history. Null when it is in neither place, or the path is not a staging
 * path. A malformed file throws.
 */
export async function readStagedWriteAnyStatus(
  dataRepoRoot: string,
  relPath: string,
): Promise<{ frontmatter: StagedWriteFrontmatter; body: string } | null> {
  if (!STAGING_PATH.test(relPath)) return null;
  let raw: string | null = null;
  try {
    raw = await readFile(path.join(dataRepoRoot, relPath), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  if (raw !== null) {
    const parsed = parseStagingFile(raw);
    const shapeErr = validateStagedWriteFrontmatter(parsed.frontmatter);
    if (shapeErr) throw new Error(`${relPath}: ${shapeErr}`);
    return parsed;
  }
  return readDecidedStagedWrite(dataRepoRoot, relPath);
}
