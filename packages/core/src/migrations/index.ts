/**
 * Migration framework (Story 13.2).
 *
 * Per `_bmad-output/project-context.md`: schema changes require a migration
 * script in this directory. Migrations are forward-only and idempotent.
 *
 * Naming: `<ISO-date>-<kebab-case-slug>.ts` — each migration is a single
 * TypeScript file exporting a default `Migration`.
 */

export type {
  Migration,
  MigrationOptions,
  MigrationReport,
  MigrationCounts,
  MigrationSkip,
} from './types.js';

export { migration as migration_2026_05_18_attachments_as_entities } from './2026-05-18-attachments-as-entities.js';
