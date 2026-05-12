import type { IndexDatabase } from './database.js';
import type { EntityFile, FrontmatterBase, Provenance } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';

/**
 * Upsert an entity into the derived index. Called as part of the same
 * transaction that writes the canonical markdown file (see withTransaction in
 * Story 1.6).
 *
 * Updates four index tables atomically:
 *   - entities (the main row)
 *   - entity_tags (full replace for this entity)
 *   - entity_backlinks (full replace; recomputed from body + explicit refs)
 *   - entity_fts (full-text search index)
 *
 * Path argument is the entity file path relative to the data repo root.
 */
export interface UpsertArgs {
  type: EntityType;
  filePath: string;
  file: EntityFile;
}

export function upsertEntity(idx: IndexDatabase, args: UpsertArgs): void {
  const { file, filePath, type } = args;
  const fm = file.frontmatter;
  idx.transaction(() => {
    upsertEntityRow(idx, type, filePath, fm);
    replaceTags(idx, fm.id, fm.tags ?? []);
    replaceBacklinks(idx, fm.id, file.body, fm);
    upsertFts(idx, fm.id, type, fm, file.body);
  });
}

function upsertEntityRow(
  idx: IndexDatabase,
  type: EntityType,
  filePath: string,
  fm: FrontmatterBase,
): void {
  const displayName = pickDisplayName(fm);
  // Story 3.1: surface Source.source_type for list-page rendering. Only Sources
  // legitimately carry this field; for other entity types we store NULL so the
  // column stays a `type='source'` projection. The frontmatter index signature
  // makes the field accessible without a `Record<string, unknown>` cast.
  const sourceType =
    type === 'source' && typeof (fm as Record<string, unknown>)['source_type'] === 'string'
      ? ((fm as Record<string, unknown>)['source_type'] as string)
      : null;
  const stmt = idx.db.prepare(`
    INSERT INTO entities (
      id, type, schema_version, display_name, visibility,
      created, updated,
      created_by_kind, created_by_agent, updated_by_kind, updated_by_agent,
      ancestry_record_id, file_path, source_type
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET
      type = excluded.type,
      schema_version = excluded.schema_version,
      display_name = excluded.display_name,
      visibility = excluded.visibility,
      updated = excluded.updated,
      updated_by_kind = excluded.updated_by_kind,
      updated_by_agent = excluded.updated_by_agent,
      ancestry_record_id = excluded.ancestry_record_id,
      file_path = excluded.file_path,
      source_type = excluded.source_type
  `);
  stmt.run(
    fm.id,
    type,
    fm.schema_version,
    displayName,
    fm.visibility,
    fm.created,
    fm.updated,
    fm.created_by.kind,
    serializeAgent(fm.created_by),
    fm.updated_by.kind,
    serializeAgent(fm.updated_by),
    typeof fm.ancestry_record_id === 'string' ? fm.ancestry_record_id : null,
    filePath,
    sourceType,
  );
}

function replaceTags(idx: IndexDatabase, entityId: string, tags: string[]): void {
  idx.db.prepare('DELETE FROM entity_tags WHERE entity_id = ?').run(entityId);
  if (tags.length === 0) return;
  const insert = idx.db.prepare(
    'INSERT OR IGNORE INTO entity_tags (entity_id, tag) VALUES (?, ?)',
  );
  for (const tag of tags) {
    insert.run(entityId, tag);
  }
}

/**
 * Recompute backlinks for an entity:
 *   - 'explicit' links from `[[type:ID]]` syntax in the body
 *   - 'tag_match' links from shared tags will be added by a later
 *     index-time pass (Story 6.4 / 8.4); this upsert handles only explicit
 *     refs for now.
 */
function replaceBacklinks(
  idx: IndexDatabase,
  sourceId: string,
  body: string,
  _fm: FrontmatterBase,
): void {
  idx.db
    .prepare('DELETE FROM entity_backlinks WHERE source_id = ? AND link_kind = ?')
    .run(sourceId, 'explicit');

  // Match [[type:ID]] and [[type:ID|alias]] forms in the markdown body.
  // Also match composite refs like [[evidence:S-...#EV-...]] — backlink points
  // to the parent ID (S-...).
  const pattern = /\[\[(person|source|place|artifact|event|evidence|conclusion|region):([A-Z]+-[0-9A-HJKMNP-TV-Z]{26})(?:#[A-Z]+-[0-9A-HJKMNP-TV-Z]{26})?(?:\|[^\]]*)?\]\]/g;

  const targets = new Set<string>();
  for (const match of body.matchAll(pattern)) {
    const targetId = match[2];
    if (!targetId || targetId === sourceId) continue; // Skip self-refs
    targets.add(targetId);
  }

  if (targets.size === 0) return;
  const insert = idx.db.prepare(
    'INSERT OR IGNORE INTO entity_backlinks (source_id, target_id, link_kind) VALUES (?, ?, ?)',
  );
  for (const target of targets) {
    insert.run(sourceId, target, 'explicit');
  }
}

function upsertFts(
  idx: IndexDatabase,
  entityId: string,
  type: EntityType,
  fm: FrontmatterBase,
  body: string,
): void {
  // Delete-then-insert because FTS5 virtual tables don't support ON CONFLICT.
  idx.db.prepare('DELETE FROM entity_fts WHERE id = ?').run(entityId);
  const displayName = pickDisplayName(fm) ?? '';
  idx.db
    .prepare('INSERT INTO entity_fts (id, type, display_name, body) VALUES (?, ?, ?, ?)')
    .run(entityId, type, displayName, body);
}

/**
 * Remove an entity from the index entirely. Used by index rebuild when a
 * canonical file is deleted (e.g., by a merge operation in Story 10.4).
 */
export function deleteEntity(idx: IndexDatabase, entityId: string): void {
  idx.transaction(() => {
    idx.db.prepare('DELETE FROM entity_fts WHERE id = ?').run(entityId);
    idx.db.prepare('DELETE FROM entity_backlinks WHERE source_id = ?').run(entityId);
    idx.db.prepare('DELETE FROM entities WHERE id = ?').run(entityId);
  });
}

function pickDisplayName(fm: FrontmatterBase): string | null {
  if (typeof fm.display_name === 'string') return fm.display_name;
  if (typeof fm.title === 'string') return fm.title;
  return null;
}

function serializeAgent(p: Provenance): string | null {
  if (p.kind !== 'agent') return null;
  return `${p.model}@${p.version}/${p.prompt_template_id}`;
}
