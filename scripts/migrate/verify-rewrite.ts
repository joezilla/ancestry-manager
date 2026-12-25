/**
 * Story 26.7 — `migrate:verify-rewrite`: prove a history rewrite (spec §9)
 * kept everything but the binaries.
 *
 *   pnpm migrate:verify-rewrite --old <old repo> --new <rewritten repo> [--max-mb 150]
 *
 * Checks, each a hard failure:
 *   - every branch and tag of the old repo is kept (extras are reported);
 *   - the live branch's tip tree is identical (path, mode, blob); older refs,
 *     from before stage B, lose their binaries and are only reported;
 *   - for every branch: the same number of commits, and every message the same
 *     in the same order (compared by digest);
 *   - `git fsck --full` is clean in the rewritten repo;
 *   - the rewritten repo's object store is under `--max-mb` (default 150) MB;
 *   - a clone of the rewritten repo rebuilds the index with the same entity and
 *     staged-write counts as the old repo.
 * Prints counts and digests only. Exit code 1 if any check fails.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm, stat, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { IndexDatabase, git, rebuild as rebuildStaging, rebuildIndex } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { UsageError, fail as failBase, parseFlags, say as sayBase } from '../backup/cli.js';

const USAGE = 'usage: migrate:verify-rewrite --old <old repo> --new <rewritten repo> [--max-mb 150]';
const say = (m: string): void => sayBase(m, 'migrate');

const digest = (s: string): string => createHash('sha256').update(s).digest('hex');

async function refs(repo: string): Promise<Map<string, string>> {
  const out = await git(repo, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/tags']);
  const m = new Map<string, string>();
  for (const r of out.split('\n').filter(Boolean)) m.set(r, r);
  return m;
}

async function treeListing(repo: string, ref: string): Promise<string> {
  return git(repo, ['ls-tree', '-r', '--full-tree', `${ref}^{tree}`]);
}

async function messageDigests(repo: string, ref: string): Promise<{ count: number; digest: string }> {
  // NUL-separated raw messages, oldest first.
  const out = await git(repo, ['log', '--reverse', '--format=%B%x00', ref]);
  const msgs = out.split('\0');
  return { count: Number(await git(repo, ['rev-list', '--count', ref])), digest: digest(msgs.map((m) => digest(m.trim())).join('\n')) };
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

async function indexCounts(repo: string, branch: string): Promise<{ entities: number; errors: number; staged: number }> {
  const tmp = await mkdtemp(path.join(tmpdir(), 'ancestry-verify-rewrite-'));
  try {
    const work = path.join(tmp, 'clone');
    await git(tmp, ['clone', '-q', '--no-local', '--branch', branch.replace(/^refs\/heads\//, ''), repo, work]);
    const idx = await IndexDatabase.openInMemory();
    try {
      const built = await rebuildIndex(idx, work);
      const staging = await rebuildStaging(idx, work);
      return { entities: built.indexed, errors: built.errors.length, staged: staging.count };
    } finally {
      idx.close();
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export interface VerifyResult {
  ok: boolean;
  checks: Record<string, boolean>;
  facts: Record<string, unknown>;
}

export async function verifyRewrite(oldRepo: string, newRepo: string, opts: { maxMb?: number; branch?: string } = {}): Promise<VerifyResult> {
  const checks: Record<string, boolean> = {};
  const facts: Record<string, unknown> = {};
  const oldRefs = await refs(oldRepo);
  const newRefs = await refs(newRepo);
  // Every old branch and tag is kept. Extra refs (a mirror of a clone also
  // carries its remote-tracking branches) are allowed and reported.
  checks.all_refs_kept = [...oldRefs.keys()].every((r) => newRefs.has(r));
  facts.refs = oldRefs.size;
  facts.extra_refs = [...newRefs.keys()].filter((r) => !oldRefs.has(r)).length;

  // The live branch's tip has no binaries left (stage B), so its tree must be
  // identical. Older refs point at commits from before stage B: their
  // binaries are gone, so their trees differ by design (reported only).
  const branch = opts.branch ?? (await git(oldRepo, ['symbolic-ref', '-q', 'HEAD']).catch(() => 'refs/heads/main'));
  let treesEqual = false;
  let historyEqual = true;
  const perBranch: Record<string, unknown> = {};
  const otherTreesDiffer: string[] = [];
  for (const ref of oldRefs.keys()) {
    if (!newRefs.has(ref)) continue;
    const same = (await treeListing(oldRepo, ref)) === (await treeListing(newRepo, ref));
    if (ref === branch) treesEqual = same;
    else if (!same) otherTreesDiffer.push(ref);
    if (ref.startsWith('refs/heads/')) {
      const a = await messageDigests(oldRepo, ref);
      const b = await messageDigests(newRepo, ref);
      const eq = a.count === b.count && a.digest === b.digest;
      if (!eq) historyEqual = false;
      perBranch[ref.slice('refs/heads/'.length)] = { commits: a.count, rewritten_commits: b.count, messages_equal: a.digest === b.digest, tip_tree_equal: same };
    }
  }
  facts.live_branch = branch;
  facts.other_refs_with_changed_trees = otherTreesDiffer.length;
  checks.live_branch_tree_identical = treesEqual;
  checks.commits_and_messages_kept = historyEqual;
  facts.branches = perBranch;

  try {
    await git(newRepo, ['fsck', '--full', '--no-progress']);
    checks.fsck_clean = true;
  } catch {
    checks.fsck_clean = false;
  }

  const gitDir = (await git(newRepo, ['rev-parse', '--absolute-git-dir']));
  const objects = await dirBytes(path.join(gitDir, 'objects'));
  facts.objects_mb = Number((objects / 1024 / 1024).toFixed(1));
  checks.under_size_limit = objects < (opts.maxMb ?? 150) * 1024 * 1024;

  const before = await indexCounts(oldRepo, branch);
  const after = await indexCounts(newRepo, branch);
  facts.index_before = before;
  facts.index_after = after;
  checks.index_counts_equal = before.entities === after.entities && before.staged === after.staged && after.errors === 0;

  return { ok: Object.values(checks).every(Boolean), checks, facts };
}

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['old', 'new', 'max-mb', 'branch'] });
    if (!values.old || !values.new) throw new UsageError('--old and --new are required');
    const maxMb = values['max-mb'] ? Number(values['max-mb']) : 150;
    if (!Number.isFinite(maxMb) || maxMb <= 0) throw new UsageError('--max-mb must be a positive number');
    say('verifying the rewrite (trees, history, fsck, size, index)…');
    const t0 = Date.now();
    const result = await verifyRewrite(path.resolve(expandHome(values.old)), path.resolve(expandHome(values.new)), {
      maxMb,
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
