import { readFile, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Story 25.1 — the load test must NEVER write to the real data repo.
 *
 * `perf:prepare` writes a marker into the throwaway clone; `perf:baseline`
 * refuses to run unless the marker is there and the sandbox is not one of the
 * configured data repos (ANCESTRY_DATA_REPO_ROOT, .ancestry-manager.toml's
 * data_repo_root, or the path run.sh exports).
 */

export const SANDBOX_MARKER = '.ancestry-perf-sandbox';

export interface SandboxMarker {
  source: string;
  created_at: string;
  skip_attachments: boolean;
  index_rebuild_ms: number;
  indexed: number;
  index_errors: number;
  staging_rebuild_ms: number;
}

export class SafetyError extends Error {
  readonly exitCode = 2 as const;
}

export function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

async function resolveReal(p: string): Promise<string | null> {
  try {
    return await realpath(expandHome(p));
  } catch {
    return null;
  }
}

/** Parse `data_repo_root = "…"` from a .ancestry-manager.toml text. */
export function parseTomlDataRepoRoot(text: string): string | null {
  const m = /^\s*data_repo_root\s*=\s*["']([^"']+)["']/m.exec(text);
  return m?.[1] ?? null;
}

/** Parse `export ANCESTRY_DATA_REPO_ROOT=…` from run.sh. */
export function parseRunShDataRepoRoot(text: string): string | null {
  const m = /^\s*export\s+ANCESTRY_DATA_REPO_ROOT=["']?([^"'\s]+)["']?/m.exec(text);
  return m?.[1] ?? null;
}

/** Real paths of every data repo the app is configured to use. */
export async function protectedRepoPaths(
  appRoot: string,
  env: Record<string, string | undefined>,
): Promise<string[]> {
  const candidates: string[] = [];
  if (env.ANCESTRY_DATA_REPO_ROOT) candidates.push(env.ANCESTRY_DATA_REPO_ROOT);
  for (const [file, parse] of [
    ['.ancestry-manager.toml', parseTomlDataRepoRoot],
    ['run.sh', parseRunShDataRepoRoot],
  ] as const) {
    try {
      const found = parse(await readFile(path.join(appRoot, file), 'utf8'));
      if (found) candidates.push(found);
    } catch {
      // file absent — nothing to protect from it
    }
  }
  const resolved = await Promise.all(candidates.map(resolveReal));
  return [...new Set(resolved.filter((p): p is string => p !== null))];
}

/** Throws SafetyError unless `sandbox` is a marked, non-protected sandbox. Returns its marker. */
export async function assertSafeSandbox(sandbox: string, protectedPaths: string[]): Promise<SandboxMarker> {
  const real = await resolveReal(sandbox);
  if (!real) throw new SafetyError(`sandbox not found: ${sandbox}`);
  if (protectedPaths.includes(real)) {
    throw new SafetyError(
      `refusing to run: ${real} is a configured data repo. The load test only runs against a sandbox made by perf:prepare.`,
    );
  }
  let markerText: string;
  try {
    markerText = await readFile(path.join(real, SANDBOX_MARKER), 'utf8');
  } catch {
    throw new SafetyError(
      `refusing to run: ${real} has no ${SANDBOX_MARKER} marker. Create the sandbox with perf:prepare first.`,
    );
  }
  const marker = JSON.parse(markerText) as SandboxMarker;
  const source = await resolveReal(marker.source);
  if (source === real) throw new SafetyError('refusing to run: the sandbox is its own source repo.');
  return marker;
}

/** Throws SafetyError if `target` is protected or exists and is not empty. */
export async function assertSafePrepareTarget(target: string, protectedPaths: string[]): Promise<void> {
  const real = await resolveReal(target);
  if (real && protectedPaths.includes(real)) {
    throw new SafetyError(`refusing to prepare into ${real}: it is a configured data repo.`);
  }
  try {
    const s = await stat(expandHome(target));
    if (s.isDirectory()) {
      const { readdir } = await import('node:fs/promises');
      if ((await readdir(expandHome(target))).length > 0) {
        throw new SafetyError(`refusing to prepare into ${target}: the directory is not empty.`);
      }
    } else {
      throw new SafetyError(`refusing to prepare into ${target}: it exists and is not a directory.`);
    }
  } catch (err) {
    if (err instanceof SafetyError) throw err;
    // does not exist — fine
  }
}
