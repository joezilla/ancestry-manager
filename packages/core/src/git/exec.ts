import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { performance } from 'node:perf_hooks';
import { countEvent, perfEnabled, recordSpan } from '../perf/index.js';

const execFileAsync = promisify(execFile);

/**
 * Run a git command as a child process.
 *
 * Shells out to standard `git` only — no custom transports, no LFS, no
 * submodules (NFR28). The execFile (vs exec) variant avoids shell interpolation
 * vulnerabilities; arguments are passed as a list.
 *
 * @param cwd  Working directory (the data repo root).
 * @param args Git CLI arguments, e.g. ['add', '--all'].
 * @returns The stdout string (with trailing newline trimmed).
 * @throws Error with stderr appended if git exits non-zero.
 */
export async function git(cwd: string, args: string[]): Promise<string> {
  // Story 25.1 — `git.<subcommand>` span + lock-conflict counter (perf mode).
  const perfOn = perfEnabled();
  const start = perfOn ? performance.now() : 0;
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      // Prevent runaway commands consuming all memory in pathological cases.
      maxBuffer: 1024 * 1024 * 100,
      // Use POSIX line endings on output regardless of platform git config.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    if (perfOn) recordSpan(`git.${gitSubcommand(args)}`, performance.now() - start);
    return stdout.replace(/\n$/, '');
  } catch (err) {
    const e = err as { stderr?: string; message?: string; code?: number };
    if (perfOn) {
      recordSpan(`git.${gitSubcommand(args)}`, performance.now() - start, { outcome: 'error' });
      if (isLockConflict(`${e.stderr ?? ''}\n${e.message ?? ''}`)) countEvent('git.lock_conflict');
    }
    const stderr = e.stderr ? `\n${e.stderr}` : '';
    throw new Error(
      `git ${args.join(' ')} failed (exit ${e.code ?? '?'}): ${e.message ?? 'unknown'}${stderr}`,
    );
  }
}

/**
 * The git subcommand for timing labels: the first argument after any
 * leading `-c key=value` pairs (as `gitCommit` passes for identity).
 */
export function gitSubcommand(args: readonly string[]): string {
  let i = 0;
  while (i < args.length && args[i] === '-c') i += 2;
  return args[i] ?? 'unknown';
}

/** True when git failed because another git process holds a lock. */
export function isLockConflict(output: string): boolean {
  return /index\.lock|Another git process seems to be running|Unable to create '.*\.lock'/.test(output);
}
