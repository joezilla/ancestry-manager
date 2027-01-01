import type { IndexDatabase } from './database.js';
import type { EntityFile, FrontmatterBase, Provenance } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { clearCollectionRows, upsertCollectionRows, upsertSourceCollectionRows } from './collections.js';
import { redactText } from '../redact/index.js';
import { upsertAttachmentTextSource } from './attachment-text.js';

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
    // Story 22.1: to-dos stay out of full-text search (search results are
    // records with a page); they have their own table instead.
    if (type === 'todo') upsertTodoRow(idx, fm);
    else upsertFts(idx, fm.id, type, fm, ftsBody(type, fm, file.body));
    // Story 24.1 — album tree/items and photo people/events tables.
    if (type === 'album') upsertAlbumRows(idx, fm);
    if (type === 'photo') upsertPhotoRows(idx, fm);
    // Collections: collection membership; a source's people by role and its document date.
    if (type === 'collection') upsertCollectionRows(idx, fm);
    if (type === 'source') upsertSourceCollectionRows(idx, fm);
    // Story 14.6 — reconcile entity_attachment_refs from frontmatter.attachments[].
    replaceAttachmentRefs(idx, fm.id, fm);
    // Story 35.8 — which attachments should have PDF text (the rebuild restores it).
    if (type === 'attachment') upsertAttachmentTextSource(idx, fm.id, fm as unknown as Record<string, unknown>);
  });
}

/** Story 22.1 — the derived `todos` row for a to-do. */
function upsertTodoRow(idx: IndexDatabase, fm: FrontmatterBase): void {
  const f = fm as unknown as Record<string, unknown>;
  const str = (k: string, d = '') => (typeof f[k] === 'string' ? (f[k] as string) : d);
  const by = f['created_by'] as Provenance | undefined;
  idx.db
    .prepare(
      `INSERT INTO todos (id, subject_id, status, kind, priority, title, created, updated, created_by, check_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET subject_id = excluded.subject_id, status = excluded.status,
         kind = excluded.kind, priority = excluded.priority, title = excluded.title,
         created = excluded.created, updated = excluded.updated, created_by = excluded.created_by,
         check_id = excluded.check_id`,
    )
    .run(
      fm.id,
      str('subject'),
      str('status', 'open'),
      str('kind', 'other'),
      str('priority', 'normal'),
      str('title'),
      str('created') || null,
      str('updated') || null,
      by ? (by.kind === 'agent' ? serializeAgent(by) : 'human') : null,
      str('check') || null,
    );
}

/**
 * Story 14.6 — Reconcile `entity_attachment_refs` from
 * `frontmatter.attachments[]`. DELETE existing rows for this entity then
 * INSERT one row per ref. Mirrors the FTS5 delete-then-insert pattern in
 * upsertFts (SQLite virtual tables and our compound-PK table both benefit
 * from this idempotent reset on every upsert).
 *
 * Tolerates missing / non-array `attachments`. Validates each entry's
 * `attachment_id` against the AT-<ULID> shape; skips malformed entries
 * silently (schema validation at the write boundary catches them; this is
 * defense-in-depth).
 */
const ATTACHMENT_ID_RE = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
function replaceAttachmentRefs(
  idx: IndexDatabase,
  entityId: string,
  fm: FrontmatterBase,
): void {
  idx.db.prepare('DELETE FROM entity_attachment_refs WHERE entity_id = ?').run(entityId);
  const attachments = (fm as unknown as { attachments?: unknown }).attachments;
  if (!Array.isArray(attachments) || attachments.length === 0) return;
  const insert = idx.db.prepare(
    'INSERT OR IGNORE INTO entity_attachment_refs (entity_id, attachment_id, role) VALUES (?, ?, ?)',
  );
  for (const ref of attachments) {
    if (ref === null || typeof ref !== 'object') continue;
    const r = ref as { attachment_id?: unknown; role?: unknown };
    if (typeof r.attachment_id !== 'string' || !ATTACHMENT_ID_RE.test(r.attachment_id)) {
      // Story 14.6 review patch P7 — surface visibility for malformed
      // refs. The JSON schema (attachment-ref.schema.json) rejects bad
      // shapes at write time; reaching this branch means a hand-edited
      // YAML or a schema regression. We'd lose search-by-attachment for
      // this entity silently otherwise. Using console.warn because the
      // core index-db package has no Pino logger dependency by design
      // (its callers do — withTransaction, rebuildIndex — and they
      // forward index errors via their own paths).
      const badRef = typeof (r as { attachment_id?: unknown }).attachment_id === 'string'
        ? ((r as { attachment_id?: string }).attachment_id ?? '<missing>')
        : '<missing-or-non-string>';
       
      // Review 35.6 — the id redacted (prefix + hash) and the bad value not echoed (hand-edited free text).
      console.warn(
        `upsertEntity: skipping malformed attachment ref on ${redactText(entityId)} (attachment_id ${badRef === '<missing-or-non-string>' ? 'missing or not text' : `of ${badRef.length} characters`} does not match AT-<ULID> shape)`,
      );
      continue;
    }
    const role = typeof r.role === 'string' && r.role.length > 0 ? r.role : null;
    insert.run(entityId, r.attachment_id, role);
  }
}

function upsertEntityRow(
  idx: IndexDatabase,
  type: EntityType,
  filePath: string,
  fm: FrontmatterBase,
): void {
  const displayName = pickDisplayName(fm, type);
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

// Story 6.4 review P1: an entity ID prefix anchored at the start of the
// id string. Used to filter raw subject_refs / target_source_id ids for
// shape-validity before indexing them as explicit backlinks.
const ENTITY_ID_RE = /^[A-Z]+-[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Story 6.4 review P1: gather explicit backlink targets from a Source's
 * `frontmatter.evidence[]` array. Each evidence entry's `subject_refs`
 * is a list of Person/Source/Artifact/etc. ids that the claim is about —
 * these ARE explicit backlinks from the Source to each subject, even
 * though they don't appear as `[[type:ID]]` syntax in the markdown body.
 *
 * Without this, the user-visible "promote tag-match → approve Evidence"
 * flow never produced an explicit backlink row, and the originating
 * tag_match row stayed visible forever (compounded by the user being able
 * to re-promote indefinitely).
 */
function collectEvidenceSubjectRefs(fm: FrontmatterBase, out: Set<string>): void {
  // Cast through unknown — `evidence` is a Source-only field, not on
  // FrontmatterBase. Defensive checks: ignore non-arrays, ignore non-object
  // entries, ignore malformed subject_refs entries.
  const fmAny = fm as unknown as { evidence?: unknown };
  if (!Array.isArray(fmAny.evidence)) return;
  for (const ev of fmAny.evidence) {
    if (ev === null || typeof ev !== 'object') continue;
    const refs = (ev as { subject_refs?: unknown }).subject_refs;
    if (!Array.isArray(refs)) continue;
    for (const r of refs) {
      if (typeof r === 'string' && ENTITY_ID_RE.test(r)) {
        out.add(r);
      }
    }
  }
}

/**
 * Recompute backlinks for an entity:
 *   - 'explicit' links from `[[type:ID]]` syntax in the body
 *   - 'explicit' links from Source `frontmatter.evidence[].subject_refs`
 *     (Story 6.4 review P1) — Evidence ties a Source to a Person/etc.
 *     even when the markdown body has no `[[person:P-...]]` ref. Without
 *     this, approving a promoted Evidence wouldn't suppress the
 *     originating tag_match row, breaking 6.4's promote → row-vanishes
 *     contract.
 *   - 'tag_match' links are NOT stored — Story 6.4 computes them at query
 *     time via UNION/JOIN in `getBacklinks` / `getBacklinksWithDisplayNames`.
 *     Storing them would create a write-amplification problem (every tag
 *     change rewrites N rows for every other tagged entity) and a stale-
 *     state class of bugs. Reads are cheap enough at personal-corpus scale
 *     that query-time computation wins.
 */
function replaceBacklinks(
  idx: IndexDatabase,
  sourceId: string,
  body: string,
  fm: FrontmatterBase,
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

  // Story 6.4 review P1: also harvest evidence.subject_refs for Sources.
  collectEvidenceSubjectRefs(fm, targets);
  // Story 24.1: a photo links to the people in it, its place and events.
  collectPhotoRefs(fm, targets);
  targets.delete(sourceId); // Defensive self-skip after the merge.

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
  const displayName = pickDisplayName(fm, type) ?? '';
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
    // Story 14.6 — clear attachment refs alongside other per-entity rows.
    idx.db.prepare('DELETE FROM entity_attachment_refs WHERE entity_id = ?').run(entityId);
    idx.db.prepare('DELETE FROM todos WHERE id = ?').run(entityId);
    clearPhotoAlbumRows(idx, entityId);
    clearCollectionRows(idx, entityId);
    // Story 35.8 — a deleted attachment's PDF text leaves search with it.
    idx.db.prepare('DELETE FROM attachment_text_sources WHERE attachment_id = ?').run(entityId);
    idx.db.prepare('DELETE FROM attachment_text WHERE attachment_id = ?').run(entityId);
    idx.db.prepare('DELETE FROM entities WHERE id = ?').run(entityId);
  });
}

/** The display name the index records for a file (Story 29.3: exported so a diff names records the same way). */
export function pickDisplayName(fm: FrontmatterBase, type: EntityType): string | null {
  if (typeof fm.display_name === 'string') return fm.display_name;
  if (typeof fm.title === 'string' && fm.title.trim()) return fm.title;
  // Story 24.1 — an untitled photo is named by its date.
  if (type === 'photo') {
    const date = (fm as Record<string, unknown>)['date'];
    return typeof date === 'string' && date.trim() ? `Photo, ${date.trim()}` : 'Untitled photo';
  }
  // Story 32.7 — an attachment is named by its original file name (else the
  // file name of its git path), never left nameless.
  if (type === 'attachment') {
    const f = fm as Record<string, unknown>;
    const orig = f['original_filename'];
    if (typeof orig === 'string' && orig.trim()) return orig.trim();
    const local = f['local_path'];
    if (typeof local === 'string' && local.trim()) return local.trim().split('/').pop() ?? null;
    return null;
  }
  // Story 8.2 — Smart Groups carry `name` instead of `title`/`display_name`.
  // The fallthrough is gated on `type === 'smart_group'` (P8 review patch) so
  // a stray `name` field on a non-SG entity does NOT silently change its
  // indexed display name.
  // Story 18.1 — Saved Views carry `name` the same way.
  if (
    (type === 'smart_group' || type === 'saved_view') &&
    typeof (fm as Record<string, unknown>)['name'] === 'string'
  ) {
    return (fm as Record<string, unknown>)['name'] as string;
  }
  return null;
}

function serializeAgent(p: Provenance): string | null {
  if (p.kind !== 'agent') return null;
  return `${p.model}@${p.version}/${p.prompt_template_id}`;
}

/* ------------------------------------------------------------------
   Story 24.1 — photo albums
   ------------------------------------------------------------------ */
type Rec = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** Full-text body: photos also search their back text, place and people labels. */
function ftsBody(type: EntityType, fm: FrontmatterBase, body: string): string {
  if (type !== 'photo') return body;
  const f = fm as unknown as Rec;
  const back = (f['back_text'] ?? {}) as Rec;
  const people = Array.isArray(f['people']) ? (f['people'] as Rec[]) : [];
  return [body, str(back['text']), str(back['translation']), str(f['place_text']), str(f['date']), ...people.map((p) => str(p['label']))]
    .filter(Boolean)
    .join('\n');
}

function clearPhotoAlbumRows(idx: IndexDatabase, id: string): void {
  if (id.startsWith('AL-')) {
    idx.db.prepare('DELETE FROM album_items WHERE album_id = ?').run(id);
    idx.db.prepare('DELETE FROM album_tree WHERE album_id = ?').run(id);
  } else if (id.startsWith('PH-')) {
    idx.db.prepare('DELETE FROM photos WHERE photo_id = ?').run(id);
    idx.db.prepare('DELETE FROM photo_people WHERE photo_id = ?').run(id);
    idx.db.prepare('DELETE FROM photo_events WHERE photo_id = ?').run(id);
  }
}

function upsertAlbumRows(idx: IndexDatabase, fm: FrontmatterBase): void {
  const f = fm as unknown as Rec;
  clearPhotoAlbumRows(idx, fm.id);
  idx.db
    .prepare('INSERT INTO album_tree (album_id, parent_id, title, cover_photo_id, kind) VALUES (?, ?, ?, ?, ?)')
    .run(fm.id, str(f['parent_id']), str(f['title']) ?? fm.id, str(f['cover_photo_id']), str(f['kind']));
  const items = Array.isArray(f['items']) ? (f['items'] as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  const ins = idx.db.prepare('INSERT OR IGNORE INTO album_items (album_id, photo_id, position) VALUES (?, ?, ?)');
  items.forEach((pid, i) => ins.run(fm.id, pid, i));
}

function upsertPhotoRows(idx: IndexDatabase, fm: FrontmatterBase): void {
  const f = fm as unknown as Rec;
  clearPhotoAlbumRows(idx, fm.id);
  const people = Array.isArray(f['people']) ? (f['people'] as Rec[]) : [];
  const back = (f['back_text'] ?? null) as Rec | null;
  idx.db
    .prepare(
      `INSERT INTO photos (photo_id, title, date_text, front_attachment_id, back_attachment_id, has_back_text, place_ref, people_count, updated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      fm.id,
      str(f['title']),
      str(f['date']),
      str(((f['front'] ?? {}) as Rec)['attachment_id']) ?? '',
      str(((f['back'] ?? {}) as Rec)['attachment_id']),
      back && str(back['text']) ? 1 : 0,
      str(f['place_ref']),
      people.length,
      str(f['updated']),
    );
  const insP = idx.db.prepare('INSERT OR IGNORE INTO photo_people (photo_id, face_id, person_id, has_region) VALUES (?, ?, ?, ?)');
  for (const p of people) {
    const faceId = str(p['id']);
    if (faceId) insP.run(fm.id, faceId, str(p['person_id']), p['region'] ? 1 : 0);
  }
  const insE = idx.db.prepare('INSERT OR IGNORE INTO photo_events (photo_id, ref) VALUES (?, ?)');
  for (const e of Array.isArray(f['events']) ? (f['events'] as unknown[]) : []) if (typeof e === 'string') insE.run(fm.id, e);
}

function collectPhotoRefs(fm: FrontmatterBase, targets: Set<string>): void {
  if (fm.type !== 'photo') return;
  const f = fm as unknown as Rec;
  for (const p of Array.isArray(f['people']) ? (f['people'] as Rec[]) : []) {
    const pid = str(p['person_id']);
    if (pid) targets.add(pid);
  }
  for (const e of Array.isArray(f['events']) ? (f['events'] as unknown[]) : []) {
    if (typeof e === 'string') targets.add(e.split('#')[0]!);
  }
  const place = str(f['place_ref']);
  if (place) targets.add(place);
}
