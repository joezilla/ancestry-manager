import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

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
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      // Prevent runaway commands consuming all memory in pathological cases.
      maxBuffer: 1024 * 1024 * 100,
      // Use POSIX line endings on output regardless of platform git config.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return stdout.replace(/\n$/, '');
  } catch (err) {
    const e = err as { stderr?: string; message?: string; code?: number };
    const stderr = e.stderr ? `\n${e.stderr}` : '';
    throw new Error(
      `git ${args.join(' ')} failed (exit ${e.code ?? '?'}): ${e.message ?? 'unknown'}${stderr}`,
    );
  }
}
