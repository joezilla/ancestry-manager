-- ancestry_manager derived index schema (SQLite + FTS5).
--
-- This index is REBUILDABLE from the canonical markdown files (NFR8, NFR10).
-- It lives at `.ancestry-manager-state/index.db` in the data repo and is
-- gitignored. Loss of the index file is recoverable; never treat it as
-- canonical.
--
-- Tables follow a "metadata + content" split:
--   - entities: one row per entity file
--   - entity_tags: many-to-many tag mapping
--   - entity_backlinks: precomputed graph of cross-references
--   - entity_fts: full-text search index (FTS5 virtual table)
--   - processed_requests: idempotency table for withTransaction (Story 1.6)
--   - staged_writes: AI-peer staging mirror (Story 1.8)
--   - batches: AI-peer batch tracking (Story 7.1)
--
-- Stories 1.5 (this) populates entities/entity_tags/entity_backlinks/entity_fts.
-- Later stories add and use the remaining tables.

-- === Story 1.5 tables ===

CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,                    -- ULID with type prefix (P-..., S-..., etc.)
  type TEXT NOT NULL,                     -- 'person' | 'source' | 'artifact' | 'place' | 'event'
  schema_version INTEGER NOT NULL,
  display_name TEXT,                      -- Best-effort label for UI rendering
  visibility TEXT NOT NULL,               -- 'private' | 'family_only' | 'public'
  created TEXT NOT NULL,                  -- ISO 8601
  updated TEXT NOT NULL,                  -- ISO 8601
  created_by_kind TEXT NOT NULL,          -- 'human' | 'agent'
  created_by_agent TEXT,                  -- 'model@version/prompt_template_id' or NULL
  updated_by_kind TEXT NOT NULL,
  updated_by_agent TEXT,
  ancestry_record_id TEXT,                -- Original Ancestry @I...@ for re-reconciliation (FR31)
  file_path TEXT NOT NULL,                -- Relative to data repo root
  -- Story 3.1: per-type denormalized column. Only populated when type='source'
  -- (Source.frontmatter.source_type). Nullable because non-Source entities and
  -- legacy Sources without the field both legitimately have no value here.
  source_type TEXT
);
CREATE INDEX IF NOT EXISTS idx_entities_type ON entities (type);
CREATE INDEX IF NOT EXISTS idx_entities_updated ON entities (updated DESC);
CREATE INDEX IF NOT EXISTS idx_entities_ancestry ON entities (ancestry_record_id)
  WHERE ancestry_record_id IS NOT NULL;
-- Story 2.3: supports the People List page's default sort by display_name.
-- COLLATE NOCASE matches the ORDER BY clause in `queryEntities`'s
-- display_name_asc / display_name_desc variants so the index is actually hit.
CREATE INDEX IF NOT EXISTS idx_entities_display_name_nocase
  ON entities (display_name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS entity_tags (
  entity_id TEXT NOT NULL REFERENCES entities (id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (entity_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_entity_tags_tag ON entity_tags (tag);

CREATE TABLE IF NOT EXISTS entity_backlinks (
  source_id TEXT NOT NULL,                -- The entity whose page contains the reference
  target_id TEXT NOT NULL,                -- The entity being referenced
  link_kind TEXT NOT NULL,                -- 'explicit' (e.g., [[person:P-...]]) | 'tag_match'
  PRIMARY KEY (source_id, target_id, link_kind)
);
CREATE INDEX IF NOT EXISTS idx_entity_backlinks_target ON entity_backlinks (target_id);

-- FTS5 virtual table for full-text search across entity bodies + display names.
-- 'porter' tokenizer provides English stemming; works adequately for German
-- with diacritic stripping (Unicode-aware via ICU is post-MVP).
CREATE VIRTUAL TABLE IF NOT EXISTS entity_fts USING fts5 (
  id UNINDEXED,                            -- Stored but not indexed
  type UNINDEXED,
  display_name,
  body,
  tokenize = "porter unicode61"
);

-- Story 14.3: FTS5 virtual table for text extracted from Attachment bytes
-- (initially PDFs via `unpdf`; Story 14.6 extends to plain-text transcripts).
-- One row per page so search results can deep-link to the matching page in
-- `<AttachmentPDFViewer>` (Story 14.1). `attachment_id` joins back to the
-- Attachment entity's `id` field; `sha256_of_content` joins to the entity's
-- `extracted_text_sha256` frontmatter field.
--
-- Same tokenizer as `entity_fts` so queries spanning both tables get
-- consistent diacritic stripping + English stemming.
CREATE VIRTUAL TABLE IF NOT EXISTS attachment_text USING fts5 (
  attachment_id UNINDEXED,                 -- AT-<ULID>
  page_number UNINDEXED,                   -- 1-based
  content,                                 -- The indexed text (one page's worth)
  sha256_of_content UNINDEXED,             -- Hex-lowercase SHA-256 of joined text
  tokenize = "porter unicode61"
);

-- Story 35.8: the attachments whose record carries `extracted_text_sha256`
-- (their text should be in `attachment_text`). Filled by `upsertEntity`,
-- cleared by `rebuildIndex`, which then restores `attachment_text` from the
-- text cache in the state folder (`index-db/attachment-text.ts`); the server
-- reads only the PDFs still missing. `restore_failed` holds the error code of
-- a text the server could not read again (not retried at every start);
-- `restore_attempts` counts failures that may be passing (a timeout, an
-- unknown error), recorded in `restore_failed` after a few starts.
-- `attachment_text` itself is never cleared by a rebuild: rows of attachments
-- still indexed are kept, rows of attachments that are gone are dropped.
CREATE TABLE IF NOT EXISTS attachment_text_sources (
  attachment_id TEXT PRIMARY KEY,
  extracted_text_sha256 TEXT NOT NULL,
  restore_failed TEXT,
  restore_attempts INTEGER NOT NULL DEFAULT 0
);

-- Story 14.6: parent-entity → Attachment binding table. Populated by
-- `upsertEntity` from `frontmatter.attachments[]` (Source/Artifact/Person/
-- Event). Queried by `findAttachmentParents(attachment_id)` so search-result
-- enrichment can attribute each AttachmentHit to its parent entity for the
-- "in Source S-XXXX" deep-link rendering.
--
-- DELETE-then-INSERT pattern at upsert time (mirrors entity_fts in upsert.ts).
-- Compound primary key prevents accidental double-rows for the same pair.
CREATE TABLE IF NOT EXISTS entity_attachment_refs (
  entity_id TEXT NOT NULL,                 -- P-/S-/AR-/PL-/E-<ULID>
  attachment_id TEXT NOT NULL,             -- AT-<ULID>
  role TEXT,                               -- 'primary_scan' | 'supporting_scan' | etc.
  PRIMARY KEY (entity_id, attachment_id)
);
CREATE INDEX IF NOT EXISTS idx_entity_attachment_refs_att
  ON entity_attachment_refs (attachment_id);

-- === Story 1.6 reservation ===

CREATE TABLE IF NOT EXISTS processed_requests (
  request_id TEXT PRIMARY KEY,
  processed_at TEXT NOT NULL,             -- ISO 8601
  result_json TEXT NOT NULL,              -- Original response, returned on duplicate
  branch TEXT NOT NULL DEFAULT 'main'     -- Story 29.5: the branch the request ran on (one ledger in main's index)
);
CREATE INDEX IF NOT EXISTS idx_processed_requests_age ON processed_requests (processed_at);

-- === Story 1.8 reservation (staging) ===

CREATE TABLE IF NOT EXISTS staged_writes (
  request_id TEXT PRIMARY KEY,
  batch_id TEXT,
  status TEXT NOT NULL,                   -- 'proposed' | 'approved' | 'rejected'
  proposed_by_agent TEXT NOT NULL,
  proposed_at TEXT NOT NULL,
  target_entity TEXT,
  operation TEXT NOT NULL,
  file_path TEXT NOT NULL,                -- Path to the staging file in the data repo
  -- Story 7.3: denormalized surety column for review-queue filter. Populated
  -- from `payload.surety` at stage time when the op carries one (create_evidence,
  -- update_conclusion). NULL for ops that don't have a surety field. Avoids
  -- O(N) staging-file reads when the review queue filters by surety.
  surety TEXT
);
CREATE INDEX IF NOT EXISTS idx_staged_writes_status ON staged_writes (status);
CREATE INDEX IF NOT EXISTS idx_staged_writes_batch ON staged_writes (batch_id)
  WHERE batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_staged_writes_target ON staged_writes (target_entity)
  WHERE target_entity IS NOT NULL;
-- Story 7.3: partial index for the surety filter on the review queue.
-- Created by applyAdditiveMigrations (database.ts) AFTER the column is
-- guaranteed to exist; schema.sql can't reference the column before the
-- migration has had a chance to add it on pre-7.3 DBs.

-- === Story 7.1 reservation (batches) ===

CREATE TABLE IF NOT EXISTS batches (
  batch_id TEXT PRIMARY KEY,
  description TEXT,
  started_by_agent TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,                       -- NULL until end_batch
  total_writes INTEGER NOT NULL DEFAULT 0
);

-- === Story 22.1 — research to-dos (derived from todos/TD-*.md) ===

CREATE TABLE IF NOT EXISTS todos (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  status TEXT NOT NULL,
  kind TEXT NOT NULL,
  priority TEXT NOT NULL,
  title TEXT NOT NULL,
  created TEXT,
  updated TEXT,
  created_by TEXT,
  check_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_todos_subject ON todos (subject_id, status);
CREATE INDEX IF NOT EXISTS idx_todos_status ON todos (status, priority);

-- === Story 24.1 — photo albums (derived from albums/AL-*.md, photos/PH-*.md) ===

CREATE TABLE IF NOT EXISTS album_items (
  album_id TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (album_id, photo_id)
);
CREATE INDEX IF NOT EXISTS idx_album_items_photo ON album_items (photo_id);

CREATE TABLE IF NOT EXISTS album_tree (
  album_id TEXT PRIMARY KEY,
  parent_id TEXT,
  title TEXT NOT NULL,
  cover_photo_id TEXT,
  kind TEXT
);
CREATE INDEX IF NOT EXISTS idx_album_tree_parent ON album_tree (parent_id);

CREATE TABLE IF NOT EXISTS photos (
  photo_id TEXT PRIMARY KEY,
  title TEXT,
  date_text TEXT,
  front_attachment_id TEXT NOT NULL,
  back_attachment_id TEXT,
  has_back_text INTEGER NOT NULL DEFAULT 0,
  place_ref TEXT,
  people_count INTEGER NOT NULL DEFAULT 0,
  updated TEXT
);

CREATE TABLE IF NOT EXISTS photo_people (
  photo_id TEXT NOT NULL,
  face_id TEXT NOT NULL,
  person_id TEXT,
  has_region INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (photo_id, face_id)
);
CREATE INDEX IF NOT EXISTS idx_photo_people_person ON photo_people (person_id);

CREATE TABLE IF NOT EXISTS photo_events (
  photo_id TEXT NOT NULL,
  ref TEXT NOT NULL,
  PRIMARY KEY (photo_id, ref)
);
CREATE INDEX IF NOT EXISTS idx_photo_events_ref ON photo_events (ref);

-- === Collections and people on sources (derived from collections/CL-*.md, sources/S-*.md) ===

CREATE TABLE IF NOT EXISTS collection_tree (
  collection_id TEXT PRIMARY KEY,
  parent_id TEXT,
  title TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_collection_tree_parent ON collection_tree (parent_id);

CREATE TABLE IF NOT EXISTS collection_sources (
  collection_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  PRIMARY KEY (collection_id, source_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_sources_source ON collection_sources (source_id);

-- A source's people by role (Source.people[]); separate from evidence.
CREATE TABLE IF NOT EXISTS source_people (
  source_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  role TEXT NOT NULL,                     -- 'writer' | 'recipient' | 'mentioned'
  PRIMARY KEY (source_id, person_id, role)
);
CREATE INDEX IF NOT EXISTS idx_source_people_person ON source_people (person_id, role);

-- A source's document date (document_date, else date_published) as a sortable key.
CREATE TABLE IF NOT EXISTS source_dates (
  source_id TEXT PRIMARY KEY,
  sort_key TEXT NOT NULL,                 -- 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD' (sorts as text)
  year INTEGER NOT NULL,
  display TEXT NOT NULL                   -- e.g. '1923-04-12', 'circa 1920', 'between 1908 and 1910'
);
CREATE INDEX IF NOT EXISTS idx_source_dates_year ON source_dates (year);

-- Small key/value table for one-time index jobs.
CREATE TABLE IF NOT EXISTS index_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
