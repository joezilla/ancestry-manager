import { lstat, realpath, statfs } from 'node:fs/promises';
import path from 'node:path';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { ENTITY_DIRECTORIES, countEntityRelPaths } from '../canonical-store/paths.js';
import { catFileBatch } from '../staging/history.js';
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
 * Story 26.6: entities are counted with THE counting rule
 * (`countEntityRelPaths`, the same one `rebuildIndex` indexes by): `.md` files
 * directly in an entity folder (flat) or in one of its 32 bucket folders,
 * each id once, misplaced files not counted.
 */
export async function countAtRev(repo: string, rev: string): Promise<TreeCounts> {
  const out = await git(repo, ['ls-tree', '-r', '--full-tree', '--name-only', '-z', rev]);
  const files = out.split('\0').filter((f) => f.length > 0);
  const staging_count = files.filter((f) => f.startsWith('staging/')).length;
  const entity_counts: Record<string, number> = countEntityRelPaths(files);
  return { entity_counts, staging_count, tracked_files: files.length };
}

/**
 * Story 26.7 T10a — the distinct blobs the attachment records at `rev` need
 * (`storage: blob`), read from git with one `cat-file --batch`. Records point
 * at their file by sha256 and size only (no bucket, key or URL), which is
 * what lets an export be restored into a different blob store.
 * A record that can't be parsed, or whose sha256/size is unusable, is an error:
 * a full export must not silently miss a file.
 */
export async function blobRefsAtRev(repo: string, rev: string): Promise<Array<{ sha256: string; size: number }>> {
  const dir = ENTITY_DIRECTORIES.attachment;
  const out = await git(repo, ['ls-tree', '-r', '-z', '--name-only', rev, '--', `${dir}/`]);
  const files = out.split('\0').filter((f) => f.endsWith('.md'));
  const contents = await catFileBatch(repo, files.map((f) => `${rev}:${f}`));
  const bySha = new Map<string, number>();
  files.forEach((file, i) => {
    const obj = contents[i];
    if (!obj) throw new BackupError('io', `cannot read ${file} at ${rev}`);
    let fm: Record<string, unknown>;
    try {
      fm = parseFrontmatter(obj.content.toString('utf8')).frontmatter as unknown as Record<string, unknown>;
    } catch (err) {
      throw new BackupError('io', `${file} can't be parsed: ${(err as Error).message.split('\n')[0]}`);
    }
    if (fm['storage'] !== 'blob') return;
    const sha = fm['sha256'];
    const size = fm['size_bytes'];
    if (typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha) || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
      throw new BackupError('io', `${file} is a blob record without a usable sha256 and size`);
    }
    const seen = bySha.get(sha);
    if (seen !== undefined && seen !== size) throw new BackupError('io', `blob ${sha} is recorded with two sizes (${seen}, ${size})`);
    bySha.set(sha, size);
  });
  return [...bySha].map(([sha256, size]) => ({ sha256, size })).sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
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
