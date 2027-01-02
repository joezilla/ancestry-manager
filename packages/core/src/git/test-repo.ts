import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { IndexDatabase } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { git } from './exec.js';
import { syncWithRemote, writeIndexHead } from './sync.js';
import { prepareDataRepo } from './prepare.js';
import { readPushedRefs } from './sync-refs.js';

/**
 * Test helper (tests only): a throwaway data repo on main with
 * invented people, an index and a recorded index-head. Real git, never mocked.
 */
export const TEST_GIT = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
export const testPlaceId = (n: number) => `P-01AAAAAAAAAAAAAAAAAAAAAA${String(n).padStart(2, '0')}`;

export function testPlaceFile(id: string, name: string): string {
  return `---\nid: ${id}\ntype: person\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\ndisplay_name: ${name}\n---\n\nbody\n`;
}

/** Write and commit a place in `root` (a checkout or a worktree). */
export async function commitTestPlace(root: string, id: string, name: string): Promise<string> {
  await mkdir(path.join(root, 'people'), { recursive: true });
  await writeFile(path.join(root, 'people', `${id}.md`), testPlaceFile(id, name));
  await git(root, ['add', '-A', 'people']);
  await git(root, [...TEST_GIT, 'commit', '-q', '-m', `place ${name}`]);
  return (await git(root, ['rev-parse', 'HEAD'])).trim();
}

export interface TestRepo {
  root: string;
  index: IndexDatabase;
  head: () => Promise<string>;
  /** Commit a place on main and index it, as the app does (index-head not moved). */
  write: (id: string, name: string) => Promise<string>;
  cleanup: () => Promise<void>;
}

export async function makeTestRepo(): Promise<TestRepo> {
  const root = await mkdtemp(path.join(tmpdir(), 'ancestry-test-repo-'));
  await git(root, ['init', '-q', '-b', 'main']);
  await commitTestPlace(root, testPlaceId(1), 'Testburg');
  const index = await IndexDatabase.openInMemory();
  await rebuildIndex(index, root);
  const head = async () => (await git(root, ['rev-parse', 'HEAD'])).trim();
  await writeIndexHead(root, await head());
  return {
    root,
    index,
    head,
    write: async (id, name) => {
      const sha = await commitTestPlace(root, id, name);
      await rebuildIndex(index, root);
      return sha;
    },
    cleanup: async () => {
      try {
        index.close();
      } catch {
        /* already closed */
      }
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** The place's name in an index, or null. */
export function indexedName(index: IndexDatabase, id: string): string | null {
  const row = index.db.prepare('SELECT display_name AS n FROM entities WHERE id = ?').get(id) as { n: string | null } | undefined;
  return row ? row.n : null;
}

/**
 * A commit on `branch` made with plumbing (a private index file, `commit-tree`
 * and `update-ref`) instead of a temporary worktree: no checkout, no hooks,
 * fewer processes. `files` maps repo paths to their new text; every other
 * path stays as in the parent. A branch that does not exist yet starts at
 * `from` (default `main`). The branch must not be checked out anywhere (its
 * working tree would not follow): that is refused. Answers the new commit.
 */
export async function plumbingCommit(
  repo: string,
  branch: string,
  files: Record<string, string>,
  message: string,
  opts: { from?: string } = {},
): Promise<string> {
  const ref = `refs/heads/${branch}`;
  const checkedOut = (await git(repo, ['worktree', 'list', '--porcelain'])).split('\n').some((l) => l === `branch ${ref}`);
  if (checkedOut) throw new Error(`plumbingCommit: ${branch} is checked out; commit there instead`);
  const old = await git(repo, ['rev-parse', '--verify', '--quiet', ref]).then((s) => s.trim(), () => '');
  const parent = old || (await git(repo, ['rev-parse', '--verify', `${opts.from ?? 'main'}^{commit}`])).trim();
  const scratch = await mkdtemp(path.join(tmpdir(), 'ancestry-plumbing-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(scratch, 'index') };
    await git(repo, ['read-tree', parent], { env });
    const lines: string[] = [];
    for (const [file, text] of Object.entries(files)) {
      const blob = (await git(repo, ['hash-object', '-w', '--stdin'], { input: text })).trim();
      lines.push(`100644 ${blob}\t${file}`);
    }
    await git(repo, ['update-index', '--index-info'], { env, input: lines.join('\n') + '\n' });
    const tree = (await git(repo, ['write-tree'], { env })).trim();
    const commit = (await git(repo, [...TEST_GIT, 'commit-tree', tree, '-p', parent, '-m', message])).trim();
    // Compare-and-swap against the tip read above, so a concurrent writer is an error, not a lost commit.
    await git(repo, ['update-ref', ref, commit, ...(old ? [old] : ['0'.repeat(parent.length)])]);
    return commit;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}


/**
 * Files in `dir` that still name `template` (a remote URL, a worktree link, an
 * alternates entry, a state file) and symlinks that point into it: a copy
 * holding one would read or write the template, which every later test shares.
 */
export async function templatePathsIn(dir: string, template: string): Promise<string[]> {
  // Both spellings: on macOS the temp folder is also reachable as /private/var/….
  const roots = [...new Set([template, await realpath(template)])];
  const needles = roots.map((r) => Buffer.from(r));
  const inside = (t: string) => roots.some((r) => t === r || t.startsWith(r + path.sep));
  const found: string[] = [];
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) {
        const target = path.resolve(d, await readlink(p));
        if (inside(target)) found.push(path.relative(dir, p));
      } else if (e.isDirectory()) {
        // Reflog messages may name the template harmlessly; of a repo's objects only
        // `objects/info` (alternates) can point elsewhere, the packed objects are skipped.
        if (e.name === 'logs') continue;
        if (e.name === 'objects') {
          const info = path.join(p, 'info');
          if ((await lstat(info).catch(() => null))?.isDirectory()) await walk(info);
          continue;
        }
        await walk(p);
      } else if (e.isFile()) {
        const text = await readFile(p);
        if (needles.some((n) => text.includes(n))) found.push(path.relative(dir, p));
      }
    }
  };
  await walk(dir);
  return found.sort();
}

/**
 * A fresh copy of a template folder (a repo, or several, built once per file
 * in `beforeAll`), so each test starts from the same state without replaying
 * the git work that made it. Absolute paths stored inside (remote URLs,
 * worktree links) still point at the template: `fix` re-points them, and the
 * copy is refused (removed, then an error) if any file or symlink still names
 * the template afterwards.
 */
export async function copyTemplate(template: string, prefix = 'ancestry-template-copy-', fix?: (copy: string) => Promise<void>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  try {
    await cp(template, dir, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    if (fix) await fix(dir);
    const left = await templatePathsIn(dir, template);
    if (left.length > 0) throw new Error(`copyTemplate: the copy still names the template in ${left.join(', ')}`);
    return dir;
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
}

/**
 * A fingerprint of every file (path, mode, content) and symlink under `dir`:
 * take it after building a template and compare in `afterAll`, so a test that
 * wrote into the shared template fails instead of leaking into later tests.
 */
export async function treeFingerprint(dir: string): Promise<string> {
  const hash = createHash('sha256');
  const walk = async (d: string): Promise<void> => {
    const entries = (await readdir(d, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p);
      if (e.isSymbolicLink()) hash.update(`L ${rel} ${await readlink(p)}\0`);
      else if (e.isDirectory()) {
        hash.update(`D ${rel}\0`);
        await walk(p);
      } else {
        hash.update(`F ${rel} ${(await lstat(p)).mode}\0`);
        hash.update(await readFile(p));
      }
    }
  };
  await walk(dir);
  return hash.digest('hex');
}

/** A template folder built once per test file; `dispose` in `afterAll`. */
export interface TemplateHandle {
  dir: string;
  /** Removes the folder; throws when a test changed it (the copies must be the only thing tests touch). */
  dispose: () => Promise<void>;
}

/**
 * Build a template in a fresh temp folder: on a failed build the folder is
 * removed and the error passes on; afterwards its fingerprint is kept so
 * `dispose` can tell whether any test wrote into it.
 */
export async function buildTemplate(prefix: string, build: (dir: string) => Promise<void>): Promise<TemplateHandle> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  let print: string;
  try {
    await build(dir);
    print = await treeFingerprint(dir);
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  return {
    dir,
    dispose: async () => {
      const now = await treeFingerprint(dir).catch(() => 'unreadable');
      await rm(dir, { recursive: true, force: true });
      if (now !== print) throw new Error(`template ${path.basename(dir)} was changed by a test`);
    },
  };
}

/** A bare remote, the server's data repo (prepared and synced once) and a second clone ("mac"). */
export interface SyncFixture {
  base: string;
  remote: string;
  server: string;
  mac: string;
}

/**
 * Build the sync fixture once (per test file): `remote.git`, `server`
 * (prepared empty with the remote, first sync pushed) and `mac` (a clone).
 * Throws when the state is not what {@link syncFixtureFrom} assumes.
 */
export function makeSyncTemplate(identity: { name: string; email: string }): Promise<TemplateHandle> {
  return buildTemplate('ancestry-sync-template-', (dir) => buildSyncTemplate(dir, identity));
}

async function buildSyncTemplate(template: string, identity: { name: string; email: string }): Promise<void> {
  const remote = path.join(template, 'remote.git');
  const server = path.join(template, 'server');
  await git(template, ['init', '-q', '--bare', '-b', 'main', remote]);
  await prepareDataRepo({ mode: 'empty', dir: server, remoteUrl: remote, identity });
  const index = await IndexDatabase.openInMemory();
  try {
    const first = await syncWithRemote({ dataRepoRoot: server, index, identity });
    if (first.outcome !== 'pushed') throw new Error(`sync template: first sync answered ${first.outcome}`);
    // A push changes nothing in the index, so each copy's fresh empty index is the same state.
    const { c } = index.db.prepare('SELECT count(*) AS c FROM entities').get() as { c: number };
    if (c !== 0) throw new Error('sync template: the first sync indexed records');
  } finally {
    index.close();
  }
  await git(template, ['clone', '-q', remote, path.join(template, 'mac')]);
  // The pushed-refs ledger is keyed by the remote URL: it must not exist yet, or the copies' URLs would not match it.
  if (Object.keys((await readPushedRefs(server)).remotes).length > 0) throw new Error('sync template: the pushed-refs ledger is not empty');
}

/** A copy of a {@link makeSyncTemplate} folder, its remote URLs pointed at the copy's own remote. */
export async function syncFixtureFrom(template: string, prefix = 'ancestry-sync-'): Promise<SyncFixture> {
  // copyTemplate refuses the copy if anything besides these two URLs (a push URL, another remote) still names the template.
  const base = await copyTemplate(template, prefix, async (dir) => {
    for (const repo of ['server', 'mac']) await git(path.join(dir, repo), ['remote', 'set-url', 'origin', path.join(dir, 'remote.git')]);
  });
  return { base, remote: path.join(base, 'remote.git'), server: path.join(base, 'server'), mac: path.join(base, 'mac') };
}
