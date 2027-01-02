import type { Provenance } from '../types/frontmatter.js';
import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { git } from './exec.js';
import { identityConfigArgs, viaTokenTrailerArgs, viaTokenTrailerLine, type CommitIdentity } from './identity.js';
import { withMessageFile } from './refs-util.js';
import { headCommit, headWithParents, type AppCommit } from './index-head.js';

/**
 * Structured commit message inputs. The commit message body encodes:
 *   - request_id (ULID; idempotency key)
 *   - batch_id   (optional; groups related staged writes)
 *   - provenance (human or agent identification)
 *   - reasoning  (free-text note explaining the change)
 *
 * The first line is the short summary; the body holds the structured fields.
 * This matches project-context.md Top 10 Rule 5 (atomic commits with
 * structured commit messages).
 */
export interface CommitMeta {
  /** Operation name, e.g., 'create_source', 'approve_staged_write'. */
  operation: string;
  /** Optional scope suffix, e.g., 'person', 'source/inbox'. */
  scope?: string;
  /** One-line human-readable summary. */
  summary: string;
  /** ULID of the originating request. */
  requestId: string;
  /** Optional batch identifier for grouped operations. */
  batchId?: string;
  /** Who initiated the change. */
  provenance: Provenance;
  /** Optional reasoning note. Markdown allowed. */
  reasoning?: string;
  /**
   * Machine-readable `key: value` lines, written after
   * `provenance:` and before `reasoning:`. Keys are `[a-z_]+`; values are a
   * single line (a newline would let a value forge another trailer).
   */
  trailers?: ReadonlyArray<readonly [string, string]>;
}

/**
 * Format a CommitMeta into the canonical commit-message string format.
 *
 * Format:
 *   <operation>(<scope>): <summary>
 *
 *   request_id: <ULID>
 *   batch_id: <ULID>            (omitted if absent)
 *   provenance: <human | agent:<model>@<version>/<prompt_template_id>>
 *   reasoning: |
 *     <free text, possibly multi-line>
 */
export function formatCommitMessage(meta: CommitMeta): string {
  const scopeSegment = meta.scope ? `(${meta.scope})` : '';
  const header = `${meta.operation}${scopeSegment}: ${meta.summary}`;

  const lines: string[] = [header, ''];
  lines.push(`request_id: ${meta.requestId}`);
  if (meta.batchId) {
    lines.push(`batch_id: ${meta.batchId}`);
  }

  const provenanceStr =
    meta.provenance.kind === 'human'
      ? 'human'
      : `agent:${meta.provenance.model}@${meta.provenance.version}/${meta.provenance.prompt_template_id}`;
  lines.push(`provenance: ${provenanceStr}`);

  for (const [key, value] of meta.trailers ?? []) {
    if (!/^[a-z_]+$/.test(key)) throw new Error(`commit trailer key '${key}' must match [a-z_]+`);
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1F\x7F]/.test(value)) throw new Error(`commit trailer '${key}' must be a single line without control characters`);
    lines.push(`${key}: ${value}`);
  }

  if (meta.reasoning) {
    lines.push(`reasoning: |`);
    for (const reasonLine of meta.reasoning.split('\n')) {
      lines.push(`  ${reasonLine}`);
    }
  }

  return lines.join('\n');
}

/**
 * Initialize a new git repository if one doesn't exist. Idempotent.
 * Configures `init.defaultBranch=main`.
 */
export async function gitInit(cwd: string): Promise<void> {
  try {
    await git(cwd, ['rev-parse', '--git-dir']);
    return; // already initialized
  } catch {
    // not initialized; proceed
  }
  await git(cwd, ['init', '-b', 'main']);
}

/**
 * Stage one or more paths (relative to cwd).
 */
export async function gitAdd(cwd: string, paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return;
  await git(cwd, ['add', ...pathspecArgs(paths)], pathspecInput(paths));
}

/**
 * Up to this many paths go on the command line; longer
 * lists go through stdin (`--pathspec-from-file=- --pathspec-file-nul`),
 * which has no size limit.
 */
const ARGV_PATH_LIMIT = 100;

function pathspecArgs(paths: readonly string[]): string[] {
  return paths.length > ARGV_PATH_LIMIT ? ['--pathspec-from-file=-', '--pathspec-file-nul'] : ['--', ...paths];
}

function pathspecInput(paths: readonly string[]): { input?: string } {
  return paths.length > ARGV_PATH_LIMIT ? { input: paths.join('\0') } : {};
}

/**
 * Create a git commit with a structured commit message.
 *
 * The author/committer identity defaults to environment-configured git
 * settings unless overridden via `identity`. Production callers may pass a
 * deterministic identity (e.g., from .ancestry-manager.toml) so commits are
 * attributable to the user's git config rather than the host's.
 */
export async function gitCommit(
  cwd: string,
  meta: CommitMeta,
  identity?: CommitIdentity,
  /**
   * Commit ONLY these paths (`git commit -- <paths>`), never
   * whatever else happens to be staged (another writer's files). Omit only
   * where the caller owns the whole index (migrations).
   */
  paths?: readonly string[],
): Promise<string> {
  return (await commitWith(cwd, meta, identity, paths, headWithParents)).sha;
}

/**
 * {@link gitCommit}, also returning the new commit's parents and changed paths
 * with their blob ids (same number of git calls: one `log --raw` in place of
 * the sha read), for an index-head advance (I-13).
 */
export async function gitCommitDetailed(
  cwd: string,
  meta: CommitMeta,
  identity?: CommitIdentity,
  paths?: readonly string[],
): Promise<AppCommit> {
  return commitWith(cwd, meta, identity, paths, headCommit);
}

async function commitWith<R>(
  cwd: string,
  meta: CommitMeta,
  identity: CommitIdentity | undefined,
  paths: readonly string[] | undefined,
  readHead: (cwd: string) => Promise<R>,
): Promise<R> {
  const message = formatCommitMessage(meta);
  return withCommitMessageFile(message, async (messageArgs) => {
    const args = [...identityConfigArgs(identity), 'commit', ...messageArgs, ...viaTokenTrailerArgs(identity)];
    if (paths !== undefined) {
      // An empty pathspec would commit everything staged — another writer's
      // files. Refuse instead.
      if (paths.length === 0) throw new Error('gitCommit: refusing to commit with an empty path list');
      args.push(...pathspecArgs(paths));
    }
    await git(cwd, args, paths !== undefined ? pathspecInput(paths) : {});

    return readHead(cwd);
  });
}

/**
 * A commit that changes no file (an all-rejected merge: the
 * decisions are history): `commit-tree` with HEAD's tree on top of HEAD, then
 * the checked-out branch moves from HEAD only (never a forced move). Nothing
 * staged by another writer can slip in, unlike `git commit --allow-empty`.
 */
export async function gitCommitEmpty(cwd: string, meta: CommitMeta, identity?: CommitIdentity): Promise<string> {
  return (await gitCommitEmptyDetailed(cwd, meta, identity)).sha;
}

/** {@link gitCommitEmpty}, also returning the new commit's parent and (no) changes. */
export async function gitCommitEmptyDetailed(cwd: string, meta: CommitMeta, identity?: CommitIdentity): Promise<AppCommit> {
  const ref = (await git(cwd, ['symbolic-ref', '-q', 'HEAD'])).trim();
  const head = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
  const via = viaTokenTrailerLine(identity);
  const message = formatCommitMessage(meta) + (via ? `\n\n${via}` : '');
  return withCommitMessageFile(message, async (messageArgs) => {
    const sha = (await git(cwd, [...identityConfigArgs(identity), 'commit-tree', `${head}^{tree}`, '-p', head, ...messageArgs])).trim();
    await git(cwd, ['update-ref', ref, sha, head]);
    // Built on HEAD's own tree with HEAD as its one parent (the update-ref checks HEAD did not move): nothing changed.
    return { sha, parents: [head], changes: [] };
  });
}

/**
 * Pass a commit message as a file (`-F <file>`), never as
 * one `-m` argument: a long message (an edited payload in a decision trailer)
 * would exceed the per-argument limit on Linux (E2BIG, ~128 KiB). The file
 * lives in a private temp folder and is removed afterwards.
 */
export function withCommitMessageFile<T>(message: string, fn: (messageArgs: string[]) => Promise<T>): Promise<T> {
  return withMessageFile(message, (file) => fn(['-F', file]));
}

/**
 * List all uncommitted changes (porcelain format).
 * Returns a possibly-empty array of {status, path} pairs.
 */
export async function gitStatus(cwd: string): Promise<Array<{ status: string; path: string }>> {
  const out = await git(cwd, ['status', '--porcelain=v1', '-z']);
  if (out.length === 0) return [];
  // -z uses NUL terminators. Each entry is `XY <path>` where XY is 2-char status.
  return out
    .split('\0')
    .filter((s) => s.length > 0)
    .map((line) => ({
      status: line.slice(0, 2),
      path: line.slice(3),
    }));
}

/**
 * Of `paths`, those git can add and commit: the ones that
 * exist on disk or are tracked in the index. A path that was deleted but
 * never tracked (e.g. clearing a translation that was never written) has
 * nothing to commit, and `git add` / `git commit --` would fail on it.
 */
export async function committablePaths(cwd: string, paths: readonly string[]): Promise<string[]> {
  const unique = [...new Set(paths)];
  if (unique.length === 0) return [];
  const missing: string[] = [];
  const present: string[] = [];
  await Promise.all(
    unique.map(async (p) => {
      try {
        await lstat(path.join(cwd, p));
        present.push(p);
      } catch {
        missing.push(p);
      }
    }),
  );
  if (missing.length === 0) return unique;
  // `git ls-files` has no --pathspec-from-file, so the paths go
  // on argv in slices (a long list used to make git exit and Node crash).
  const tracked = new Set<string>();
  for (let i = 0; i < missing.length; i += ARGV_PATH_LIMIT) {
    const slice = missing.slice(i, i + ARGV_PATH_LIMIT);
    for (const p of (await git(cwd, ['ls-files', '-z', '--', ...slice])).split('\0')) if (p) tracked.add(p);
  }
  return unique.filter((p) => present.includes(p) || tracked.has(p));
}

/** Pre-write contents of each path (null = did not exist). */
export type PathSnapshot = Map<string, Buffer | null>;

/**
 * Record what each path holds before a write, so a
 * rollback can put back exactly that. (Restoring "to HEAD" deleted files
 * another writer had not committed yet, and lost earlier uncommitted edits.)
 */
export async function snapshotPaths(cwd: string, paths: readonly string[]): Promise<PathSnapshot> {
  const snap: PathSnapshot = new Map();
  await Promise.all(
    [...new Set(paths)].map(async (p) => {
      try {
        snap.set(p, await readFile(path.join(cwd, p)));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        snap.set(p, null);
      }
    }),
  );
  return snap;
}

/**
 * Roll back to a snapshot: rewrite each path's previous
 * contents (or delete it if it did not exist), then unstage those paths.
 * Every step runs even if another fails; all failures are reported together.
 * No other file is touched.
 */
export async function restoreSnapshot(cwd: string, snap: PathSnapshot): Promise<void> {
  const errors: string[] = [];
  await Promise.all(
    [...snap].map(async ([p, before]) => {
      const abs = path.join(cwd, p);
      try {
        if (before === null) await rm(abs, { force: true });
        else {
          await mkdir(path.dirname(abs), { recursive: true });
          await writeFile(abs, before);
        }
      } catch (err) {
        errors.push(`${p}: ${(err as Error).message}`);
      }
    }),
  );
  const paths = [...snap.keys()];
  if (paths.length > 0) {
    try {
      // Unstage: the index entry goes back to HEAD (or away if not in HEAD).
      await git(cwd, ['reset', '-q', 'HEAD', ...pathspecArgs(paths)], pathspecInput(paths));
    } catch (err) {
      try {
        // No HEAD yet (empty repository): just drop the index entries.
        await git(cwd, ['rm', '--cached', '-q', '-r', '--ignore-unmatch', ...pathspecArgs(paths)], pathspecInput(paths));
      } catch {
        errors.push(`unstage: ${(err as Error).message}`);
      }
    }
  }
  if (errors.length > 0) throw new Error(`restoreSnapshot failed: ${errors.join('; ')}`);
}
