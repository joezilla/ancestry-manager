import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { IndexDatabase } from '../index-db/database.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { notifyRefsChanged } from '../transaction/commit-listeners.js';
import { git } from './exec.js';
import { identityConfigArgs, type CommitIdentity } from './identity.js';
import { changedPaths, readIndexHead, refreshIndexForPaths, revParse, writeIndexHead } from './sync.js';
import { kindOfName, readBranchMeta, type BranchKind } from './branch-open.js';

/**
 * Story 31.2, reworked by Story 29.4 (ADR-P6) — branches of the data repo.
 *
 * The checkout stays on main; other branches open beside it as worktrees
 * (`branch-context.ts`). This module holds what works on refs: listing,
 * names, creating from main, discarding (the tip kept as a
 * `discarded/<branch>/<time>` tag), the start-up check that the checkout is
 * on main, and the move of 31.2's `refs/discarded/*` to tags.
 */
export const MAIN_BRANCH = 'main';
export const BRANCH_OPERATION = 'branch-switch';

export class BranchError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 422 | 503 = 409,
    /** Problem Details code, e.g. `branch_not_found`. */
    readonly code: string = status === 404 ? 'branch_not_found' : status === 400 ? 'invalid_branch' : status === 503 ? 'branch_pool_full' : 'branch_conflict',
  ) {
    super(message);
    this.name = 'BranchError';
  }
}

export interface BranchInfo {
  name: string;
  /** Commits on this branch that main doesn't have (Story 29.5: open and review commits not counted). */
  ahead: number;
  /** Commits on main that this branch doesn't have. */
  behind: number;
}

export interface BranchStatus {
  /** null when HEAD is detached. */
  current: string | null;
  branches: BranchInfo[];
}

/** The branch HEAD points at, or null (detached HEAD, or no commits). */
export async function currentBranch(repo: string): Promise<string | null> {
  try {
    return (await git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Review 29.5 — count `git log --format=%s` lines that are not a branch's open
 * or review commit (spec §11: `branch(open): ` / `branch(review): `).
 */
export function countWorkSubjects(subjects: string): number {
  // Story 29.6 — an update from main (`branch(update): `) is bookkeeping too.
  return subjects.split('\n').filter((s) => s && !s.startsWith('branch(open): ') && !s.startsWith('branch(review): ') && !s.startsWith('branch(update): ')).length;
}

async function counts(repo: string, branch: string): Promise<{ ahead: number; behind: number }> {
  if (branch === MAIN_BRANCH) return { ahead: 0, behind: 0 };
  try {
    // Story 29.5 — `ahead` counts commits that changed something: a branch's
    // open and review commits (empty, spec §11) are left out.
    // Review 29.5: judged by the subject only (`--grep` matches any body line).
    const [aheadOut, behindOut] = await Promise.all([
      git(repo, ['log', '--format=%s', `refs/heads/${MAIN_BRANCH}..refs/heads/${branch}`]),
      git(repo, ['rev-list', '--count', `refs/heads/${branch}..refs/heads/${MAIN_BRANCH}`]),
    ]);
    return { ahead: countWorkSubjects(aheadOut), behind: Number.parseInt(behindOut.trim(), 10) || 0 };
  } catch {
    return { ahead: 0, behind: 0 };
  }
}

export async function branchStatus(repo: string): Promise<BranchStatus> {
  const names = (await git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).split('\n').map((s) => s.trim()).filter(Boolean);
  // main first, then the others alphabetically
  names.sort((a, b) => (a === MAIN_BRANCH ? -1 : b === MAIN_BRANCH ? 1 : a.localeCompare(b)));
  const branches: BranchInfo[] = [];
  for (const name of names) branches.push({ name, ...(await counts(repo, name)) });
  return { current: await currentBranch(repo), branches };
}

/**
 * Review 35.6 — the longest branch name a request may carry. It bounds the
 * input only: git has no length rule, and a branch made outside the app (the
 * git CLI, another clone) must stay reachable, so it is far above what the app
 * makes (`validBranchName`: 100).
 */
export const BRANCH_NAME_INPUT_MAX = 1024;

/**
 * Story 35.6 (I-16), reworked by review 35.6 — a branch name's shape, without
 * git: exactly what `git check-ref-format --branch` accepts (so every existing
 * branch stays reachable: `ai/…`, `work/<user>/…`, `hypo/…`, dots, non-ASCII
 * letters and spaces, `@` and `#` inside a name), which already refuses all
 * revision syntax (`main~1`, `a..b`, `@{1}`, `HEAD^`, `a:b`), plus `@` and
 * `HEAD` alone, so a name from a request never reaches git as a revision.
 * Refused: ASCII control characters, space, `~ ^ : ? * [ \\`, `..`, `@{`,
 * `//`; a leading `-` or `/`; a component starting with `.` or ending in
 * `.lock`; a trailing `/` or `.`; more than {@link BRANCH_NAME_INPUT_MAX}
 * characters.
 */
export function isBranchNameShape(name: unknown): name is string {
  if (typeof name !== 'string' || name.length === 0 || name.length > BRANCH_NAME_INPUT_MAX || name === '@' || name === 'HEAD') return false;
  // Git refuses bytes below 0x20 (space included) and DEL; other Unicode (a no-break space, umlauts) is fine.
  // eslint-disable-next-line no-control-regex -- control characters are refused on purpose
  if (/[\x00-\x20\x7F~^:?*[\\]/.test(name)) return false;
  if (name.includes('..') || name.includes('@{') || name.includes('//')) return false;
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false;
  return name.split('/').every((part) => part.length > 0 && !part.startsWith('.') && !part.endsWith('.lock'));
}

/** A branch name git accepts, that doesn't look like an option, and isn't too long. */
export async function validBranchName(repo: string, name: string): Promise<boolean> {
  if (!name || name.length > 100 || name.startsWith('-') || /\s/.test(name)) return false;
  try {
    await git(repo, ['check-ref-format', '--branch', name]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Why the checkout can't change now, or null. Changed tracked files, or new
 * files under staging/ (an open batch's proposals, not committed yet), would
 * be carried over to the other branch.
 */
export async function workingTreeProblem(repo: string): Promise<string | null> {
  const lines = (await git(repo, ['status', '--porcelain', '--untracked-files=all'])).split('\n').filter(Boolean);
  const tracked = lines.filter((l) => !l.startsWith('??'));
  if (tracked.length) return `the data repo has ${tracked.length} uncommitted change${tracked.length === 1 ? '' : 's'}; commit or undo them first`;
  if (lines.some((l) => l.slice(3).startsWith('staging/'))) return 'an AI batch is still open (its proposals are not committed yet); end the batch first';
  return null;
}

/**
 * Local mode, at start: bring the index in line with HEAD if it changed while
 * the app was stopped (e.g. `git checkout` by hand). With no record yet, the
 * current HEAD is recorded as is (no surprise full rebuild).
 */
export async function catchUpLocalIndex(repo: string, index: IndexDatabase): Promise<{ action: 'none' | 'recorded' | 'refreshed'; paths?: number }> {
  const head = await revParse(repo, 'HEAD');
  if (!head) return { action: 'none' };
  const recorded = await readIndexHead(repo);
  if (recorded === head) return { action: 'none' };
  const known = recorded ? await revParse(repo, recorded) : null;
  if (!known) {
    await writeIndexHead(repo, head);
    return { action: 'recorded' };
  }
  const paths = await changedPaths(repo, known, head);
  await refreshIndexForPaths(index, repo, paths);
  await writeIndexHead(repo, head);
  return { action: 'refreshed', paths: paths.length };
}

/**
 * Blob clean-up only sees the checked-out branch's records: on another branch,
 * files used only on main would look unused. Why deleting must wait, or null.
 */
export async function notOnMainReason(repo: string): Promise<string | null> {
  const branch = await currentBranch(repo);
  if (branch === null || branch === MAIN_BRANCH) return null;
  if (!(await revParse(repo, `refs/heads/${MAIN_BRANCH}`))) return null; // a repo without main: nothing to protect
  return `the data repo is on branch "${branch}", so files used only on main would look unused; switch to main first (nothing was deleted)`;
}

/** Names a branch may not take: main, and the tag namespaces of ADR-P6. */
const RESERVED = /^(snap|discarded|merged)\//;

/** One line for a tag message field: whitespace runs and control characters become one space. */
// eslint-disable-next-line no-control-regex -- control characters are removed on purpose
const oneLine = (text: string) => text.replace(/[\s\x00-\x1F\x7F]+/g, ' ').trim();

/** Story 29.4 — a new branch from main, or from another branch (no checkout). */
export async function createBranch(mainRoot: string, name: string, opts: { from?: string } = {}): Promise<{ name: string }> {
  const from = opts.from ?? MAIN_BRANCH;
  if (name === MAIN_BRANCH || RESERVED.test(name) || !(await validBranchName(mainRoot, name))) throw new BranchError(`"${name}" is not a usable branch name`, 400, 'invalid_branch');
  const made = await withRepoWriteLock(mainRoot, 'refs', async () => {
    if (!(await revParse(mainRoot, `refs/heads/${from}`))) {
      throw from === MAIN_BRANCH ? new BranchError('the data repo has no main branch to start from') : new BranchError(`there is no branch named "${from}"`, 404, 'branch_not_found');
    }
    if ((await revParse(mainRoot, `refs/heads/${name}`)) !== null) throw new BranchError(`a branch named "${name}" already exists`, 409, 'branch_exists');
    try {
      await git(mainRoot, ['branch', name, `refs/heads/${from}`]);
    } catch (err) {
      // What is left is a name that clashes with another (a/b vs a/b/c); anything else is a real failure.
      if (/already exists|cannot lock ref/i.test((err as Error).message)) throw new BranchError(`"${name}" clashes with an existing branch name`, 409, 'branch_exists');
      throw err;
    }
    return { name };
  });
  notifyRefsChanged(mainRoot); // review 29.10: backed up soon
  return made;
}

export interface DiscardOptions {
  reasoning: string;
  /** Who discards, for the tag message. */
  by: string;
  identity?: CommitIdentity;
  now?: () => Date;
  /** Closes and removes the branch's worktree; throws if it has uncommitted changes. */
  forget: (name: string) => Promise<void>;
}

/**
 * Story 29.4 — throw a branch away. Its worktree goes first (refused when it
 * has uncommitted changes or a write is running, before anything changes),
 * then the tip — read only now (35.4) — is kept as the annotated tag
 * `discarded/<name>/<time>` and the branch is deleted.
 */
export async function discardBranch(mainRoot: string, name: string, opts: DiscardOptions): Promise<{ discarded_tag: string }> {
  if (name === MAIN_BRANCH) throw new BranchError('main is never discarded', 409, 'branch_conflict');
  const reasoning = opts.reasoning.replace(/\r\n?/g, '\n').trim();
  if (!reasoning) throw new BranchError('say why the branch is discarded', 400, 'reasoning_required');
  // Review 29.8 — the reasoning goes into the tag's message, which the discarded list parses: no control characters.
  // eslint-disable-next-line no-control-regex -- control characters are refused on purpose
  if (/[\x00-\x08\x0B-\x1F\x7F]/.test(reasoning)) throw new BranchError('the reasoning contains control characters', 400, 'invalid_reasoning');
  const done = await withRepoWriteLock(mainRoot, 'refs', async () => {
    if (!(await revParse(mainRoot, `refs/heads/${name}`))) throw new BranchError(`there is no branch named "${name}"`, 404, 'branch_not_found');
    // Review 35.4 — what can fail is tried before anything changes (Review 29.8: a failure stops the
    // discard): the branch's open commit reads, the tag name is free, the message file can be made.
    await readBranchMeta(mainRoot, name);
    const time = (opts.now ?? (() => new Date()))().toISOString().replace(/[:.]/g, '-');
    const tag = `discarded/${name}/${time}`;
    if (await revParse(mainRoot, `refs/tags/${tag}`)) throw new BranchError(`a tag named "${tag}" already exists; try again (nothing was changed)`, 409, 'branch_conflict');
    const msgDir = await mkdtemp(path.join(tmpdir(), 'ancestry-tag-'));
    try {
      // Story 35.4 (I-6) — block writes first: `forget` refuses while a write holds the branch and
      // closes its worktree (reopening needs this lock), so the tip read below is the last one.
      await opts.forget(name);
      const tip = await revParse(mainRoot, `refs/heads/${name}`);
      if (!tip) throw new BranchError(`there is no branch named "${name}"`, 404, 'branch_not_found');
      // Story 29.8 (D5) — the title and kind travel with the discarded tip, so an
      // abandoned hypothesis keeps its statement in the list (the tag can't be
      // amended later, so it is never written without them); read again for the final tip.
      const meta = await readBranchMeta(mainRoot, name);
      // Review 29.8 — a hypothesis promoted with "keep open" and then abandoned:
      // the tag says so (the newest `merged/<name>/…` tag its tip contains).
      const promoted = (await git(mainRoot, ['for-each-ref', '--merged', tip, '--sort=-refname', '--format=%(refname:short)', `refs/tags/merged/${name}/`]))
        .split('\n')
        .map((s) => s.trim())
        .find(Boolean);
      const msg = path.join(msgDir, 'msg');
      const body = reasoning.split('\n').map((l) => `  ${l}`).join('\n');
      const extra = [
        meta.title ? `branch_title: ${oneLine(meta.title)}\n` : '',
        meta.open_commit ? `branch_kind: ${meta.kind}\n` : '',
        promoted ? `promoted_before: ${promoted}\n` : '',
      ].join('');
      await writeFile(msg, `branch(discard): ${name}\n\nreasoning: |\n${body}\ndiscarded_by: ${oneLine(opts.by)}\n${extra}`);
      await git(mainRoot, [...identityConfigArgs(opts.identity), 'tag', '-a', tag, '-F', msg, tip]);
    } finally {
      await rm(msgDir, { recursive: true, force: true });
    }
    await git(mainRoot, ['branch', '-D', name]);
    return { discarded_tag: tag };
  });
  notifyRefsChanged(mainRoot); // review 29.10: the tag is pushed and the remote branch removed soon
  return done;
}

export interface DiscardedBranch {
  /** The tag's name, `discarded/<branch>/<time>`. */
  tag: string;
  branch: string;
  title: string | null;
  kind: BranchKind;
  reasoning: string | null;
  discarded_by: string | null;
  /** ISO time: from the tag's name, else the tagger date (the commit's for a lightweight tag). */
  discarded_at: string | null;
  /** The commit the tag keeps. */
  tip: string;
  /** Review 29.8 — the `merged/…` tag of an earlier promote (merge with "keep open") of this branch, else null. */
  promoted_before: string | null;
}

const DISCARDED_NAME = /^discarded\/(.+)\/(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)(-[0-9a-f]{8})?$/;
const DISCARD_SUBJECT = 'branch(discard): ';

/**
 * Review 29.8 — the fields of a discard tag's message, read only from a
 * message the app wrote (subject `branch(discard): `): the indented reasoning
 * block, then the `key: value` lines after it. Anything else (a hand-made
 * tag's text) is not read as fields.
 */
function readDiscardMessage(contents: string): { reasoning: string | null; fields: Map<string, string> } {
  const fields = new Map<string, string>();
  const lines = contents.replace(/\r/g, '').split('\n');
  if (!lines[0]?.startsWith(DISCARD_SUBJECT)) return { reasoning: null, fields };
  const at = lines.indexOf('reasoning: |');
  if (at < 0) return { reasoning: null, fields };
  const body: string[] = [];
  let i = at + 1;
  for (; i < lines.length && (lines[i]!.startsWith('  ') || lines[i] === ''); i++) body.push(lines[i]!.slice(2));
  for (; i < lines.length; i++) {
    const m = /^([a-z_]+): (.*)$/.exec(lines[i]!);
    if (m && !fields.has(m[1]!)) fields.set(m[1]!, m[2]!.trim());
  }
  return { reasoning: body.join('\n').replace(/\n+$/, '') || null, fields };
}

/**
 * Story 29.8 (D4) — every `refs/tags/discarded/*` tag, newest first: the branch
 * it kept, the reasoning, who and when (annotated tags), the title and kind the
 * tag recorded (else the kind from the name). One `for-each-ref`. Review 29.8:
 * `tag` reads that one tag only (a deep link to one older than the list's limit).
 */
export async function listDiscardedBranches(mainRoot: string, opts: { kind?: BranchKind; limit?: number; tag?: string } = {}): Promise<DiscardedBranch[]> {
  if (opts.tag !== undefined && (!opts.tag.startsWith('discarded/') || !(await validBranchName(mainRoot, opts.tag)))) return [];
  // Fields end with NUL; a record ends with NUL, SOH, NUL (review 29.8: a lone
  // control character in a hand-made tag's message can't split a record).
  const SEP = '\u0000';
  const REC = '\u0000\u0001\u0000';
  const out = await git(mainRoot, [
    'for-each-ref',
    '--format=%(refname:short)%00%(objecttype)%00%(*objectname)%00%(objectname)%00%(creatordate:iso-strict)%00%(contents)%00%01%00',
    opts.tag !== undefined ? `refs/tags/${opts.tag}` : 'refs/tags/discarded/',
  ]);
  const list: DiscardedBranch[] = [];
  for (const rec of out.split(REC)) {
    const r = rec.replace(/^\n/, '');
    if (!r) continue;
    const [tag = '', type = '', peeled = '', obj = '', date = '', ...rest] = r.split(SEP);
    if (opts.tag !== undefined && tag !== opts.tag) continue;
    const m = DISCARDED_NAME.exec(tag) ?? /^discarded\/(.+)$/.exec(tag);
    if (!m) continue;
    const branch = m[1]!;
    const annotated = type === 'tag';
    const { reasoning, fields } = annotated ? readDiscardMessage(rest.join(SEP)) : { reasoning: null, fields: new Map<string, string>() };
    const k = fields.get('branch_kind');
    const kind: BranchKind = k === 'ai' || k === 'hypo' || k === 'work' || k === 'plain' ? k : kindOfName(branch);
    if (opts.kind && kind !== opts.kind) continue;
    // The time in the tag's name is when it was discarded (the tagger date of a
    // migrated or hand-made tag may be the commit's); else the date git gives.
    const named = m[2] ? m[2].replace(/^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, '$1:$2:$3.$4Z') : null;
    const when = named ? new Date(named) : date ? new Date(date) : null;
    list.push({
      tag,
      branch,
      title: fields.get('branch_title') || null,
      kind,
      reasoning,
      discarded_by: fields.get('discarded_by') || null,
      discarded_at: when && !Number.isNaN(when.getTime()) ? when.toISOString() : null,
      tip: (annotated ? peeled : obj) || obj,
      promoted_before: fields.get('promoted_before') || null,
    });
  }
  list.sort((a, b) => (b.discarded_at ?? '').localeCompare(a.discarded_at ?? '') || a.tag.localeCompare(b.tag));
  return opts.limit !== undefined ? list.slice(0, opts.limit) : list;
}

/**
 * Story 29.4 — at start the checkout must be on main (branches open beside it).
 * A clean checkout on another branch moves to main; a detached HEAD or
 * uncommitted changes refuse to start. Then stale worktree entries are pruned.
 */
export async function ensureMainCheckout(mainRoot: string): Promise<{ action: 'none' | 'moved-to-main'; previous_branch_key?: string }> {
  if (!(await revParse(mainRoot, `refs/heads/${MAIN_BRANCH}`))) return { action: 'none' }; // a repo without main (empty or brand new)
  const branch = await currentBranch(mainRoot);
  let action: 'none' | 'moved-to-main' = 'none';
  let previous: string | undefined;
  if (branch !== MAIN_BRANCH) {
    if (branch === null) throw new BranchError('the data repo has a detached HEAD; check out main first (git checkout main)', 409, 'checkout_not_main');
    const problem = await workingTreeProblem(mainRoot);
    if (problem) throw new BranchError(`the data repo is on branch "${branch}" and ${problem.replace(/^the data repo has/, 'has')}; branches now open beside main, so check out main first`, 409, 'checkout_not_main');
    await git(mainRoot, ['checkout', '--quiet', MAIN_BRANCH]);
    action = 'moved-to-main';
    previous = createHash('sha256').update(`refs/heads/${branch}`).digest('hex').slice(0, 12);
  }
  await git(mainRoot, ['worktree', 'prune']);
  return previous ? { action, previous_branch_key: previous } : { action };
}

/** Story 29.4 — 31.2's `refs/discarded/<b>/<t>` become tags `discarded/<b>/<t>` (NFR28). */
export async function migrateDiscardedRefs(mainRoot: string): Promise<number> {
  const refs = (await git(mainRoot, ['for-each-ref', '--format=%(refname)', 'refs/discarded/'])).split('\n').map((s) => s.trim()).filter(Boolean);
  let moved = 0;
  for (const ref of refs) {
    const sha = (await git(mainRoot, ['rev-parse', ref])).trim();
    let tag = `refs/tags/${ref.slice('refs/'.length)}`;
    const have = await revParse(mainRoot, tag);
    // A tag of that name for another commit: keep both (never drop a discarded tip).
    if (have !== null && have !== sha) tag = `${tag}-${sha.slice(0, 8)}`;
    if ((await revParse(mainRoot, tag)) === null) await git(mainRoot, ['update-ref', tag, sha]);
    if ((await revParse(mainRoot, tag)) !== sha) continue; // could not keep it: leave the old ref
    await git(mainRoot, ['update-ref', '-d', ref]);
    moved++;
  }
  return moved;
}
