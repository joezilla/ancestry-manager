/**
 * Migration framework types (Story 13.2).
 *
 * Convention: each migration is a single TypeScript file named
 * `<ISO-date>-<kebab-case-slug>.ts` exporting a default `Migration`.
 * Migrations are forward-only and idempotent — running one twice on
 * already-migrated data is a no-op.
 *
 * Per `project-context.md`:
 *   - Critical Rule 1 (Single-Write-Path Discipline) — migrations write
 *     through `core` only.
 *   - Critical Rule 5 (Atomic Commits) — one migration = one logical
 *     operation = one git commit.
 *   - Critical Rule 7 (No Silent Autocorrect) — every change surfaces in
 *     the migration's fidelity report and the structured commit message.
 *   - Critical Rule 10 (Plain-text + git IS the audit trail) — the
 *     fidelity report is committed alongside the migration.
 */

export interface MigrationOptions {
  /** Absolute path to the data repository root. */
  dataRepoRoot: string;
  /**
   * When true, the migration computes the changes it WOULD make and
   * emits a fidelity report — but does NOT touch the filesystem or
   * commit anything. Useful for previewing impact before running.
   */
  dryRun?: boolean;
  /** Override `new Date().toISOString()` for deterministic tests. */
  now?: () => string;
  /** Override commit-author identity. Defaults to the git config's user. */
  identity?: { name: string; email: string };
}

import type { AttachmentKind } from '../attachments/rules.js';

/** Per-entity-type counts surfaced in the migration's fidelity report. */
export interface MigrationCounts {
  readonly artifacts_renamed: number;
  readonly attachments_created: number;
  readonly attachments_deduped: number;
  readonly sources_migrated: number;
  readonly artifacts_migrated: number;
  readonly persons_migrated: number;
  readonly citations_rewritten: number;
  readonly subdirs_created: number;
  /** Per-AttachmentKind breakdown of newly-created Attachment entities (Story 13.2 AC #9). */
  readonly attachments_created_by_kind: Readonly<Record<AttachmentKind, number>>;
  /** Total entity files (across people/sources/artifacts/places/events) before the run. */
  readonly pre_entity_count: number;
  /** Total entity files (across people/sources/artifacts/places/events) after the run. */
  readonly post_entity_count: number;
}

/** Mutable companion of {@link MigrationCounts} for use inside the migration run. */
export type MutableMigrationCounts = {
  -readonly [K in keyof MigrationCounts]: MigrationCounts[K] extends Readonly<Record<infer KK, number>>
    ? Record<KK, number>
    : MigrationCounts[K];
};

/** A change the migration considered but skipped, with explanation. */
export interface MigrationSkip {
  readonly entity_path: string;
  readonly reason: string;
}

/** Final report from a migration run. */
export interface MigrationReport {
  /** Migration ID (filename without `.ts`). */
  readonly migration: string;
  /** ISO timestamp of the run. */
  readonly ran_at: string;
  /** True if the migration was a no-op (already-migrated state). */
  readonly no_op: boolean;
  /** True if `dryRun` was set on the options. */
  readonly dry_run: boolean;
  /** Per-entity-type counts. */
  readonly counts: MigrationCounts;
  /** Items intentionally skipped (e.g., `external_image_url`-only Sources). */
  readonly skipped: readonly MigrationSkip[];
  /** Per-step failures; non-fatal unless `errors_fatal`. */
  readonly errors: readonly string[];
  /** Git commit SHA if a commit was made; undefined for no-op or dry-run. */
  readonly commit_sha?: string;
}

/** A single migration in the project's migration history. */
export interface Migration {
  /** Stable migration ID (filename-derived, e.g. `2026-05-18-attachments-as-entities`). */
  readonly id: string;
  /** One-line human-readable description. */
  readonly description: string;
  /** Run the migration. Forward-only, idempotent. */
  run: (opts: MigrationOptions) => Promise<MigrationReport>;
}
