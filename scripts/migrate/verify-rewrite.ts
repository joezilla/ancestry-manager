/**
 * Story 26.7 — `migrate:verify-rewrite`: prove a history rewrite (spec §9)
 * kept everything but the binaries.
 *
 *   pnpm migrate:verify-rewrite --old <old repo> --new <rewritten repo> [--branch <name>] [--max-mb 150]
 *
 * Checks, each a hard failure:
 *   - every branch and tag of the old repo is kept (extras are reported);
 *   - the live branch's tip tree is identical (path, mode, blob); older refs,
 *     from before stage B, lose their binaries and are only reported;
 *   - for every branch and tag: the same number of commits, and every message
 *     the same in the same order (commit ids quoted in messages, such as
 *     "This reverts commit …", are compared as ids, since filter-repo
 *     rewrites them);
 *   - across history (all ref tips plus an even sample of commits, paired
 *     through filter-repo's commit-map): each rewritten tree equals the old
 *     tree minus the removed folders;
 *   - every binary that ever existed under the removed folders is either in
 *     the rewritten repo or in the blob store (by sha256);
 *   - `git fsck --full` is clean, and the repo borrows no objects (alternates);
 *   - the rewritten repo's git folder is under `--max-mb` (default 150) MB;
 *   - a clone of the rewritten repo rebuilds the same entity and staged-write
 *     counts as the old repo (counted in place when it is on that branch).
 * Prints counts and digests only. Exit code 1 if any check fails.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  IndexDatabase,
  REWRITE_PATHS,
  catFileBatch,
  createBlobStore,
  git,
  loadBlobStoreConfig,
  rebuild as rebuildStaging,
  rebuildIndex,
  type BlobStore,
} from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { APP_ROOT, UsageError, fail as failBase, parseFlags, say as sayBase } from '../backup/cli.js';

const USAGE = 'usage: migrate:verify-rewrite --old <old repo> --new <rewritten repo> [--branch <name>] [--max-mb 150]';
const say = (m: string): void => sayBase(m, 'migrate');

const digest = (s: string): string => createHash('sha256').update(s).digest('hex');
/** Commit ids in a message (filter-repo rewrites them to the new ids). 64-hex sha256s are untouched. */
export const normaliseIds = (msg: string): string => msg.replace(/\b[0-9a-f]{7,40}\b/g, '<commit>');
const removed = (p: string): boolean => REWRITE_PATHS.some((r) => p === r || p.startsWith(`${r}/`));

async function refs(repo: string): Promise<Set<string>> {
  return new Set((await git(repo, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/tags'])).split('\n').filter(Boolean));
}

async function treeListing(repo: string, rev: string): Promise<string[]> {
  return (await git(repo, ['ls-tree', '-r', '--full-tree', '-z', `${rev}^{tree}`])).split('\0').filter(Boolean);
}

async function messageDigests(repo: string, ref: string): Promise<{ count: number; digest: string }> {
  const out = await git(repo, ['log', '--reverse', '--format=%B%x00', ref]);
  const msgs = out.split('\0').map((m) => m.trim());
  if (msgs.length > 0 && msgs[msgs.length - 1] === '') msgs.pop();
  return { count: Number(await git(repo, ['rev-list', '--count', ref])), digest: digest(msgs.map((m) => digest(normaliseIds(m))).join('\n')) };
}

async function dirBytes(dir: string): Promise<number> {
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirBytes(p);
    else if (e.isFile()) total += (await stat(p)).size;
  }
  return total;
}

async function countsOf(work: string): Promise<{ entities: number; errors: number; staged: number }> {
  const idx = await IndexDatabase.openInMemory();
  try {
    const built = await rebuildIndex(idx, work);
    const staging = await rebuildStaging(idx, work);
    return { entities: built.indexed, errors: built.errors.length, staged: staging.count };
  } finally {
    idx.close();
  }
}

/** Index counts of a repo at `branch`: in place for a working copy on that branch, else from a fresh clone. */
async function indexCounts(repo: string, branch: string): Promise<{ entities: number; errors: number; staged: number }> {
  const bare = (await git(repo, ['rev-parse', '--is-bare-repository'])) === 'true';
  const current = bare ? null : await git(repo, ['symbolic-ref', '-q', 'HEAD']).catch(() => null);
  if (!bare && current === branch) return countsOf(repo);
  const tmp = await mkdtemp(path.join(tmpdir(), 'ancestry-verify-rewrite-'));
  try {
    const work = path.join(tmp, 'clone');
    await git(tmp, ['clone', '-q', '--no-local', '--branch', branch.replace(/^refs\/heads\//, ''), repo, work]);
    return await countsOf(work);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** filter-repo's old → new commit pairs (`<git dir>/filter-repo/commit-map`). */
async function commitMap(gitDir: string): Promise<Array<[string, string]> | null> {
  const text = await readFile(path.join(gitDir, 'filter-repo', 'commit-map'), 'utf8').catch(() => null);
  if (text === null) return null;
  return text
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/) as [string, string])
    .filter((p) => p.length === 2 && /^[0-9a-f]{40}$/.test(p[0]) && /^[0-9a-f]{40}$/.test(p[1]) && !/^0+$/.test(p[1]));
}

/** Blob ids that ever existed under the removed folders in `repo`. */
async function historicalBinaryBlobs(repo: string): Promise<string[]> {
  const listed = (await git(repo, ['rev-list', '--objects', '--all', '--', ...REWRITE_PATHS])).split('\n');
  const ids = [...new Set(listed.map((l) => l.split(' ')[0] ?? '').filter((id) => /^[0-9a-f]{40}$/.test(id)))];
  if (ids.length === 0) return [];
  const types = (await git(repo, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: `${ids.join('\n')}\n` })).split('\n');
  return types.filter((l) => l.endsWith(' blob')).map((l) => l.split(' ')[0] ?? '');
}

export interface VerifyResult {
  ok: boolean;
  checks: Record<string, boolean>;
  facts: Record<string, unknown>;
}

export async function verifyRewrite(
  oldRepo: string,
  newRepo: string,
  opts: { maxMb?: number; branch?: string; store?: BlobStore | null; samples?: number } = {},
): Promise<VerifyResult> {
  const checks: Record<string, boolean> = {};
  const facts: Record<string, unknown> = {};
  const oldRefs = await refs(oldRepo);
  const newRefs = await refs(newRepo);
  checks.all_refs_kept = [...oldRefs].every((r) => newRefs.has(r));
  facts.refs = oldRefs.size;
  facts.extra_refs = [...newRefs].filter((r) => !oldRefs.has(r)).length;

  let branch = opts.branch;
  if (!branch) {
    try {
      branch = await git(oldRepo, ['symbolic-ref', '-q', 'HEAD']);
    } catch {
      throw new UsageError('the old repo has a detached HEAD; give the live branch with --branch');
    }
  }
  if (!oldRefs.has(branch)) throw new UsageError(`the old repo has no branch ${branch.replace(/^refs\/heads\//, '')}`);
  facts.live_branch = branch;

  // Live tip identical; other refs reported; history kept per branch and tag.
  let treesEqual = false;
  let historyEqual = true;
  const otherTreesDiffer: string[] = [];
  const perRef: Record<string, unknown> = {};
  for (const ref of oldRefs) {
    if (!newRefs.has(ref)) continue;
    const same = (await treeListing(oldRepo, ref)).join('\n') === (await treeListing(newRepo, ref)).join('\n');
    if (ref === branch) treesEqual = same;
    else if (!same) otherTreesDiffer.push(ref);
    const a = await messageDigests(oldRepo, ref);
    const b = await messageDigests(newRepo, ref);
    if (a.count !== b.count || a.digest !== b.digest) historyEqual = false;
    perRef[ref.replace(/^refs\/(heads|tags)\//, '$1:')] = { commits: a.count, rewritten_commits: b.count, messages_equal: a.digest === b.digest, tip_tree_equal: same };
  }
  checks.live_branch_tree_identical = treesEqual;
  checks.commits_and_messages_kept = historyEqual;
  facts.refs_detail = perRef;
  facts.other_refs_with_changed_trees = otherTreesDiffer.length;

  // Across history: rewritten tree = old tree minus the removed folders.
  const gitDir = await git(newRepo, ['rev-parse', '--absolute-git-dir']);
  const map = await commitMap(gitDir);
  if (map === null) {
    checks.history_trees_match = false;
    facts.commit_map = 'missing (run this on the repo git filter-repo rewrote)';
  } else {
    const n = opts.samples ?? 200;
    const step = Math.max(1, Math.floor(map.length / n));
    const sample = map.filter((_, i) => i % step === 0).slice(0, n);
    const tips = new Set<string>();
    for (const ref of oldRefs) tips.add(await git(oldRepo, ['rev-parse', `${ref}^{commit}`]));
    for (const pair of map) if (tips.has(pair[0])) sample.push(pair);
    let mismatched = 0;
    for (const [o, nw] of sample) {
      const expected = (await treeListing(oldRepo, o)).filter((l) => !removed(l.slice(l.indexOf('\t') + 1)));
      const actual = await treeListing(newRepo, nw);
      if (expected.join('\n') !== actual.join('\n')) mismatched++;
    }
    checks.history_trees_match = mismatched === 0;
    facts.history_commits_compared = sample.length;
    facts.history_commits_mismatched = mismatched;
  }

  // Every binary that ever existed under the removed folders survives somewhere.
  const oldBlobs = await historicalBinaryBlobs(oldRepo);
  const newBlobs = new Set(
    (await git(newRepo, ['cat-file', '--batch-all-objects', '--batch-check=%(objectname) %(objecttype)']))
      .split('\n')
      .filter((l) => l.endsWith(' blob'))
      .map((l) => l.split(' ')[0] ?? ''),
  );
  const notInNew = oldBlobs.filter((id) => !newBlobs.has(id));
  let lost = notInNew.length;
  if (notInNew.length > 0 && opts.store) {
    lost = 0;
    for (let i = 0; i < notInNew.length; i += 200) {
      const objs = await catFileBatch(oldRepo, notInNew.slice(i, i + 200));
      for (const obj of objs) {
        if (!obj) {
          lost++;
          continue;
        }
        const sha = createHash('sha256').update(obj.content).digest('hex');
        const st = await opts.store.stat(sha).catch(() => null);
        if (!st || st.size !== obj.content.length) lost++;
      }
    }
  }
  checks.historical_binaries_preserved = lost === 0;
  facts.historical_binaries = oldBlobs.length;
  facts.historical_binaries_only_in_store = notInNew.length;
  facts.historical_binaries_lost = lost;
  facts.store_checked = Boolean(opts.store);

  // Integrity and size.
  try {
    await git(newRepo, ['fsck', '--full', '--no-progress']);
    checks.fsck_clean = true;
  } catch {
    checks.fsck_clean = false;
  }
  checks.no_borrowed_objects = !(await stat(path.join(gitDir, 'objects', 'info', 'alternates')).then(() => true, () => false));
  const bytes = await dirBytes(gitDir);
  facts.git_dir_mb = Number((bytes / 1024 / 1024).toFixed(1));
  checks.under_size_limit = bytes < (opts.maxMb ?? 150) * 1024 * 1024;

  const before = await indexCounts(oldRepo, branch);
  const after = await indexCounts(newRepo, branch);
  facts.index_before = before;
  facts.index_after = after;
  checks.index_counts_equal = before.entities === after.entities && before.staged === after.staged && after.errors === 0;

  return { ok: Object.values(checks).every(Boolean), checks, facts };
}

async function configuredStore(repo: string): Promise<BlobStore | null> {
  const toml = await readFile(path.join(APP_ROOT, '.ancestry-manager.toml'), 'utf8').catch(() => undefined);
  const config = loadBlobStoreConfig(process.env, toml);
  return config ? createBlobStore(config, { dataRepoRoot: repo }) : null;
}

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['old', 'new', 'max-mb', 'branch'] });
    if (!values.old || !values.new) throw new UsageError('--old and --new are required');
    const maxMb = values['max-mb'] ? Number(values['max-mb']) : 150;
    if (!Number.isFinite(maxMb) || maxMb <= 0) throw new UsageError('--max-mb must be a positive number');
    const oldRepo = path.resolve(expandHome(values.old));
    const store = await configuredStore(oldRepo);
    if (!store) say('no blob store configured: binaries kept only in the store count as lost');
    say('verifying the rewrite (refs, trees, history, binaries, fsck, size, index)…');
    const t0 = Date.now();
    const result = await verifyRewrite(oldRepo, path.resolve(expandHome(values.new)), {
      maxMb,
      store,
      ...(values.branch ? { branch: `refs/heads/${values.branch}` } : {}),
    });
    say(`${result.ok ? 'all checks passed' : 'CHECKS FAILED'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.ok) process.exitCode = 1;
  } catch (err) {
    failBase(err, USAGE, 'migrate');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
