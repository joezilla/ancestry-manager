import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { performance } from 'node:perf_hooks';
import { countEvent, perfEnabled, recordSpan } from '../perf/index.js';
import { redactSecrets } from '../redact/secrets.js';

const execFileAsync = promisify(execFile);

/**
 * Story 25.3 — optional per-command git settings for speed. Applied with
 * `-c` on every call, so the data repo's `.git/config` is never changed.
 * (`core.untrackedCache` does store a cache extension inside `.git/index`;
 * git manages it and drops it again when the setting is off.)
 */
let perfConfigArgs: string[] = [];

export interface GitPerformanceSettings {
  /** core.fsmonitor=true (built-in daemon; macOS/Windows, git ≥ 2.36). */
  fsmonitor: boolean;
  /** core.untrackedCache=true (no daemon). */
  untrackedCache: boolean;
}

export function configureGitPerformance(settings: GitPerformanceSettings): void {
  perfConfigArgs = [
    ...(settings.untrackedCache ? ['-c', 'core.untrackedCache=true'] : []),
    ...(settings.fsmonitor ? ['-c', 'core.fsmonitor=true'] : []),
  ];
}

export function gitPerformanceArgs(): readonly string[] {
  return perfConfigArgs;
}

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
/**
 * Story 26.8 review — git environment variables that redirect a command to
 * another repository, index or object store. A hook, IDE task or wrapper can
 * leave them set; every core call means "the repo at `cwd`", so they are
 * removed (otherwise a restore could act on the user's live repo).
 */
export const REPO_REDIRECTING_GIT_ENV = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
] as const;

/** The environment every core git child process runs with (exported for streaming spawns). */
export function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1' };
  for (const k of REPO_REDIRECTING_GIT_ENV) delete env[k];
  return env;
}

export async function git(cwd: string, args: string[], opts: { input?: string; timeoutMs?: number; env?: Record<string, string> } = {}): Promise<string> {
  if (perfConfigArgs.length > 0) args = [...perfConfigArgs, ...args];
  // Story 25.1 — `git.<subcommand>` span + lock-conflict counter (perf mode).
  const perfOn = perfEnabled();
  const start = perfOn ? performance.now() : 0;
  try {
    const pending = execFileAsync('git', args, {
      cwd,
      // Prevent runaway commands consuming all memory in pathological cases.
      maxBuffer: 1024 * 1024 * 100,
      // Use POSIX line endings on output regardless of platform git config.
      // Story 25.2 review: GIT_LITERAL_PATHSPECS — paths are always literal
      // (a file name with `[`, `*` or `?` must never match another file).
      env: opts.env ? { ...gitEnv(), ...opts.env } : gitEnv(),
      // Story 26.4b review: network commands (fetch) get a bound; SIGTERM on expiry.
      ...(opts.timeoutMs !== undefined ? { timeout: opts.timeoutMs, killSignal: 'SIGTERM' as const } : {}),
    });
    // Story 25.2 review: long path lists go through stdin
    // (`--pathspec-from-file=-`) instead of argv, which has a size limit.
    // Story 26.7: a git that exits before reading its stdin (a bad option, a
    // failed command) must surface as that git error, not crash the process
    // with an unhandled EPIPE on the pipe.
    pending.child.stdin?.on('error', () => undefined);
    if (opts.input !== undefined) pending.child.stdin?.end(opts.input);
    else pending.child.stdin?.end();
    const { stdout } = await pending;
    if (perfOn) recordSpan(`git.${gitSubcommand(args)}`, performance.now() - start);
    return stdout.replace(/\n$/, '');
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string; code?: number | string; signal?: string | null };
    if (perfOn) {
      recordSpan(`git.${gitSubcommand(args)}`, performance.now() - start, { outcome: 'error' });
      // stderr only: e.message holds the whole command line (commit messages,
      // paths), which could match by accident.
      if (isLockConflict(e.stderr ?? '')) countEvent('git.lock_conflict');
    }
    // Story 35.6 — never the argv (commit messages, identities, paths, remote URLs); stderr stays for the matchers.
    const error = gitErrorFrom(args, e);
    // Story 29.10 — stdout kept on the error (`push --porcelain` reports each ref there, also when one is rejected).
    // Review 29.10: not enumerable, so a logged error object (pino's err serializer) never carries file contents.
    Object.defineProperty(error, 'stdout', { value: typeof e.stdout === 'string' ? e.stdout : '', enumerable: false, writable: false, configurable: true });
    throw error;
  }
}

/**
 * Story 29.3 — like {@link git}, but stdout as bytes, untrimmed: for
 * `cat-file --batch`, whose framing counts bytes (UTF-8 names are multibyte).
 */
export async function gitBytes(cwd: string, args: string[], opts: { input?: string } = {}): Promise<Buffer> {
  if (perfConfigArgs.length > 0) args = [...perfConfigArgs, ...args];
  const perfOn = perfEnabled();
  const start = perfOn ? performance.now() : 0;
  try {
    const pending = execFileAsync('git', args, { cwd, maxBuffer: 1024 * 1024 * 100, env: gitEnv(), encoding: 'buffer' });
    pending.child.stdin?.on('error', () => undefined);
    if (opts.input !== undefined) pending.child.stdin?.end(opts.input);
    else pending.child.stdin?.end();
    const { stdout } = await pending;
    if (perfOn) recordSpan(`git.${gitSubcommand(args)}`, performance.now() - start);
    return stdout;
  } catch (err) {
    const e = err as { stderr?: Buffer | string; message?: string; code?: number | string; signal?: string | null };
    if (perfOn) recordSpan(`git.${gitSubcommand(args)}`, performance.now() - start, { outcome: 'error' });
    throw gitErrorFrom(args, { ...e, stderr: e.stderr === undefined ? undefined : e.stderr.toString() });
  }
}

/**
 * Story 35.6 — a failed git command. The message is
 * `git <subcommand> failed (exit N[, signal S])` plus git's stderr: never the
 * argv, which holds commit messages, author identities, file paths and remote
 * URLs. Callers keep matching on `(exit 1)` and stderr phrases. `stderr` is
 * not enumerable, so a logged error never repeats it unredacted; log through
 * core's `redactError` (the server's loggers do).
 */
export class GitError extends Error {
  readonly subcommand: string;
  readonly exitCode: number | null;
  readonly signal: string | null;
  declare readonly stderr: string;
  constructor(subcommand: string, exitCode: number | null, signal: string | null, stderr: string, cause?: string) {
    const how = `exit ${exitCode ?? '?'}${signal ? `, signal ${signal}` : ''}`;
    // Review 35.6 — URL credentials and tokens never reach the message (4xx bodies and wrapper errors quote it);
    // the matchers' phrases (`already exists`, `CONFLICT`, network errors) are untouched.
    const tail = stderr.trim() ? `\n${redactSecrets(stderr.replace(/\n$/, ''))}` : cause ? `\n${redactSecrets(cause)}` : '';
    super(`git ${subcommand} failed (${how})${tail}`);
    this.name = 'GitError';
    this.subcommand = subcommand;
    this.exitCode = exitCode;
    this.signal = signal;
    Object.defineProperty(this, 'stderr', { value: stderr, enumerable: false, writable: false, configurable: true });
  }
}

/** Story 35.6 — a {@link GitError} from an execFile failure (or a spawn's exit). */
export function gitErrorFrom(args: readonly string[], e: { stderr?: string | undefined; message?: string; code?: number | string | null; signal?: string | null }): GitError {
  const exit = typeof e.code === 'number' ? e.code : null;
  // A spawn failure (git missing, maxBuffer) has a string code and a message
  // without the command line; "Command failed: …" messages repeat the argv.
  const cause = typeof e.code === 'string' && e.message && !e.message.startsWith('Command failed') ? `${e.code}: ${e.message}` : undefined;
  // Review 35.6 — the subcommand is a git verb, never an argument the heuristic mistook for one (a path, a value).
  const sub = gitSubcommand(args);
  return new GitError(/^[a-z][a-z0-9-]{0,39}$/.test(sub) ? sub : 'unknown', exit, e.signal ?? null, e.stderr ?? '', cause);
}

/**
 * The git subcommand for timing labels: the first argument after any leading
 * global options (`-c key=value` and `-C dir` take a value; `--no-pager`,
 * `--git-dir=…` and the like don't).
 */
export function gitSubcommand(args: readonly string[]): string {
  let i = 0;
  while (i < args.length && (args[i] ?? '').startsWith('-')) {
    i += args[i] === '-c' || args[i] === '-C' ? 2 : 1;
  }
  return args[i] ?? 'unknown';
}

/** True when git failed because another git process holds a lock. */
export function isLockConflict(output: string): boolean {
  return /index\.lock|Another git process seems to be running|Unable to create '.*\.lock'|cannot lock ref/.test(output);
}
