import { lstat, realpath, statfs } from 'node:fs/promises';
import path from 'node:path';
import { ENTITY_DIRECTORIES } from '../canonical-store/paths.js';
import { git } from '../git/exec.js';
import { BackupError } from './manifest.js';

/**
 * Story 26.8 — facts about a data repo that export and import both need,
 * read from git (committed state), never from the working tree or the index.
 */

export interface TreeCounts {
  entity_counts: Record<string, number>;
  staging_count: number;
  tracked_files: number;
}

/**
 * Entity files per type, staging files and all files at `rev`.
 *
 * Entities are counted with the SAME rule `rebuildIndex` uses: `.md` files
 * directly inside each entity folder. Story 26.6 (hash-bucket folders)
 * must change both together.
 */
export async function countAtRev(repo: string, rev: string): Promise<TreeCounts> {
  const out = await git(repo, ['ls-tree', '-r', '--full-tree', '--name-only', '-z', rev]);
  const files = out.split('\0').filter((f) => f.length > 0);
  const byDir = new Map<string, string>(Object.entries(ENTITY_DIRECTORIES).map(([type, dir]) => [dir, type]));
  const entity_counts: Record<string, number> = {};
  for (const type of byDir.values()) entity_counts[type] = 0;
  let staging_count = 0;
  for (const f of files) {
    if (f.startsWith('staging/')) {
      staging_count += 1;
      continue;
    }
    const slash = f.indexOf('/');
    if (slash < 0 || f.indexOf('/', slash + 1) >= 0 || !f.endsWith('.md')) continue;
    const type = byDir.get(f.slice(0, slash));
    if (type) entity_counts[type] = (entity_counts[type] ?? 0) + 1;
  }
  return { entity_counts, staging_count, tracked_files: files.length };
}

/** Uncommitted changes (tracked or untracked, not ignored). */
export async function dirtyPaths(repo: string): Promise<string[]> {
  const out = await git(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const tokens = out.split('\0').filter((t) => t.length > 0);
  const paths: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? '';
    paths.push(t.slice(3));
    // Renames and copies (in either column) carry the original path as an extra token.
    if (t[0] === 'R' || t[0] === 'C' || t[1] === 'R' || t[1] === 'C') i += 1;
  }
  return paths;
}

/** Throw `no_space` unless the filesystem holding `dir` (or its nearest existing parent) has `needed` bytes free. */
export async function assertFreeSpace(dir: string, needed: number): Promise<void> {
  let probe = path.resolve(dir);
  for (;;) {
    try {
      const s = await statfs(probe);
      const free = Number(s.bavail) * Number(s.bsize);
      if (free < needed) {
        throw new BackupError(
          'no_space',
          `not enough free space near ${dir}: need about ${formatBytes(needed)}, ${formatBytes(free)} free`,
        );
      }
      return;
    } catch (err) {
      if (err instanceof BackupError) throw err;
      const parent = path.dirname(probe);
      if (parent === probe) throw err;
      probe = parent;
    }
  }
}

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GiB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MiB`;
  return `${Math.round(n / 1024)} KiB`;
}

/** The repo's object store size in bytes (packs + loose), from `git count-objects -v`. */
export async function objectStoreBytes(repo: string): Promise<number> {
  const out = await git(repo, ['count-objects', '-v']);
  const kib = (key: string): number => Number(new RegExp(`^${key}: (\\d+)$`, 'm').exec(out)?.[1] ?? 0);
  return (kib('size-pack') + kib('size')) * 1024;
}

/** `name → sha` for the refs a bundle carries (HEAD reported separately). */
export async function bundleHeads(cwd: string, bundle: string): Promise<{ refs: Record<string, string>; head: string | null }> {
  const out = await git(cwd, ['bundle', 'list-heads', bundle]);
  const refs: Record<string, string> = {};
  let head: string | null = null;
  for (const line of out.split('\n')) {
    const m = /^([0-9a-f]{40,64}) (\S+)$/.exec(line.trim());
    if (!m) continue;
    const [, sha, name] = m as unknown as [string, string, string];
    if (name === 'HEAD') head = sha;
    else refs[name] = sha;
  }
  return { refs, head };
}

/** Local branches and tags → object SHA. */
export async function localRefs(repo: string): Promise<Record<string, string>> {
  const out = await git(repo, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags']);
  const refs: Record<string, string> = {};
  for (const line of out.split('\n')) {
    const [name, sha] = line.split(' ');
    if (name && sha) refs[name] = sha;
  }
  return refs;
}

/** True on platforms whose default filesystems ignore case (macOS, Windows). */
export const CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';

/**
 * Absolute, symlink-resolved form of `p`. For a path that does not exist
 * yet, the deepest existing parent is resolved and the rest appended, so
 * symlinked parents (e.g. /tmp → /private/tmp) still compare equal.
 */
export async function realpathDeep(p: string): Promise<string> {
  const abs = path.resolve(p);
  try {
    return await realpath(abs);
  } catch {
    const parent = path.dirname(abs);
    if (parent === abs) return abs;
    return path.join(await realpathDeep(parent), path.basename(abs));
  }
}

/** True when `child` is `parent` or lies inside it (case-insensitive where the filesystem is). */
export function isInside(child: string, parent: string): boolean {
  const norm = (p: string): string => (CASE_INSENSITIVE_FS ? p.toLowerCase() : p);
  const rel = path.relative(norm(parent), norm(child));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** True when `p` itself is a symbolic link. */
export async function isSymlink(p: string): Promise<boolean> {
  try {
    return (await lstat(p)).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The git work tree containing `p` (or its nearest existing parent), if any. */
export async function enclosingWorkTree(p: string): Promise<string | null> {
  let probe = path.resolve(p);
  for (;;) {
    try {
      await lstat(probe);
      break;
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return null;
      probe = parent;
    }
  }
  try {
    return await git(probe, ['rev-parse', '--show-toplevel']);
  } catch {
    return null;
  }
}

/** A filesystem error, with its code, as a BackupError (for anything but "not found"). */
export function ioError(what: string, err: unknown): BackupError {
  const e = err as NodeJS.ErrnoException;
  return new BackupError('io', `${what}: ${e.code ?? ''} ${e.message ?? String(err)}`.trim());
}
