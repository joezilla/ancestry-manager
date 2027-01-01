/**
 * Story 14.4 — One-shot startup probe for `ffprobe` in PATH.
 *
 * `extractAvMetadata` runs the system `ffprobe` binary (Story 35.19: directly,
 * by the path found here); we need to know at startup whether the binary
 * exists so `create_attachment.apply()` can conditionally invoke the
 * metadata-extraction branch.
 *
 * Probe runs exactly once during `buildServerContext`. Result is cached on
 * `ctx.ffprobeStatus` and never re-probed — if the user `brew install
 * ffmpeg`'s mid-session, they restart the server.
 */

import { execFile } from 'node:child_process';

export type FfprobeStatus =
  | { available: true; binary_path: string }
  | {
      available: false;
      reason: 'not_in_path' | 'spawn_error' | 'probe_timeout';
      detail?: string;
    };

const DEFAULT_PROBE_TIMEOUT_MS = 5_000;

/**
 * Probe for `ffprobe` in PATH via `which` (POSIX) or `where` (Windows).
 *
 * Internal timeout default is 5s. Tests may override via the second arg
 * (e.g., 50ms for fast timeout-path coverage).
 */
export async function probeFfprobeAvailability(
  opts: { timeoutMs?: number } = {},
): Promise<FfprobeStatus> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  // `which` is the standard POSIX lookup. Windows has `where`, which behaves
  // similarly (returns the full path on stdout, exit 0 on found). Both write
  // to stdout; both exit non-zero on not-found.
  const cmd = process.platform === 'win32' ? 'where' : 'which';

  return new Promise<FfprobeStatus>((resolve) => {
    // Review patch P4 (M1) — dual-timeout mechanism, documented. Both fire
    // at the same deadline:
    //   - execFile's `{timeout}` kills the child process (production safety;
    //     prevents zombie processes if the manual timer race somehow misses).
    //   - manual `setTimeout` settles the Promise (test-environment safety;
    //     mock execFile doesn't honor `{timeout}`).
    // `resolveOnce` guard prevents double-resolve when both fire — the second
    // one is a no-op.
    let settled = false;
    const resolveOnce = (result: FfprobeStatus): void => {
      if (settled) return;
      settled = true;
      clearTimeout(manualTimer);
      resolve(result);
    };
    const manualTimer: NodeJS.Timeout = setTimeout(
      () => resolveOnce({ available: false, reason: 'probe_timeout' }),
      timeoutMs,
    );
    execFile(cmd, ['ffprobe'], { timeout: timeoutMs }, (err, stdout) => {
      if (err) {
        const errno = (err as NodeJS.ErrnoException).code;
        const killed = (err as { killed?: boolean }).killed === true;
        // ENOENT here means `which`/`where` itself isn't installed
        // (treat as not_in_path — we can't probe anyway).
        if (errno === 'ENOENT') {
          resolveOnce({ available: false, reason: 'not_in_path' });
          return;
        }
        // execFile killed the child due to its own {timeout}.
        if (killed) {
          resolveOnce({ available: false, reason: 'probe_timeout' });
          return;
        }
        // Non-zero exit (number) from `which`/`where` → ffprobe not in PATH.
        const exitCode = (err as { code?: unknown }).code;
        if (typeof exitCode === 'number' && exitCode !== 0) {
          resolveOnce({ available: false, reason: 'not_in_path' });
          return;
        }
        resolveOnce({
          available: false,
          reason: 'spawn_error',
          detail: (err as Error).message,
        });
        return;
      }
      // stdout may contain multiple lines on Windows `where` (e.g., when
      // ffprobe.exe AND ffprobe.bat both exist). Take the first non-empty.
      const path = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)[0];
      if (!path) {
        resolveOnce({ available: false, reason: 'not_in_path' });
        return;
      }
      resolveOnce({ available: true, binary_path: path });
    });
  });
}
