import matter from 'gray-matter';
import type { EntityFile, FrontmatterBase } from '../types/frontmatter.js';

/**
 * Parse a markdown string with YAML frontmatter into {frontmatter, body}.
 *
 * Uses gray-matter for the structural parse; does NOT validate the frontmatter
 * against the JSON Schema (that's the schema-validation layer's job in Story
 * 1.4). The returned `frontmatter` field is typed as FrontmatterBase but the
 * caller must validate before trusting it.
 *
 * Throws on:
 *   - missing frontmatter delimiter (no '---' at start)
 *   - malformed YAML
 *
 * Permissive on:
 *   - extra frontmatter fields (additionalProperties: true at the base level)
 *   - empty body
 */
export function parseFrontmatter(raw: string): EntityFile {
  // gray-matter is permissive of missing frontmatter. We need stricter
  // semantics: an entity file MUST have YAML frontmatter at the top.
  if (!raw.startsWith('---')) {
    throw new Error(
      'Entity file is missing YAML frontmatter delimiter "---" at the start of the file. ' +
        'Every entity in the canonical store requires frontmatter — see SPEC.md § 4.',
    );
  }

  // Options (even empty ones) turn off gray-matter's process-wide cache, which
  // otherwise keeps every distinct file content ever parsed, with its parsed
  // data, for the life of the process: an unbounded leak in a server that
  // reads and writes thousands of files (the 2026-12-30 OOM crashes).
  const parsed = matter(raw, {});

  if (Object.keys(parsed.data).length === 0) {
    throw new Error(
      'Entity file has an empty YAML frontmatter block. At minimum, id/type/schema_version/created/created_by/updated/updated_by/visibility are required (see SPEC.md § 4).',
    );
  }

  // Uncached, each call parses afresh, so callers get an independently mutable
  // object (in-place mutation by one caller, e.g. a data migration writing
  // `frontmatter['id'] = ...`, never leaks into another parse).
  return {
    frontmatter: parsed.data as FrontmatterBase,
    body: parsed.content,
  };
}

/**
 * Serialize {frontmatter, body} to a markdown string with YAML frontmatter.
 *
 * Output format:
 *   ---
 *   <yaml frontmatter>
 *   ---
 *   <body content>
 *
 * The serializer writes a trailing newline at end of file to keep diffs clean.
 */
export function serializeFrontmatter(file: EntityFile): string {
  // Review 35.2 — `noRefs`: an object shared by two fields (e.g. `created_by` and
  // `updated_by` from one provenance) is written out twice, never as a YAML
  // anchor/alias (`&ref_0` / `*ref_0`), which hand-editing and diffs can't follow.
  // gray-matter passes its options on to js-yaml's dump.
  const yaml = matter.stringify(file.body, file.frontmatter as Record<string, unknown>, { noRefs: true } as matter.GrayMatterOption<string, never>);
  // matter.stringify already includes a trailing newline; ensure exactly one.
  return yaml.endsWith('\n') ? yaml : yaml + '\n';
}
