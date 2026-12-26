import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { configDir, configFilePath, readAppSettings } from '@ancestry-manager/core';

/**
 * Story 25.1 — the load test must NEVER write to the real data repo.
 *
 * `perf:prepare` writes a marker into the throwaway clone; `perf:baseline`
 * refuses to run unless the marker is valid and the sandbox neither is,
 * contains, nor sits inside a configured data repo (ANCESTRY_DATA_REPO_ROOT,
 * `.ancestry-manager.toml`'s data_repo_root, every ANCESTRY_DATA_REPO_ROOT
 * assignment in run.sh) or its own source repo.
 *
 * Paths that cannot be resolved on disk are still protected, by their
 * normalized absolute form — never silently dropped.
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

/** Expand `~`, `$HOME` and `${HOME}` the way a shell would. */
export function expandHome(p: string): string {
  const home = os.homedir();
  let out = p.replace(/\$\{HOME\}|\$HOME\b/g, home);
  if (out === '~') out = home;
  else if (out.startsWith('~/')) out = path.join(home, out.slice(2));
  return out;
}

/** Parse `data_repo_root = "…"` from a .ancestry-manager.toml text. */
export function parseTomlDataRepoRoot(text: string): string | null {
  const m = /^\s*data_repo_root\s*=\s*(?:"([^"]+)"|'([^']+)')/m.exec(text);
  return m?.[1] ?? m?.[2] ?? null;
}

/** Every `[export ]ANCESTRY_DATA_REPO_ROOT=…` assignment in run.sh (quoted values may contain spaces). */
export function parseRunShDataRepoRoots(text: string): string[] {
  const out: string[] = [];
  const re = /^\s*(?:export\s+)?ANCESTRY_DATA_REPO_ROOT=(?:"([^"]*)"|'([^']*)'|([^\s;]+))/gm;
  for (const m of text.matchAll(re)) {
    const v = m[1] ?? m[2] ?? m[3];
    if (v) out.push(v);
  }
  return out;
}

/** Absolute, symlink-resolved form of `p` (relative to `base`); the normalized absolute path if it doesn't exist. */
export async function resolvePath(p: string, base: string): Promise<string> {
  const abs = path.resolve(base, expandHome(p));
  try {
    return await realpath(abs);
  } catch {
    // Not on disk (yet): resolve the deepest existing parent so symlinked
    // parents (e.g. /tmp → /private/tmp) still compare equal.
    const parent = path.dirname(abs);
    if (parent === abs) return abs;
    return path.join(await resolvePath(parent, base), path.basename(abs));
  }
}

/** True when `a` and `b` are the same directory or one contains the other. */
export function overlaps(a: string, b: string): boolean {
  const inside = (child: string, parent: string): boolean => {
    const rel = path.relative(parent, child);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  return inside(a, b) || inside(b, a);
}

/** Real paths of every data repo the app is configured to use. */
export async function protectedRepoPaths(
  appRoot: string,
  env: Record<string, string | undefined>,
): Promise<string[]> {
  const found: Array<{ p: string; base: string }> = [];
  if (env.ANCESTRY_DATA_REPO_ROOT) found.push({ p: env.ANCESTRY_DATA_REPO_ROOT, base: process.cwd() });
  try {
    const t = parseTomlDataRepoRoot(await readFile(configFilePath(env, appRoot), 'utf8'));
    // The server resolves a relative data_repo_root against its cwd: the app root.
    if (t) found.push({ p: t, base: appRoot });
  } catch {
    // no toml — nothing to protect from it
  }
  // Story 28.2: a data repo set up through the app-written settings is protected too.
  try {
    const app = await readAppSettings(configDir(env, appRoot));
    if (app.data_repo_root) found.push({ p: app.data_repo_root, base: appRoot });
  } catch {
    // unreadable app settings — the server would refuse to start anyway
  }
  try {
    for (const r of parseRunShDataRepoRoots(await readFile(path.join(appRoot, 'run.sh'), 'utf8'))) {
      found.push({ p: r, base: appRoot });
    }
  } catch {
    // no run.sh
  }
  const resolved = await Promise.all(found.map(({ p, base }) => resolvePath(p, base)));
  return [...new Set(resolved)];
}

function parseMarker(text: string): SandboxMarker {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SafetyError(`refusing to run: ${SANDBOX_MARKER} is not valid JSON. Recreate the sandbox with perf:prepare.`);
  }
  const m = raw as Partial<SandboxMarker> | null;
  const nums = ['index_rebuild_ms', 'indexed', 'index_errors', 'staging_rebuild_ms'] as const;
  if (
    !m ||
    typeof m !== 'object' ||
    typeof m.source !== 'string' ||
    typeof m.created_at !== 'string' ||
    typeof m.skip_attachments !== 'boolean' ||
    nums.some((k) => typeof m[k] !== 'number')
  ) {
    throw new SafetyError(`refusing to run: ${SANDBOX_MARKER} is incomplete. Recreate the sandbox with perf:prepare.`);
  }
  return m as SandboxMarker;
}

/** Throws SafetyError unless `sandbox` is a marked, non-protected sandbox. Returns its marker. */
export async function assertSafeSandbox(sandbox: string, protectedPaths: string[]): Promise<SandboxMarker> {
  const real = await resolvePath(sandbox, process.cwd());
  try {
    await stat(real);
  } catch {
    throw new SafetyError(`sandbox not found: ${sandbox}`);
  }
  for (const p of protectedPaths) {
    if (overlaps(real, p)) {
      throw new SafetyError(
        `refusing to run: ${real} is, contains or lies inside the configured data repo ${p}. ` +
          'The load test only runs against a separate sandbox made by perf:prepare.',
      );
    }
  }
  let markerText: string;
  try {
    markerText = await readFile(path.join(real, SANDBOX_MARKER), 'utf8');
  } catch {
    throw new SafetyError(
      `refusing to run: ${real} has no ${SANDBOX_MARKER} marker. Create the sandbox with perf:prepare first.`,
    );
  }
  const marker = parseMarker(markerText);
  // The source is (normally) the real data repo the sandbox was cloned from:
  // the sandbox must be separate from it.
  if (overlaps(real, await resolvePath(marker.source, process.cwd()))) {
    throw new SafetyError('refusing to run: the sandbox is, contains or lies inside its own source repo.');
  }
  return marker;
}

/** Throws SafetyError if `target` overlaps a protected path or the source, or exists and is not empty. */
export async function assertSafePrepareTarget(target: string, protectedPaths: string[], source?: string): Promise<void> {
  const real = await resolvePath(target, process.cwd());
  const guarded = source ? [...protectedPaths, await resolvePath(source, process.cwd())] : protectedPaths;
  for (const p of guarded) {
    if (overlaps(real, p)) {
      throw new SafetyError(`refusing to prepare into ${real}: it is, contains or lies inside ${p}.`);
    }
  }
  let s;
  try {
    s = await stat(real);
  } catch {
    return; // does not exist — fine
  }
  if (!s.isDirectory()) throw new SafetyError(`refusing to prepare into ${target}: it exists and is not a directory.`);
  if ((await readdir(real)).length > 0) throw new SafetyError(`refusing to prepare into ${target}: the directory is not empty.`);
}
