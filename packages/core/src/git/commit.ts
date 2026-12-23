import type { Provenance } from '../types/frontmatter.js';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { git } from './exec.js';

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
export async function gitAdd(cwd: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await git(cwd, ['add', '--', ...paths]);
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
  identity?: { name: string; email: string },
  /**
   * Story 25.2 — commit ONLY these paths (`git commit -- <paths>`), never
   * whatever else happens to be staged (another writer's files). Omit only
   * where the caller owns the whole index (migrations).
   */
  paths?: readonly string[],
): Promise<string> {
  const message = formatCommitMessage(meta);
  const args = ['commit', '-m', message];
  if (identity) {
    args.unshift('-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`);
  }
  if (paths && paths.length > 0) args.push('--', ...paths);
  // Use -F - would be cleaner for multi-line but execFile + arg list handles it
  // since `-m` accepts a literal string with embedded newlines.
  await git(cwd, args);

  const sha = await git(cwd, ['rev-parse', 'HEAD']);
  return sha;
}

/**
 * Hard-reset working tree to HEAD (rollback uncommitted changes).
 *
 * Story 25.2: only for callers that own the whole working tree (forward-only
 * migrations at boot). Everything else uses `gitRestorePaths`, because a
 * hard reset also deletes other writers' uncommitted files (e.g. a batch's
 * staging files waiting for their chunk commit).
 */
export async function gitResetHard(cwd: string): Promise<void> {
  await git(cwd, ['reset', '--hard', 'HEAD']);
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

const ARG_CHUNK = 200;

function chunks<T>(arr: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Story 25.2 — roll back ONLY these paths (repo-relative) to HEAD:
 * - paths tracked in HEAD are unstaged and restored to their HEAD content;
 * - paths new since HEAD are unstaged and deleted from disk.
 * Every other file — staged, modified or untracked — is left alone.
 */
export async function gitRestorePaths(cwd: string, paths: readonly string[]): Promise<void> {
  const unique = [...new Set(paths)];
  if (unique.length === 0) return;
  const tracked = new Set<string>();
  for (const part of chunks(unique, ARG_CHUNK)) {
    try {
      const out = await git(cwd, ['ls-tree', '-r', '--name-only', 'HEAD', '--', ...part]);
      for (const line of out.split('\n')) if (line) tracked.add(line);
    } catch {
      // No HEAD yet (empty repo): nothing is tracked.
    }
  }
  const inHead = unique.filter((p) => tracked.has(p));
  const added = unique.filter((p) => !tracked.has(p));
  for (const part of chunks(inHead, ARG_CHUNK)) {
    await git(cwd, ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...part]);
  }
  for (const part of chunks(added, ARG_CHUNK)) {
    await git(cwd, ['rm', '--cached', '-q', '--ignore-unmatch', '--', ...part]);
  }
  await Promise.all(added.map((p) => rm(path.join(cwd, p), { force: true })));
}
