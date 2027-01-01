import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { BranchError, MAIN_BRANCH, validBranchName } from './branches.js';
import { git } from './exec.js';
import { identityConfigArgs, type CommitIdentity } from './identity.js';
import { assertSnapshotName, isSnapshotName, snapshotSlug, type SnapshotProvenance } from './snapshots.js';
import { revParse } from './sync.js';

/**
 * Story 29.5 (git-refs-spec §2, §4, §11) — a branch opened for a piece of
 * work: the ref and its **open commit** (title, kind, purpose, who opened it,
 * provenance) made in one step, with no checkout; the **review commit** an
 * agent adds when it is done; and what the app reads back from both
 * (`readBranchMeta`), plus the proposals made on the branch that still wait.
 *
 * Agents open only under `ai/<principal>/…`; the caller (server) decides who
 * is an agent and passes `kind: 'ai'` with the principal.
 */

export type BranchKind = 'ai' | 'hypo' | 'work' | 'plain';
export const BRANCH_TITLE_MAX = 200;
export const BRANCH_PURPOSE_MAX = 2000;
export const BRANCH_SUMMARY_MAX = 2000;
export const OPEN_SUBJECT = 'branch(open): ';
export const REVIEW_SUBJECT = 'branch(review): ';

// eslint-disable-next-line no-control-regex -- control characters are refused on purpose
const CONTROL = /[\x00-\x1F\x7F]/;
// eslint-disable-next-line no-control-regex -- control characters are refused on purpose
const CONTROL_BUT_NEWLINE_TAB = /[\x00-\x08\x0B-\x1F\x7F]/;
/** Names kept for later kinds and for agents (ADR-P6 decision 3). */
const AGENT_PREFIX = 'ai/';

export interface OpenBranchOptions {
  title: string;
  purpose?: string;
  /** `ai`: the name is `ai/<slug(principal)>/<slug(title)>`; `plain`: `name`, else `slug(title)`. */
  kind: 'ai' | 'plain';
  name?: string;
  /** For `kind: 'ai'`: the token name or username the branch belongs to. */
  principal?: string;
  /** `main` (default) or `snap/<slug>`. */
  from?: string;
  /** Who opens it, for `opened_by`. */
  by: string;
  provenance: SnapshotProvenance;
  identity?: CommitIdentity;
  now?: () => Date;
}

export interface OpenedBranch {
  name: string;
  title: string;
  purpose: string | null;
  kind: BranchKind;
  opened_by: string;
  commit: string;
  status: 'opened' | 'exists';
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const block = (text: string) => text.split('\n').map((l) => `  ${l.replace(/\s+$/, '')}`).join('\n');

function provenanceLines(p: SnapshotProvenance): string {
  return p.kind === 'agent'
    ? `provenance:\n  kind: agent\n  model: ${oneLine(p.model)}\n  version: ${oneLine(p.version)}\n  prompt_template_id: ${oneLine(p.prompt_template_id)}`
    : 'provenance: human';
}

/** The kind a branch name implies (branches made before 29.5 have no open commit). */
export function kindOfName(name: string): BranchKind {
  if (name.startsWith(AGENT_PREFIX)) return 'ai';
  if (name.startsWith('hypo/')) return 'hypo';
  if (name.startsWith('work/')) return 'work';
  return 'plain';
}

/** The slug a principal takes in `ai/<principal>/…`; 'agent' when nothing usable is left. */
export function principalSlug(principal: string): string {
  return snapshotSlug(principal) || 'agent';
}

/** The `ai/<principal>/` prefix a principal owns. */
export function agentBranchPrefix(principal: string): string {
  return `${AGENT_PREFIX}${principalSlug(principal)}/`;
}

function checkTitle(raw: unknown): string {
  const title = typeof raw === 'string' ? raw.trim() : '';
  if (!title || title.length > BRANCH_TITLE_MAX || CONTROL.test(title)) {
    throw new BranchError(`the title must be one line of 1–${BRANCH_TITLE_MAX} characters, without control characters`, 400, 'invalid_title');
  }
  return title;
}

function checkText(raw: unknown, max: number, code: string, what: string): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new BranchError(`the ${what} must be text`, 400, code);
  const text = raw.replace(/\r\n?/g, '\n').trim();
  if (!text) return null;
  if (text.length > max) throw new BranchError(`the ${what} is longer than ${max} characters`, 400, code);
  if (CONTROL_BUT_NEWLINE_TAB.test(text)) throw new BranchError(`the ${what} contains control characters`, 400, code);
  return text;
}

function openMessage(o: { title: string; kind: BranchKind; purpose: string | null; by: string; provenance: SnapshotProvenance }): string {
  const lines = [`${OPEN_SUBJECT}${o.title}`, '', `branch_title: ${o.title}`, `branch_kind: ${o.kind}`];
  if (o.purpose) lines.push('branch_purpose: |', block(o.purpose));
  lines.push(`opened_by: ${oneLine(o.by) || 'owner'}`, provenanceLines(o.provenance));
  return `${lines.join('\n')}\n`;
}

async function withMessageFile<T>(text: string, fn: (file: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'ancestry-branch-'));
  try {
    const file = path.join(dir, 'msg');
    await writeFile(file, text);
    return await fn(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function resolveFrom(mainRoot: string, from: unknown): Promise<string> {
  if (from === undefined || from === null || from === '' || from === MAIN_BRANCH) {
    const sha = await revParse(mainRoot, `refs/heads/${MAIN_BRANCH}`);
    if (!sha) throw new BranchError('the data repo has no main branch to start from', 409, 'branch_conflict');
    return sha;
  }
  if (typeof from === 'string' && isSnapshotName(from)) {
    assertSnapshotName(from);
    const sha = await revParse(mainRoot, `refs/tags/${from}^{commit}`);
    if (!sha) throw new BranchError(`there is no snapshot named "${from.slice('snap/'.length)}"`, 404, 'snapshot_not_found');
    return sha;
  }
  throw new BranchError('a branch starts from main or a snapshot (snap/<name>)', 400, 'invalid_ref');
}

/**
 * Open a branch: create `refs/heads/<name>` pointing at a new empty commit
 * (the open commit) on top of `from`, under main's `refs` lock, without a
 * checkout. The same title opened again by the same principal answers the
 * existing branch (`status: 'exists'`); any other holder of the name is
 * `409 branch_exists`.
 */
export async function openBranch(mainRoot: string, opts: OpenBranchOptions): Promise<OpenedBranch> {
  const title = checkTitle(opts.title);
  const purpose = checkText(opts.purpose, BRANCH_PURPOSE_MAX, 'invalid_purpose', 'purpose');
  const slug = snapshotSlug(title);
  let name: string;
  if (opts.kind === 'ai') {
    if (!slug) throw new BranchError('the title needs letters or digits', 400, 'invalid_title');
    name = `${agentBranchPrefix(opts.principal ?? opts.by)}${slug}`;
  } else {
    const given = typeof opts.name === 'string' ? opts.name.trim() : '';
    if (!given && !slug) throw new BranchError('the title needs letters or digits', 400, 'invalid_title');
    name = given || slug;
    if (name.startsWith(AGENT_PREFIX)) throw new BranchError('names under ai/ are for agents’ branches', 400, 'invalid_branch');
  }
  if (name === MAIN_BRANCH || /^(snap|discarded|merged)\//.test(name) || !(await validBranchName(mainRoot, name))) {
    throw new BranchError(`"${name}" is not a usable branch name`, 400, 'invalid_branch');
  }
  const by = oneLine(opts.by) || 'owner';
  return withRepoWriteLock(mainRoot, 'refs', async () => {
    const existing = await revParse(mainRoot, `refs/heads/${name}`);
    if (existing !== null) {
      const meta = await readBranchMeta(mainRoot, name).catch(() => null);
      if (meta && meta.title === title && meta.opened_by === by) {
        return { name, title, purpose: meta.purpose, kind: meta.kind, opened_by: by, commit: meta.open_commit ?? existing, status: 'exists' as const };
      }
      throw new BranchError(`a branch named "${name}" already exists`, 409, 'branch_exists');
    }
    const base = await resolveFrom(mainRoot, opts.from);
    const kind: BranchKind = opts.kind;
    const date = opts.now?.();
    const env = date ? { env: { GIT_AUTHOR_DATE: date.toISOString(), GIT_COMMITTER_DATE: date.toISOString() } } : {};
    const commit = await withMessageFile(openMessage({ title, kind, purpose, by, provenance: opts.provenance }), async (file) =>
      (await git(mainRoot, [...identityConfigArgs(opts.identity), 'commit-tree', `${base}^{tree}`, '-p', base, '-F', file], env)).trim(),
    );
    try {
      // '' as the old value: create only, never move an existing ref.
      await git(mainRoot, ['update-ref', `refs/heads/${name}`, commit, '']);
    } catch (err) {
      if (/already exists|cannot lock ref|unable to resolve|reference already/i.test((err as Error).message)) {
        throw new BranchError(`"${name}" clashes with an existing branch name`, 409, 'branch_exists');
      }
      throw err;
    }
    return { name, title, purpose, kind, opened_by: by, commit, status: 'opened' as const };
  });
}

export interface RequestReviewOptions {
  summary: string;
  by: string;
  identity?: CommitIdentity;
  now?: () => Date;
}

/**
 * Ask for review: an empty commit `branch(review): <summary>` on the branch,
 * made in the branch's own checkout (`root`, the worktree the server opened)
 * under that checkout's write lock.
 */
export async function requestBranchReview(root: string, name: string, opts: RequestReviewOptions): Promise<{ name: string; commit: string; requested_at: string }> {
  if (name === MAIN_BRANCH) throw new BranchError('main is not reviewed as a branch', 409, 'branch_conflict');
  const summary = checkText(opts.summary, BRANCH_SUMMARY_MAX, 'invalid_summary', 'summary');
  if (!summary) throw new BranchError('say what the branch holds (summary)', 400, 'summary_required');
  const first = summary.split('\n')[0]!.trim();
  const subject = first.length > 120 ? `${first.slice(0, 117)}…` : first;
  const msg = `${REVIEW_SUBJECT}${subject}\n\nsummary: |\n${block(summary)}\nreview_requested_by: ${oneLine(opts.by) || 'owner'}\n`;
  const date = opts.now?.() ?? new Date();
  return withRepoWriteLock(root, 'review', async () => {
    const head = (await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')).trim();
    if (head !== name) throw new BranchError(`the checkout is not on branch "${name}"`, 409, 'branch_conflict');
    await withMessageFile(msg, (file) =>
      git(root, [...identityConfigArgs(opts.identity), 'commit', '--allow-empty', '--no-verify', '--cleanup=verbatim', '-F', file], {
        env: { GIT_AUTHOR_DATE: date.toISOString(), GIT_COMMITTER_DATE: date.toISOString() },
      }),
    );
    const commit = (await git(root, ['rev-parse', 'HEAD'])).trim();
    return { name, commit, requested_at: date.toISOString() };
  });
}

export interface BranchReview {
  requested: boolean;
  summary: string | null;
  by: string | null;
  at: string | null;
}

export interface BranchMeta {
  title: string | null;
  purpose: string | null;
  kind: BranchKind;
  opened_by: string | null;
  open_commit: string | null;
  /** The latest review request, or null when none was made. */
  review: BranchReview | null;
  /** Commits ahead of main that are not open or review commits. */
  changes: number;
  /** Proposals made on the branch (staging files added since it left main) not decided yet. */
  pending_proposals: number;
}

const SEP = '\u0000';
const REC = '\u0001';

function readBlock(lines: string[], key: string): string | null {
  const at = lines.indexOf(`${key}: |`);
  if (at < 0) return null;
  const out: string[] = [];
  for (let i = at + 1; i < lines.length && (lines[i]!.startsWith('  ') || lines[i] === ''); i++) out.push(lines[i]!.startsWith('  ') ? lines[i]!.slice(2) : '');
  return out.join('\n').replace(/\n+$/, '') || null;
}

function readLine(lines: string[], key: string): string | null {
  const l = lines.find((x) => x.startsWith(`${key}: `));
  return l ? l.slice(key.length + 2).trim() || null : null;
}

/**
 * What the app shows about a branch, read from git: its open commit, the
 * latest review request (requested while no write came after it), the number
 * of commits with changes, and the proposals made on it that still wait.
 */
export async function readBranchMeta(mainRoot: string, name: string): Promise<BranchMeta> {
  const none: BranchMeta = { title: null, purpose: null, kind: kindOfName(name), opened_by: null, open_commit: null, review: null, changes: 0, pending_proposals: 0 };
  if (name === MAIN_BRANCH) return { ...none, kind: 'plain' };
  const tip = await revParse(mainRoot, `refs/heads/${name}`);
  if (!tip) throw new BranchError(`there is no branch named "${name}"`, 404, 'branch_not_found');
  const out = await git(mainRoot, ['log', '--format=%H%x00%cI%x00%s%x00%B%x01', `refs/heads/${MAIN_BRANCH}..refs/heads/${name}`]).catch(() => '');
  const commits = out
    .split(REC)
    .map((r) => r.replace(/^\n/, ''))
    .filter(Boolean)
    .map((r) => {
      const [sha, date, subject, body] = r.split(SEP);
      return { sha: sha ?? '', date: date ?? '', subject: subject ?? '', body: body ?? '' };
    });
  // Newest first. The open commit is the oldest `branch(open):` one.
  const meta: BranchMeta = { ...none };
  const opens = commits.filter((c) => c.subject.startsWith(OPEN_SUBJECT));
  const open = opens[opens.length - 1];
  if (open) {
    const lines = open.body.replace(/\r/g, '').split('\n');
    meta.title = readLine(lines, 'branch_title') ?? (open.subject.slice(OPEN_SUBJECT.length).trim() || null);
    const k = readLine(lines, 'branch_kind');
    if (k === 'ai' || k === 'hypo' || k === 'work' || k === 'plain') meta.kind = k;
    meta.purpose = readBlock(lines, 'branch_purpose');
    meta.opened_by = readLine(lines, 'opened_by');
    meta.open_commit = open.sha;
  }
  const work = commits.filter((c) => !c.subject.startsWith(OPEN_SUBJECT));
  meta.changes = work.filter((c) => !c.subject.startsWith(REVIEW_SUBJECT)).length;
  const lastReview = work.find((c) => c.subject.startsWith(REVIEW_SUBJECT));
  if (lastReview) {
    const lines = lastReview.body.replace(/\r/g, '').split('\n');
    meta.review = {
      requested: work[0]?.sha === lastReview.sha,
      summary: readBlock(lines, 'summary') ?? (lastReview.subject.slice(REVIEW_SUBJECT.length).trim() || null),
      by: readLine(lines, 'review_requested_by'),
      at: lastReview.date || null,
    };
  }
  meta.pending_proposals = await countBranchProposals(mainRoot, name);
  return meta;
}

/**
 * Proposals made on a branch and not decided: staging files added between the
 * merge base and the tip (a decision deletes its file, Story 26.9). Main's own
 * proposals, copied when the branch left main, never count.
 */
export async function countBranchProposals(mainRoot: string, name: string): Promise<number> {
  if (name === MAIN_BRANCH) return 0;
  let base: string;
  try {
    base = (await git(mainRoot, ['merge-base', `refs/heads/${MAIN_BRANCH}`, `refs/heads/${name}`])).trim();
  } catch {
    return 0;
  }
  if (!base) return 0;
  const out = await git(mainRoot, ['diff', '--name-only', '-z', '--no-renames', '--diff-filter=A', base, `refs/heads/${name}`, '--', 'staging/']);
  return out.split('\0').filter((p) => p.endsWith('.md')).length;
}

/** The commits ahead of main that changed something (open and review commits left out). */
export async function changesAhead(mainRoot: string, name: string): Promise<number> {
  if (name === MAIN_BRANCH) return 0;
  try {
    const out = await git(mainRoot, ['rev-list', '--count', '--invert-grep', `--grep=^branch(open): `, `--grep=^branch(review): `, `refs/heads/${MAIN_BRANCH}..refs/heads/${name}`]);
    return Number.parseInt(out.trim(), 10) || 0;
  } catch {
    return 0;
  }
}
