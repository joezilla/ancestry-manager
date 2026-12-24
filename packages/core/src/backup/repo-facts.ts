import { statfs } from 'node:fs/promises';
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

/** Entity `.md` files per type (recursive under each folder), staging files and all files at `rev`. */
export async function countAtRev(repo: string, rev: string): Promise<TreeCounts> {
  const out = await git(repo, ['ls-tree', '-r', '--name-only', '-z', rev]);
  const files = out.split('\0').filter((f) => f.length > 0);
  const entity_counts: Record<string, number> = {};
  const prefixes = Object.entries(ENTITY_DIRECTORIES).map(([type, dir]) => [type, `${dir}/`] as const);
  for (const [type] of prefixes) entity_counts[type] = 0;
  let staging_count = 0;
  for (const f of files) {
    if (f.startsWith('staging/')) {
      staging_count += 1;
      continue;
    }
    if (!f.endsWith('.md')) continue;
    for (const [type, prefix] of prefixes) {
      if (f.startsWith(prefix)) {
        entity_counts[type] = (entity_counts[type] ?? 0) + 1;
        break;
      }
    }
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
    // Renames and copies carry the original path as an extra token.
    if (t[0] === 'R' || t[0] === 'C') i += 1;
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
