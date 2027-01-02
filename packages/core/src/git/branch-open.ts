import { createHash } from 'node:crypto';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { notifyRefsChanged } from '../transaction/commit-listeners.js';
import { BranchError, currentBranch, MAIN_BRANCH, validBranchName, type BranchInfo } from './branches.js';
import { git } from './exec.js';
import { identityConfigArgs, viaTokenTrailerArgs, viaTokenTrailerLine, type CommitIdentity } from './identity.js';
import { assertSnapshotName, isSnapshotName, snapshotSlug, type SnapshotProvenance } from './snapshots.js';
import { RESERVED_BRANCH_PREFIX } from './ref-names.js';
import { findIndentedBlock, indentBlock, isWorkSubject, oneLine, provenanceLines, readKeyLine, revParse, withMessageFile } from './refs-util.js';

/**
 * git-refs-spec §2, §4, §11 — a branch opened for a piece of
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
/** The two-parent commit `update_branch_from_main` makes on a branch. */
export const UPDATE_SUBJECT = 'branch(update): ';

// eslint-disable-next-line no-control-regex -- control characters are refused on purpose
const CONTROL = /[\x00-\x1F\x7F]/;
// eslint-disable-next-line no-control-regex -- control characters are refused on purpose
const CONTROL_BUT_NEWLINE_TAB = /[\x00-\x08\x0B-\x1F\x7F]/;
/** Names kept for later kinds and for agents (ADR-P6 decision 3). */
const AGENT_PREFIX = 'ai/';
/** Names under `hypo/` are hypotheses (D2). */
export const HYPOTHESIS_PREFIX = 'hypo/';
/** Names under `work/<user>/` are that user's workspaces. */
export const WORK_PREFIX = 'work/';

/**
 * The username a `work/<user>/…` branch belongs to, or null.
 * In any letter case and with or without `refs/heads/` (a
 * case-insensitive file system resolves `Work/anna/main` to anna's loose ref
 * file), lower-cased like every username, so another spelling is still hers.
 */
export function workspaceUserOf(name: string): string | null {
  const m = /^(?:refs\/heads\/)?work\/([^/]+)\/./i.exec(name);
  return m ? m[1]!.toLowerCase() : null;
}

export interface OpenBranchOptions {
  title: string;
  purpose?: string;
  /**
   * `ai`: the name is `ai/<slug(principal)>/<slug(title)>`; `hypo`:
   * `name` (which must be under `hypo/`), else `hypo/<slug(title)>`; `plain`:
   * `name`, else `slug(title)`; `work`: `name` (which must be
   * `work/<user>/<…>`), else `work/<principal>/<slug(title)>` — the server
   * decides whose prefix the caller may use.
   */
  kind: 'ai' | 'hypo' | 'work' | 'plain';
  name?: string;
  /** For `kind: 'ai'`: the token name or username the branch belongs to; for `kind: 'work'`: the username. */
  principal?: string;
  /** `main` (default) or `snap/<slug>`. */
  from?: string;
  /** Who opens it, for `opened_by`. */
  by: string;
  /**
   * A stable key for who opens it (`token:<id>`, `user:<id>`,
   * `owner`), recorded as `opened_by_id` and compared instead of the display
   * name, so two principals whose names look alike never own each other's branch.
   */
  byId?: string;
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


/** The kind a branch name implies (branches made before 29.5 have no open commit). */
export function kindOfName(name: string): BranchKind {
  if (name.startsWith(AGENT_PREFIX)) return 'ai';
  if (name.startsWith(HYPOTHESIS_PREFIX)) return 'hypo';
  if (name.startsWith(WORK_PREFIX)) return 'work';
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
  // Every kind, also when a name is given (AC1).
  if (!/[\p{L}\p{N}]/u.test(title)) throw new BranchError('the title needs letters or digits', 400, 'invalid_title');
  return title;
}

/**
 * The slug a title gives a branch name. A title in a script the
 * slug can't spell (Cyrillic, CJK …) still has letters, so it gets a short
 * stable hash instead of being refused.
 */
function titleSlug(title: string): string {
  return snapshotSlug(title) || `branch-${createHash('sha256').update(title).digest('hex').slice(0, 8)}`;
}

/** Over 120 characters: the first 117 and an ellipsis, never splitting a surrogate pair. */
function cutSubject(text: string): string {
  const chars = Array.from(text);
  return chars.length > 120 ? `${chars.slice(0, 117).join('')}…` : text;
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

function openMessage(o: { title: string; kind: BranchKind; purpose: string | null; by: string; byId?: string | undefined; provenance: SnapshotProvenance; identity?: CommitIdentity | undefined }): string {
  const lines = [`${OPEN_SUBJECT}${o.title}`, '', `branch_title: ${o.title}`, `branch_kind: ${o.kind}`];
  if (o.purpose) lines.push('branch_purpose: |', indentBlock(o.purpose));
  lines.push(`opened_by: ${oneLine(o.by) || 'owner'}`);
  if (o.byId) lines.push(`opened_by_id: ${oneLine(o.byId)}`);
  lines.push(provenanceLines(o.provenance));
  // A token's open commit names the token, as its other commits do (27.4).
  const via = viaTokenTrailerLine(o.identity);
  if (via) lines.push('', via);
  return `${lines.join('\n')}\n`;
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
  const slug = titleSlug(title);
  let name: string;
  if (opts.kind === 'ai') {
    name = `${agentBranchPrefix(opts.principal ?? opts.by)}${slug}`;
  } else if (opts.kind === 'hypo') {
    const given = typeof opts.name === 'string' ? opts.name.trim() : '';
    name = given || `${HYPOTHESIS_PREFIX}${slug}`;
    if (!name.startsWith(HYPOTHESIS_PREFIX)) throw new BranchError('a hypothesis is named hypo/<name>', 400, 'invalid_branch');
  } else if (opts.kind === 'work') {
    const given = typeof opts.name === 'string' ? opts.name.trim() : '';
    const user = typeof opts.principal === 'string' ? opts.principal.trim() : '';
    name = given || (user ? `${WORK_PREFIX}${user}/${slug}` : '');
    // Written as usernames are: `work/` and the user part in lower case.
    if (workspaceUserOf(name) === null || !/^work\/[a-z0-9._-]+\/./.test(name)) throw new BranchError('a workspace is named work/<user>/<name>', 400, 'invalid_branch');
  } else {
    const given = typeof opts.name === 'string' ? opts.name.trim() : '';
    name = given || slug;
    // In any letter case (a case-insensitive file system keeps `Hypo/x` and `hypo/y` in one folder),
    // and the bare folder names too (git can't have `hypo` beside `hypo/x`).
    const lower = name.toLowerCase();
    if (lower.startsWith(AGENT_PREFIX) || lower === AGENT_PREFIX.slice(0, -1)) throw new BranchError('names under ai/ are for agents’ branches', 400, 'invalid_branch');
    // A plain branch under hypo/ would list as a hypothesis by its name.
    if (lower.startsWith(HYPOTHESIS_PREFIX) || lower === HYPOTHESIS_PREFIX.slice(0, -1)) throw new BranchError('names under hypo/ are for hypotheses (kind hypo)', 400, 'invalid_branch');
    // Names under work/ are workspaces (kind work), in any letter case too.
    if (lower.startsWith(WORK_PREFIX) || lower === WORK_PREFIX.slice(0, -1)) throw new BranchError('names under work/ are for workspaces (kind work)', 400, 'invalid_branch');
  }
  if (name === MAIN_BRANCH || RESERVED_BRANCH_PREFIX.test(name) || !(await validBranchName(mainRoot, name))) {
    throw new BranchError(`"${name}" is not a usable branch name`, 400, 'invalid_branch');
  }
  const by = oneLine(opts.by) || 'owner';
  const byId = opts.byId ? oneLine(opts.byId) : undefined;
  const opened = await withRepoWriteLock(mainRoot, 'refs', async () => {
    const existing = await revParse(mainRoot, `refs/heads/${name}`);
    if (existing !== null) {
      const meta = await readBranchMeta(mainRoot, name).catch(() => null);
      // The same opener: its stable key when both sides have one, else the name.
      const sameOpener = meta !== null && (meta.opened_by_id && byId ? meta.opened_by_id === byId : meta.opened_by === by);
      if (meta && meta.title === title && sameOpener) {
        // Asked from a snapshot: only the branch that started there is the same one.
        if (typeof opts.from === 'string' && isSnapshotName(opts.from) && meta.open_commit) {
          const wanted = await resolveFrom(mainRoot, opts.from);
          const startedAt = await revParse(mainRoot, `${meta.open_commit}^`);
          if (startedAt !== wanted) throw new BranchError(`a branch named "${name}" is already open, from another starting point; give this piece of work another title`, 409, 'branch_exists');
        }
        return { name, title, purpose: meta.purpose, kind: meta.kind, opened_by: by, commit: meta.open_commit ?? existing, status: 'exists' as const };
      }
      throw new BranchError(`a branch named "${name}" already exists; give this piece of work another title`, 409, 'branch_exists');
    }
    const base = await resolveFrom(mainRoot, opts.from);
    const kind: BranchKind = opts.kind;
    const date = opts.now?.();
    const env = date ? { env: { GIT_AUTHOR_DATE: date.toISOString(), GIT_COMMITTER_DATE: date.toISOString() } } : {};
    const commit = await withMessageFile(openMessage({ title, kind, purpose, by, byId, provenance: opts.provenance, identity: opts.identity }), async (file) =>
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
  if (opened.status === 'opened') notifyRefsChanged(mainRoot); // Backed up soon
  return opened;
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
  const subject = cutSubject(first);
  const by = oneLine(opts.by) || 'owner';
  const msg = `${REVIEW_SUBJECT}${subject}\n\nsummary: |\n${indentBlock(summary)}\nreview_requested_by: ${by}\n`;
  const date = opts.now?.() ?? new Date();
  const asked = await withRepoWriteLock(root, 'review', async () => {
    const head = (await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')).trim();
    if (head !== name) throw new BranchError(`the checkout is not on branch "${name}"`, 409, 'branch_conflict');
    // A retry (the same request while nothing changed since) adds no second review commit.
    const tip = await git(root, ['log', '-1', '--format=%H%x00%cI%x00%s%x00%B']).catch(() => '');
    const [tipSha, tipDate, tipSubject, tipBody] = tip.split(SEP);
    if (tipSha && tipSubject?.startsWith(REVIEW_SUBJECT)) {
      const lines = (tipBody ?? '').replace(/\r/g, '').split('\n');
      if (findIndentedBlock(lines, 'summary') === summary.replace(/[ \t]+$/gm, '').replace(/\n+$/, '') && readKeyLine(lines, 'review_requested_by') === by) {
        return { name, commit: tipSha.trim(), requested_at: new Date(tipDate!).toISOString() };
      }
    }
    await withMessageFile(msg, (file) =>
      git(root, [...identityConfigArgs(opts.identity), 'commit', '--allow-empty', '--no-verify', '--cleanup=verbatim', '-F', file, ...viaTokenTrailerArgs(opts.identity)], {
        env: { GIT_AUTHOR_DATE: date.toISOString(), GIT_COMMITTER_DATE: date.toISOString() },
      }),
    );
    const commit = (await git(root, ['rev-parse', 'HEAD'])).trim();
    return { name, commit, requested_at: date.toISOString() };
  });
  notifyRefsChanged(root); // A commit on the branch outside a transaction
  return asked;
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
  /** The opener's stable key (`token:<id>`, `user:<id>`, `owner`); null before it was recorded. */
  opened_by_id: string | null;
  open_commit: string | null;
  /** The latest review request, or null when none was made. */
  review: BranchReview | null;
  /** Commits ahead of main that are not open or review commits. */
  changes: number;
  /** Proposals made on the branch (staging files added since it left main) not decided yet. */
  pending_proposals: number;
}

const SEP = '\u0000';

/**
 * What the app shows about a branch, read from git: its open commit, the
 * latest review request (requested while no write came after it), the number
 * of commits with changes, and the proposals made on it that still wait.
 */
export async function readBranchMeta(mainRoot: string, name: string): Promise<BranchMeta> {
  if (name === MAIN_BRANCH) return { ...noMeta(name), kind: 'plain' };
  const tip = await revParse(mainRoot, `refs/heads/${name}`);
  if (!tip) throw new BranchError(`there is no branch named "${name}"`, 404, 'branch_not_found');
  // Every read against the tip read above (a commit landing meanwhile can't mix two tips).
  const mainTip = `refs/heads/${MAIN_BRANCH}`;
  const commits = await commitsAhead(mainRoot, mainTip, tip);
  const bodies = await commitBodies(mainRoot, bodiesWanted(tip, commits));
  return metaOf(name, tip, commits, bodies, await proposalsBetween(mainRoot, mainTip, tip));
}

interface AheadCommit {
  sha: string;
  parent: string;
  date: string;
  subject: string;
}

function noMeta(name: string): BranchMeta {
  return { title: null, purpose: null, kind: kindOfName(name), opened_by: null, opened_by_id: null, open_commit: null, review: null, changes: 0, pending_proposals: 0 };
}

/**
 * The commits on `name` that main lacks, newest first: subjects and parents
 * only (one line per commit). A branch after a large import has thousands of
 * commits, and only two bodies are read.
 */
async function commitsAhead(mainRoot: string, mainRev: string, tipRev: string): Promise<AheadCommit[]> {
  const out = await git(mainRoot, ['log', '--format=%H%x00%P%x00%cI%x00%s', `${mainRev}..${tipRev}`]);
  return out
    .split('\n')
    .filter(Boolean)
    .map((r) => {
      const [sha, parents, date, subject] = r.split(SEP);
      return { sha: sha ?? '', parent: (parents ?? '').split(' ')[0] ?? '', date: date ?? '', subject: subject ?? '' };
    });
}

/**
 * The open commit is the newest `branch(open):` one on the branch's
 * first-parent line (a branch opened from a snapshot taken on another branch
 * has that branch's open commit further back). An update from main is
 * bookkeeping: it neither counts as a change nor withdraws a review request.
 */
function shape(tip: string, commits: readonly AheadCommit[]): { open: AheadCommit | undefined; work: AheadCommit[]; lastReview: AheadCommit | undefined } {
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  let open: AheadCommit | undefined;
  for (let c = bySha.get(tip); c; c = bySha.get(c.parent)) {
    if (c.subject.startsWith(OPEN_SUBJECT)) {
      open = c;
      break;
    }
  }
  const work = commits.filter((c) => !c.subject.startsWith(OPEN_SUBJECT) && !c.subject.startsWith(UPDATE_SUBJECT));
  return { open, work, lastReview: work.find((c) => c.subject.startsWith(REVIEW_SUBJECT)) };
}

/** The commits whose full message the meta needs (the open commit, the latest review request). */
function bodiesWanted(tip: string, commits: readonly AheadCommit[]): string[] {
  const { open, lastReview } = shape(tip, commits);
  return [open?.sha, lastReview?.sha].filter((x): x is string => !!x);
}

/** The meta from the commits ahead, the bodies of {@link bodiesWanted} and the pending count. */
function metaOf(name: string, tip: string, commits: readonly AheadCommit[], bodies: ReadonlyMap<string, string>, pending: number): BranchMeta {
  const { open, work, lastReview } = shape(tip, commits);
  const meta: BranchMeta = { ...noMeta(name) };
  meta.changes = commits.filter((c) => isWorkSubject(c.subject)).length;
  if (open) {
    const lines = (bodies.get(open.sha) ?? '').replace(/\r/g, '').split('\n');
    meta.title = readKeyLine(lines, 'branch_title') ?? (open.subject.slice(OPEN_SUBJECT.length).trim() || null);
    const k = readKeyLine(lines, 'branch_kind');
    if (k === 'ai' || k === 'hypo' || k === 'work' || k === 'plain') meta.kind = k;
    meta.purpose = findIndentedBlock(lines, 'branch_purpose');
    meta.opened_by = readKeyLine(lines, 'opened_by');
    meta.opened_by_id = readKeyLine(lines, 'opened_by_id');
    meta.open_commit = open.sha;
  }
  if (lastReview) {
    const lines = (bodies.get(lastReview.sha) ?? '').replace(/\r/g, '').split('\n');
    meta.review = {
      requested: work[0]?.sha === lastReview.sha,
      summary: findIndentedBlock(lines, 'summary') ?? (lastReview.subject.slice(REVIEW_SUBJECT.length).trim() || null),
      by: readKeyLine(lines, 'review_requested_by'),
      at: lastReview.date || null,
    };
  }
  meta.pending_proposals = pending;
  return meta;
}

export interface BranchListItem extends BranchInfo {
  /** What {@link readBranchMeta} gives (main: the plain meta); null when it could not be read. */
  meta: BranchMeta | null;
}

/**
 * Every branch with its counts and meta, main first, then by name: the same
 * answers as {@link branchStatus} plus {@link readBranchMeta} per branch, with
 * fewer git calls (I-14). One `for-each-ref` for names and tips; per branch one
 * `log main..b` (read for both `ahead` and the meta), the behind count, and
 * the proposal count; the open and review commit bodies of all branches in
 * one `git show`. Counts that can't be read are 0/0 and a meta that can't be
 * read is null, each branch on its own, as before.
 */
export async function listBranchesWithMeta(repo: string, opts: { concurrency?: number } = {}): Promise<{ current: string | null; branches: BranchListItem[] }> {
  // `lstrip=2`, not `short`: a tag with a branch's name makes `short` print `heads/<name>`.
  const refs = (await git(repo, ['for-each-ref', `--format=%(refname:lstrip=2)${'%00'}%(objectname)`, 'refs/heads']))
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [name, tip] = l.split(SEP);
      return { name: (name ?? '').trim(), tip: tip ?? '' };
    })
    .filter((r) => r.name);
  // main first, then the others alphabetically (as branchStatus)
  refs.sort((a, b) => (a.name === MAIN_BRANCH ? -1 : b.name === MAIN_BRANCH ? 1 : a.name.localeCompare(b.name)));
  // Every count and the meta are read against the tips listed here (by sha), so a
  // commit landing on a branch meanwhile never mixes an old tip with a newer log.
  const mainTip = refs.find((r) => r.name === MAIN_BRANCH)?.tip || `refs/heads/${MAIN_BRANCH}`;
  type Read = { commits: AheadCommit[] | null; behind: number | null; pending: number | null; pendingError: boolean };
  const reads: Read[] = new Array(refs.length);
  let next = 0;
  // A few branches at a time, and one git process per branch
  // at a time (so at most `concurrency` git processes, as the server's list had).
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? BRANCH_LIST_READS_AT_ONCE, refs.length)) }, async () => {
      while (next < refs.length) {
        const at = next++;
        const { name, tip } = refs[at]!;
        if (name === MAIN_BRANCH) {
          reads[at] = { commits: [], behind: 0, pending: 0, pendingError: false };
          continue;
        }
        const commits = await commitsAhead(repo, mainTip, tip).catch(() => null);
        const behind = await git(repo, ['rev-list', '--count', `${tip}..${mainTip}`]).then((o) => Number.parseInt(o.trim(), 10) || 0, () => null);
        const pending = await proposalsBetween(repo, mainTip, tip).then((n) => ({ n, failed: false }), () => ({ n: null, failed: true }));
        reads[at] = { commits, behind, pending: pending.n, pendingError: pending.failed };
      }
    }),
  );
  const wanted = refs.flatMap((r, i) => (r.name !== MAIN_BRANCH && reads[i]!.commits ? bodiesWanted(r.tip, reads[i]!.commits!) : []));
  let bodies: Map<string, string> | null = null;
  try {
    bodies = await commitBodies(repo, wanted);
  } catch {
    bodies = null; // read per branch below, so one bad commit fails only its branch
  }
  const branches: BranchListItem[] = [];
  for (const [i, r] of refs.entries()) {
    const read = reads[i]!;
    if (r.name === MAIN_BRANCH) {
      branches.push({ name: r.name, ahead: 0, behind: 0, meta: { ...noMeta(r.name), kind: 'plain' } });
      continue;
    }
    // `ahead` as countWorkSubjects counts `%s` lines: an empty subject is no line.
    const ok = read.commits !== null && read.behind !== null;
    const ahead = ok ? read.commits!.filter((c) => c.subject && isWorkSubject(c.subject)).length : 0;
    let meta: BranchMeta | null = null;
    if (read.commits !== null && !read.pendingError) {
      const own = bodies ?? (await commitBodies(repo, bodiesWanted(r.tip, read.commits)).catch(() => null));
      if (own) meta = metaOf(r.name, r.tip, read.commits, own, read.pending ?? 0);
    }
    branches.push({ name: r.name, ahead, behind: ok ? read.behind! : 0, meta });
  }
  return { current: await currentBranch(repo), branches };
}

/** Branches whose counts and meta the list reads at once (a few at a time, as the server's list did). */
const BRANCH_LIST_READS_AT_ONCE = 4;

/**
 * The full messages of some commits, by sha, in one git call. The shas go on
 * stdin (no argument-length limit) and records are split on NUL, which a
 * commit message can never contain (any other byte, `\x01` included, can).
 */
async function commitBodies(repo: string, shas: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(shas)];
  if (unique.length === 0) return map;
  const out = await git(repo, ['log', '--no-walk=unsorted', '--stdin', '-z', '--no-show-signature', '--format=%H%n%B'], { input: unique.join('\n') + '\n' });
  for (const rec of out.split('\0')) {
    const at = rec.indexOf('\n');
    if (at > 0) map.set(rec.slice(0, at), rec.slice(at + 1));
  }
  return map;
}

/**
 * Proposals made on a branch and not decided: staging files added between the
 * merge base and the tip (a decision deletes its file). Main's own
 * proposals, copied when the branch left main, never count.
 */
export async function countBranchProposals(mainRoot: string, name: string): Promise<number> {
  if (name === MAIN_BRANCH) return 0;
  return proposalsBetween(mainRoot, `refs/heads/${MAIN_BRANCH}`, `refs/heads/${name}`);
}

/** {@link countBranchProposals} between two revisions (the list passes the tips it read). */
async function proposalsBetween(mainRoot: string, mainRev: string, tipRev: string): Promise<number> {
  let base: string;
  try {
    base = (await git(mainRoot, ['merge-base', mainRev, tipRev])).trim();
  } catch {
    return 0;
  }
  if (!base) return 0;
  const out = await git(mainRoot, ['diff', '--name-only', '-z', '--no-renames', '--diff-filter=A', base, tipRev, '--', 'staging/']);
  return out.split('\0').filter((p) => p.endsWith('.md')).length;
}
