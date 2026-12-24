import { readFileSync, realpathSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { git } from '../git/exec.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';

/**
 * Story 26.6 — which entity-folder layout a data repo uses (ADR-P2).
 *
 * Recorded in a TRACKED file at the data repo root, `.ancestry-layout.json`,
 * so it travels with clones and exports and can be read at any revision.
 * Absent means `flat` (`<dir>/<ID>.md`); `bucketed-v1` means
 * `<dir>/<c>/<ID>.md`. Story 26.7 writes it in the same commit that moves
 * the files (stage C). An unknown value is an error, never a guess.
 */
export type EntityLayout = 'flat' | 'bucketed-v1';

export const LAYOUT_FILE = '.ancestry-layout.json';

export class RepoLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RepoLayoutError';
  }
}

function parseLayout(text: string, where: string): EntityLayout {
  let value: unknown;
  try {
    value = (JSON.parse(text) as { entity_layout?: unknown }).entity_layout;
  } catch {
    throw new RepoLayoutError(`${where}: ${LAYOUT_FILE} is not valid JSON`);
  }
  if (value === 'bucketed-v1' || value === 'flat') return value;
  throw new RepoLayoutError(`${where}: ${LAYOUT_FILE} names an unknown entity_layout ${JSON.stringify(value)}; this app knows "flat" and "bucketed-v1"`);
}

/** Resolved layout per real repo path; a broken marker is cached as its error (re-read only on refresh). */
const cache = new Map<string, EntityLayout | RepoLayoutError>();
const realKeys = new Map<string, string>();

/** One key per repo, whatever the spelling (symlinked parents, trailing slash). */
function keyOf(dataRepoRoot: string): string {
  const resolved = path.resolve(dataRepoRoot);
  let key = realKeys.get(resolved);
  if (key === undefined) {
    try {
      key = realpathSync(resolved);
    } catch {
      key = resolved;
    }
    realKeys.set(resolved, key);
  }
  return key;
}

/**
 * The repo's current layout (read once per repo, then cached). Writers
 * refresh it at the start of every transaction (under the write lock), so a
 * marker that arrived by pull, reset or revert is seen before the next write.
 * Readers may use a stale value for a moment; they look in both layouts.
 */
export function repoLayout(dataRepoRoot: string): EntityLayout {
  const key = keyOf(dataRepoRoot);
  const hit = cache.get(key);
  if (hit instanceof RepoLayoutError) throw hit;
  if (hit) return hit;
  let layout: EntityLayout | RepoLayoutError = 'flat';
  try {
    layout = parseLayout(readFileSync(path.join(key, LAYOUT_FILE), 'utf8'), key);
  } catch (err) {
    if (err instanceof RepoLayoutError) layout = err;
    else if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  cache.set(key, layout);
  if (layout instanceof RepoLayoutError) throw layout;
  return layout;
}

/** Re-read the marker (every transaction start, after a revert, after 26.7's reshard; tests). */
export function refreshRepoLayout(dataRepoRoot: string): EntityLayout {
  cache.delete(keyOf(dataRepoRoot));
  return repoLayout(dataRepoRoot);
}

/**
 * Write the marker (26.7's stage C, and tests). The caller commits it.
 * Atomic (temp file + rename) and under the repo write lock, so no
 * transaction sees the layout change halfway through.
 */
export async function writeRepoLayout(dataRepoRoot: string, layout: EntityLayout, now: () => Date = () => new Date()): Promise<string> {
  return withRepoWriteLock(dataRepoRoot, 'layout', async () => {
    const file = path.join(dataRepoRoot, LAYOUT_FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ entity_layout: layout, since: now().toISOString() }, null, 2)}\n`, 'utf8');
    await rename(tmp, file);
    refreshRepoLayout(dataRepoRoot);
    return LAYOUT_FILE;
  });
}

/**
 * The layout at a git revision (no marker in that tree → flat). Any other git
 * failure (bad revision, timeout) is thrown, never read as "flat".
 */
export async function layoutAtRev(repo: string, rev: string): Promise<EntityLayout> {
  const listed = await git(repo, ['ls-tree', '--name-only', '--end-of-options', rev, '--', LAYOUT_FILE]);
  if (listed.trim() === '') return 'flat';
  return parseLayout(await git(repo, ['cat-file', '-p', `${rev}:${LAYOUT_FILE}`]), `${rev}`);
}
