import { git } from './exec.js';
import { layoutAtRev } from '../canonical-store/layout.js';
import { isEntityRelPath } from '../canonical-store/paths.js';

/**
 * Result of a `git log` query — one entry per matching commit.
 */
export interface GitLogEntry {
  sha: string;
  date: string;
  subject: string;
  body: string;
  parsedMeta: {
    requestId?: string;
    batchId?: string;
    provenance?: string;
    reasoning?: string;
  };
}

/**
 * Run `git log` with structured output and parse our canonical commit-message
 * fields (request_id, batch_id, provenance, reasoning) out of the body.
 *
 * Limit defaults to 50; pass a higher number for full audit-trail scans.
 * Path filter (optional) restricts log to commits touching that path.
 */
export async function gitLog(
  cwd: string,
  opts: { limit?: number; path?: string } = {},
): Promise<GitLogEntry[]> {
  // Use a separator that cannot appear in commit messages to safely split entries.
  const RECORD_SEP = '\x1ERECORD\x1E';
  const FIELD_SEP = '\x1FFIELD\x1F';

  const format = ['%H', '%cI', '%s', '%b'].join(FIELD_SEP) + RECORD_SEP;
  const args = ['log', `--max-count=${opts.limit ?? 50}`, `--format=${format}`];
  if (opts.path) {
    args.push('--', opts.path);
  }

  const raw = await git(cwd, args);
  if (raw.length === 0) return [];

  return raw
    .split(RECORD_SEP)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const [sha, date, subject, body] = entry.split(FIELD_SEP);
      return {
        sha: sha ?? '',
        date: date ?? '',
        subject: subject ?? '',
        body: body ?? '',
        parsedMeta: parseCommitMeta(body ?? ''),
      };
    });
}

/**
 * Parse our canonical structured fields out of a commit body.
 *
 * Supports the format emitted by formatCommitMessage():
 *   request_id: <ULID>
 *   batch_id: <ULID>
 *   provenance: <string>
 *   reasoning: |
 *     <multi-line>
 */
function parseCommitMeta(body: string): GitLogEntry['parsedMeta'] {
  const result: GitLogEntry['parsedMeta'] = {};
  const lines = body.split('\n');
  let reasoningMode = false;
  const reasoningLines: string[] = [];

  for (const line of lines) {
    if (reasoningMode) {
      if (line.startsWith('  ')) {
        reasoningLines.push(line.slice(2));
        continue;
      }
      reasoningMode = false;
      // fall through to also try matching this line as a non-reasoning field
    }
    const m = line.match(/^(request_id|batch_id|provenance|reasoning):\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    const value = m[2] ?? '';
    if (key === 'request_id') result.requestId = value;
    else if (key === 'batch_id') result.batchId = value;
    else if (key === 'provenance') result.provenance = value;
    else if (key === 'reasoning' && value === '|') {
      reasoningMode = true;
      reasoningLines.length = 0;
    } else if (key === 'reasoning') {
      result.reasoning = value;
    }
  }

  if (reasoningLines.length > 0) {
    result.reasoning = reasoningLines.join('\n');
  }
  return result;
}

/**
 * Story 26.6 — a revert that would bring back flat entity files into a
 * bucketed repo (the commit predates the reshard), or of a merge commit.
 */
export class RevertRefusedError extends Error {
  constructor(
    message: string,
    readonly reason: 'across_reshard' | 'merge_commit',
    readonly sha: string,
  ) {
    super(message);
    this.name = 'RevertRefusedError';
  }
}

/**
 * Revert a single commit by SHA. Creates a new commit recording the revert.
 * Used for audit-trail-protected merge reversibility (FR55).
 *
 * Story 26.6: refused (`RevertRefusedError`) for a merge commit, and when the
 * repo is bucketed at HEAD but the commit touches flat entity paths — it
 * predates the reshard, and reverting it would recreate flat files beside the
 * bucketed ones.
 */
export async function gitRevert(
  cwd: string,
  sha: string,
  identity?: { name: string; email: string },
): Promise<string> {
  const parents = (await git(cwd, ['rev-list', '--parents', '-n', '1', sha])).trim().split(/\s+/);
  const full = parents[0] ?? sha;
  if (parents.length > 2) {
    throw new RevertRefusedError(`commit ${full.slice(0, 12)} is a merge; reverting a merge is not supported`, 'merge_commit', full);
  }
  if ((await layoutAtRev(cwd, 'HEAD')) !== 'flat') {
    const touched = (await git(cwd, ['diff-tree', '--no-commit-id', '--root', '-r', '--name-only', '--no-renames', '-z', full])).split('\0').filter(Boolean);
    const flat = touched.filter((p) => isEntityRelPath(p)?.layout === 'flat');
    if (flat.length > 0) {
      throw new RevertRefusedError(
        `commit ${full.slice(0, 12)} predates the move to bucket folders (it changes ${flat.length} entity file(s) at the old flat paths, e.g. ${flat[0]}); reverting it would recreate flat files beside the bucketed ones, so it is refused — make the change again by hand instead`,
        'across_reshard',
        full,
      );
    }
  }
  const args = ['revert', '--no-edit', full];
  if (identity) {
    args.unshift('-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`);
  }
  await git(cwd, args);
  return git(cwd, ['rev-parse', 'HEAD']);
}
