import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { git } from '../git/exec.js';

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

const cache = new Map<string, EntityLayout>();

/** The repo's current layout (read once per root, then cached). */
export function repoLayout(dataRepoRoot: string): EntityLayout {
  const key = path.resolve(dataRepoRoot);
  const hit = cache.get(key);
  if (hit) return hit;
  let layout: EntityLayout = 'flat';
  try {
    layout = parseLayout(readFileSync(path.join(key, LAYOUT_FILE), 'utf8'), key);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  cache.set(key, layout);
  return layout;
}

/** Forget the cached layout (26.7 calls this after the reshard commit; tests too). */
export function refreshRepoLayout(dataRepoRoot: string): EntityLayout {
  cache.delete(path.resolve(dataRepoRoot));
  return repoLayout(dataRepoRoot);
}

/** Write the marker (26.7's stage C, and tests). The caller commits it. */
export async function writeRepoLayout(dataRepoRoot: string, layout: EntityLayout, now: () => Date = () => new Date()): Promise<string> {
  const file = path.join(dataRepoRoot, LAYOUT_FILE);
  await writeFile(file, `${JSON.stringify({ entity_layout: layout, since: now().toISOString() }, null, 2)}\n`, 'utf8');
  refreshRepoLayout(dataRepoRoot);
  return LAYOUT_FILE;
}

/** The layout at a git revision (absent marker → flat). */
export async function layoutAtRev(repo: string, rev: string): Promise<EntityLayout> {
  let text: string;
  try {
    text = await git(repo, ['cat-file', '-p', `${rev}:${LAYOUT_FILE}`]);
  } catch {
    return 'flat';
  }
  return parseLayout(text, `${rev}`);
}
