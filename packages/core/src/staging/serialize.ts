import matter from 'gray-matter';
import type { StagedWriteFrontmatter } from './types.js';

/**
 * Serialize a staging frontmatter + body into a markdown string with YAML
 * frontmatter. Uses gray-matter for YAML emission (same engine the canonical
 * store uses for entity files).
 *
 * The structured operation payload lives INSIDE the frontmatter (under
 * `payload`), not in the body. The body is reserved for optional human-readable
 * explanation markdown — there is no fenced-code parsing on the read side.
 *
 * Output shape:
 *   ---
 *   <yaml frontmatter including `payload:`>
 *   ---
 *   <optional explanation markdown>
 *
 * Always ends with exactly one trailing newline.
 */
export function serializeStagingFile(
  frontmatter: StagedWriteFrontmatter,
  body: string,
): string {
  const out = matter.stringify(body, frontmatter as unknown as Record<string, unknown>);
  return out.endsWith('\n') ? out : out + '\n';
}

/**
 * Parse a staging markdown file into {frontmatter, body}. Throws on missing
 * frontmatter delimiter or empty frontmatter — staging files must always have
 * a frontmatter block.
 *
 * Does NOT validate the frontmatter shape; the caller decides which fields
 * are required for its operation (`stage()` populates all fields; `rebuild()`
 * runs its own shape validator before pushing rows into SQLite; `approve()` /
 * `reject()` rely on the field-presence check the terminal-state guard does).
 */
export function parseStagingFile(raw: string): {
  frontmatter: StagedWriteFrontmatter;
  body: string;
} {
  if (!raw.startsWith('---')) {
    throw new Error(
      'Staging file is missing YAML frontmatter delimiter "---" at the start of the file.',
    );
  }
  // Options turn off gray-matter's unbounded process-wide cache (see parseFrontmatter).
  const parsed = matter(raw, {});
  if (Object.keys(parsed.data).length === 0) {
    throw new Error(
      'Staging file has an empty YAML frontmatter block; request_id/batch_id/status are required.',
    );
  }
  return {
    frontmatter: parsed.data as StagedWriteFrontmatter,
    body: parsed.content,
  };
}

/**
 * Compose the body for a staged write. The structured operation payload is
 * NOT included here — it lives in frontmatter (see `serializeStagingFile`).
 * The body is purely optional human-readable explanation markdown.
 *
 * Returns an empty string when no explanation is supplied; gray-matter
 * handles the empty-body case cleanly.
 */
export function buildStagingBody(explanation?: string): string {
  if (!explanation || explanation.trim().length === 0) return '';
  return explanation.trimEnd() + '\n';
}

/**
 * Validate that a parsed StagedWriteFrontmatter has all required fields with
 * acceptable values. Used by `rebuild()` to defensively skip files that
 * pass the structural parse but would crash the SQLite upsert (NOT NULL
 * constraints, enum mismatch on `status`, etc.).
 *
 * Returns either `null` (valid) or a short reason string.
 */
export function validateStagedWriteFrontmatter(fm: unknown): string | null {
  if (!fm || typeof fm !== 'object') return 'frontmatter is not an object';
  const f = fm as Record<string, unknown>;
  if (typeof f.request_id !== 'string' || f.request_id.length === 0) {
    return 'request_id is missing or not a string';
  }
  if (typeof f.batch_id !== 'string' || f.batch_id.length === 0) {
    return 'batch_id is missing or not a string';
  }
  if (
    f.status !== 'proposed' &&
    f.status !== 'approved' &&
    f.status !== 'rejected'
  ) {
    return `status is missing or not one of proposed/approved/rejected (got ${String(f.status)})`;
  }
  if (typeof f.proposed_at !== 'string' || f.proposed_at.length === 0) {
    return 'proposed_at is missing or not a string';
  }
  if (typeof f.operation !== 'string' || f.operation.length === 0) {
    return 'operation is missing or not a string';
  }
  if (!f.proposed_by || typeof f.proposed_by !== 'object') {
    return 'proposed_by is missing or not an object';
  }
  const pb = f.proposed_by as Record<string, unknown>;
  if (pb.kind !== 'agent' && pb.kind !== 'human') {
    return `proposed_by.kind is invalid (got ${String(pb.kind)})`;
  }
  // target_entity may be null OR a string; either is acceptable.
  if (
    f.target_entity !== null &&
    f.target_entity !== undefined &&
    typeof f.target_entity !== 'string'
  ) {
    return 'target_entity must be a string or null';
  }
  return null;
}
