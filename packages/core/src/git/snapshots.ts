import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { notifyRefsChanged } from '../transaction/commit-listeners.js';
import { pushedRefKnown } from './sync-refs.js';
import { BranchError, MAIN_BRANCH, validBranchName } from './branches.js';
import { git } from './exec.js';
import { identityConfigArgs, type CommitIdentity } from './identity.js';
import { revParse } from './sync.js';

/**
 * Story 29.2 (ADR-P6 decision 7, git-refs-spec §7) — snapshots: annotated tags
 * `refs/tags/snap/<slug>` with a title, the reasoning, provenance and who made
 * them. Never moved; deleted by the owner only (web). Viewing one opens a
 * read-only context in the branch pool (`branch-context.ts`).
 */

export const SNAPSHOT_PREFIX = 'snap/';
export const SNAPSHOT_TITLE_MAX = 200;
export const SNAPSHOT_REASONING_MAX = 2000;
const SLUG_MAX = 60;
export const SNAPSHOT_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

export type SnapshotProvenance = { kind: 'human' } | { kind: 'agent'; model: string; version: string; prompt_template_id: string };

export interface SnapshotInfo {
  slug: string;
  /** `snap/<slug>`: the name to view it with (X-Rootline-Branch, MCP `branch`). */
  name: string;
  title: string;
  reasoning: string | null;
  created_by: string | null;
  provenance_kind: 'human' | 'agent' | null;
  /** ISO time. */
  created_at: string;
  commit: string;
}

export interface CreateSnapshotOptions {
  title: string;
  reasoning: string;
  /** main (default), a branch name or a commit SHA. Tags are refused. */
  at?: string;
  /** The principal, for `created_by`. */
  by: string;
  provenance: SnapshotProvenance;
  identity?: CommitIdentity;
  /** The tagger date (tests); default now. */
  now?: () => Date;
}

/** The slug of a title: lower-case `[a-z0-9-]`, 1–60 characters; '' when nothing is left. */
export function snapshotSlug(title: string): string {
  const flat = title
    .replace(/ß/g, 'ss')
    .replace(/ẞ/g, 'SS')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (flat.length <= SLUG_MAX) return flat;
  const cut = flat.slice(0, SLUG_MAX);
  const dash = cut.lastIndexOf('-');
  return (dash >= 20 ? cut.slice(0, dash) : cut).replace(/-+$/g, '');
}

/** True for `snap/<slug>` view names. */
export function isSnapshotName(name: string): boolean {
  return name.startsWith(SNAPSHOT_PREFIX);
}

/**
 * Review 29.2 — a `snap/` view name is usable only as `snap/` + a slug
 * (`SNAPSHOT_SLUG_PATTERN`): anything else (`snap/x~1`, `snap/x@{1}`,
 * `snap/A`) is refused before it reaches git, `400 invalid_ref`.
 */
export function assertSnapshotName(name: string): void {
  if (!isSnapshotName(name) || !SNAPSHOT_SLUG_PATTERN.test(name.slice(SNAPSHOT_PREFIX.length))) {
    throw new BranchError('not a snapshot name (snap/ and lower-case letters, digits and dashes)', 400, 'invalid_ref');
  }
}

/** C0 controls and DEL (review 29.2: they would break the list parsing). */
// eslint-disable-next-line no-control-regex -- control characters are refused on purpose
const CONTROL = /[\x00-\x1F\x7F]/;
// eslint-disable-next-line no-control-regex -- control characters are refused on purpose
const CONTROL_BUT_NEWLINE_TAB = /[\x00-\x08\x0B-\x1F\x7F]/;
const SHORT_SHA = /^[0-9a-f]{7,40}$/i;

/**
 * Review 29.2 — `at` is main, an existing local branch or a 7–40 hex commit
 * SHA; never a tag (`v1`, `tags/…`, `refs/…`), a revision expression
 * (`~^@:`) or an option (leading `-`). Returns the commit.
 */
async function resolveAt(mainRoot: string, at: unknown): Promise<string> {
  const bad = () => new BranchError('a snapshot is taken of main, a branch or a commit SHA', 400, 'invalid_ref');
  if (typeof at !== 'string') throw bad();
  if (at === MAIN_BRANCH) {
    const sha = await revParse(mainRoot, `refs/heads/${MAIN_BRANCH}`);
    if (!sha) throw new BranchError('main has no commits yet', 404, 'unknown_ref');
    return sha;
  }
  if (!at || at.length > 100 || at.startsWith('-') || at.startsWith('refs/') || /[~^@:\\\s]/.test(at) || /^(snap|discarded|merged|tags)\//.test(at)) throw bad();
  if (!(await validBranchName(mainRoot, at))) throw bad();
  const branch = await revParse(mainRoot, `refs/heads/${at}`);
  if (branch) return branch;
  if (SHORT_SHA.test(at)) {
    const sha = await revParse(mainRoot, at);
    // A tag or branch named like a SHA must not stand in for the commit.
    if (sha && sha.startsWith(at.toLowerCase())) return sha;
  }
  throw new BranchError('no such branch or commit', 404, 'unknown_ref');
}

/**
 * Review 29.2 (Dev Notes) — how many local branches are named `snap/…`
 * (made before 29.4 reserved the prefix). A `snap/` name always means the
 * snapshot, so these are shadowed; the count is logged at start, no names.
 */
export async function countShadowedSnapshotBranches(mainRoot: string): Promise<number> {
  const out = await git(mainRoot, ['for-each-ref', '--format=%(refname)', 'refs/heads/snap/']);
  return out.split('\n').filter((l) => l.trim()).length;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

function messageOf(title: string, reasoning: string, by: string, provenance: SnapshotProvenance): string {
  const body = reasoning.split('\n').map((l) => `  ${l.replace(/\s+$/, '')}`).join('\n');
  const prov =
    provenance.kind === 'agent'
      ? `provenance:\n  kind: agent\n  model: ${oneLine(provenance.model)}\n  version: ${oneLine(provenance.version)}\n  prompt_template_id: ${oneLine(provenance.prompt_template_id)}`
      : 'provenance: human';
  return `${title}\n\nreasoning: |\n${body}\n${prov}\ncreated_by: ${oneLine(by) || 'owner'}\n`;
}

/** Read AC4's body back: reasoning, provenance kind and created_by. Unknown lines are ignored. */
function parseBody(body: string): { reasoning: string | null; created_by: string | null; provenance_kind: 'human' | 'agent' | null } {
  const lines = body.replace(/\r/g, '').split('\n');
  let reasoning: string | null = null;
  let created_by: string | null = null;
  let provenance_kind: 'human' | 'agent' | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === 'reasoning: |') {
      const out: string[] = [];
      while (i + 1 < lines.length && (lines[i + 1]!.startsWith('  ') || lines[i + 1] === '')) {
        i++;
        out.push(lines[i]!.startsWith('  ') ? lines[i]!.slice(2) : '');
      }
      reasoning = out.join('\n').replace(/\n+$/, '');
    } else if (line === 'provenance: human') provenance_kind = 'human';
    else if (line === 'provenance:') provenance_kind = 'agent';
    else if (line.startsWith('created_by: ')) created_by = line.slice('created_by: '.length).trim() || null;
  }
  return { reasoning, created_by, provenance_kind };
}

const FIELD = '\u0000';
const RECORD = '\u0001';
const FORMAT = ['%(refname)', '%(objecttype)', '%(*objectname)', '%(objectname)', '%(taggerdate:iso-strict)', '%(creatordate:iso-strict)', '%(contents:subject)', '%(contents:body)'].join('%00') + '%01';

/** Every snapshot, newest first (one `for-each-ref`). */
export async function listSnapshots(mainRoot: string): Promise<SnapshotInfo[]> {
  const out = await git(mainRoot, ['for-each-ref', '--sort=-creatordate', `--format=${FORMAT}`, 'refs/tags/snap/']);
  const list: SnapshotInfo[] = [];
  for (const raw of out.split(RECORD)) {
    const rec = raw.replace(/^\n/, '');
    if (!rec) continue;
    const [ref, type, peeled, object, taggerDate, creatorDate, subject, body] = rec.split(FIELD);
    if (!ref?.startsWith('refs/tags/snap/')) continue;
    const slug = ref.slice('refs/tags/snap/'.length);
    // Review 29.2 — a tag made by hand with another name can't be viewed, diffed or deleted: not listed.
    if (!SNAPSHOT_SLUG_PATTERN.test(slug)) continue;
    if (type === 'tag') {
      const parsed = parseBody(body ?? '');
      list.push({ slug, name: `${SNAPSHOT_PREFIX}${slug}`, title: subject || slug, ...parsed, created_at: taggerDate || creatorDate || '', commit: peeled || object || '' });
    } else {
      list.push({ slug, name: `${SNAPSHOT_PREFIX}${slug}`, title: slug, reasoning: null, created_by: null, provenance_kind: null, created_at: creatorDate || '', commit: object || '' });
    }
  }
  return list;
}

async function snapshotBySlug(mainRoot: string, slug: string): Promise<SnapshotInfo | null> {
  return (await listSnapshots(mainRoot)).find((s) => s.slug === slug) ?? null;
}

/**
 * Create `snap/<slug>` on the commit `at` names (AC1–AC6). The same title on
 * the same commit answers the existing snapshot (`status: 'exists'`); anything
 * else under that slug is `409 snapshot_exists`. Never moves a tag.
 */
export async function createSnapshot(mainRoot: string, opts: CreateSnapshotOptions): Promise<SnapshotInfo & { status: 'created' | 'exists' }> {
  const title = typeof opts.title === 'string' ? opts.title.trim() : '';
  if (!title || title.length > SNAPSHOT_TITLE_MAX || CONTROL.test(title)) {
    throw new BranchError(`the title must be one line of 1–${SNAPSHOT_TITLE_MAX} characters, without control characters`, 400, 'invalid_title');
  }
  const reasoning = typeof opts.reasoning === 'string' ? opts.reasoning.replace(/\r\n?/g, '\n').trim() : '';
  if (!reasoning) throw new BranchError('say why you take this snapshot (reasoning)', 400, 'reasoning_required');
  if (reasoning.length > SNAPSHOT_REASONING_MAX) throw new BranchError(`the reasoning is longer than ${SNAPSHOT_REASONING_MAX} characters`, 400, 'invalid_reasoning');
  if (CONTROL_BUT_NEWLINE_TAB.test(reasoning)) throw new BranchError('the reasoning contains control characters', 400, 'invalid_reasoning');
  const slug = snapshotSlug(title);
  if (!slug) throw new BranchError('the title needs letters or digits', 400, 'invalid_title');
  const at = opts.at ?? MAIN_BRANCH;
  const tag = `${SNAPSHOT_PREFIX}${slug}`;
  try {
    await git(mainRoot, ['check-ref-format', `refs/tags/${tag}`]);
  } catch {
    throw new BranchError('the title makes no usable snapshot name', 400, 'invalid_title');
  }
  const made = await withRepoWriteLock(mainRoot, 'refs', async () => {
    const sha = await resolveAt(mainRoot, at);
    const have = await snapshotBySlug(mainRoot, slug);
    if (have) {
      if (have.commit === sha && have.title === title) return { ...have, status: 'exists' as const };
      throw new BranchError(`a snapshot named "${slug}" already exists`, 409, 'snapshot_exists');
    }
    // Review 29.10 — deleted here, but its copy stays on GitHub: a new one of that name could never be sent.
    if (await pushedRefKnown(mainRoot, `refs/tags/${tag}`)) {
      throw new BranchError(`a snapshot named "${slug}" was deleted here but is still on GitHub; give this one another title (or delete the old one on GitHub and sync first)`, 409, 'snapshot_exists');
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'ancestry-snap-'));
    try {
      const msg = path.join(dir, 'msg');
      await writeFile(msg, messageOf(title, reasoning, opts.by, opts.provenance));
      // --cleanup=verbatim keeps the reasoning exactly (no comment stripping); never -f.
      const date = opts.now?.();
      await git(mainRoot, [...identityConfigArgs(opts.identity), 'tag', '-a', '--cleanup=verbatim', tag, '-F', msg, sha], date ? { env: { GIT_COMMITTER_DATE: date.toISOString() } } : {});
    } catch (err) {
      if (err instanceof BranchError) throw err;
      if (/already exists|cannot lock ref/i.test((err as Error).message)) throw new BranchError(`a snapshot named "${slug}" already exists`, 409, 'snapshot_exists');
      throw err;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    const created = await snapshotBySlug(mainRoot, slug);
    if (!created) throw new Error('the snapshot tag was not found after creating it');
    return { ...created, status: 'created' as const };
  });
  if (made.status === 'created') notifyRefsChanged(mainRoot); // review 29.10: backed up soon
  return made;
}

export interface DeleteSnapshotOptions {
  /** Closes and removes the snapshot's worktree and index; throws while it is in use. */
  forget: (name: string) => Promise<void>;
  /**
   * Review 29.2 — resolves once an open of this name in progress has finished
   * (`BranchPool.settled`). Awaited before main's lock is taken: an open waits
   * for that lock, so waiting for it inside the lock would deadlock.
   */
  settled?: (name: string) => Promise<void>;
}

/** Delete `snap/<slug>` (owner only, web only): its context goes first, then the tag. */
export async function deleteSnapshot(mainRoot: string, slug: string, opts: DeleteSnapshotOptions): Promise<{ deleted: string }> {
  if (typeof slug !== 'string' || !SNAPSHOT_SLUG_PATTERN.test(slug)) throw new BranchError('not a snapshot name', 400, 'invalid_ref');
  const tag = `${SNAPSHOT_PREFIX}${slug}`;
  await opts.settled?.(tag);
  return withRepoWriteLock(mainRoot, 'refs', async () => {
    try {
      await git(mainRoot, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]);
    } catch {
      throw new BranchError(`there is no snapshot named "${slug}"`, 404, 'snapshot_not_found');
    }
    try {
      await opts.forget(tag);
    } catch (err) {
      if (err instanceof BranchError && (err.code === 'branch_busy' || err.code === 'branch_dirty')) {
        throw new BranchError('the snapshot is being viewed right now; try again shortly (nothing was changed)', 409, 'snapshot_busy');
      }
      throw err;
    }
    await git(mainRoot, ['tag', '-d', tag]);
    return { deleted: tag };
  });
}
