/**
 * GEDCOM 7 emitter.
 *
 * Walks the canonical store, maps entities back to GEDCOM 7 records, and
 * emits a spec-conformant GEDCOM 7 file. Concepts that don't map cleanly
 * (custody chains, AI provenance, three-layer evidence) are recorded in a
 * fidelity report — the same FidelityRecord/markdown mechanism used by the
 * importer.
 *
 * The emitter walks the directory tree directly (filesystem) rather than the
 * derived index, so it works after a fresh clone before the index is rebuilt.
 */

import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { readEntity } from '../canonical-store/read.js';
import { ENTITY_DIRECTORIES } from '../canonical-store/paths.js';
import type { EntityFile } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { ulidBodyOf } from '../ids/index.js';
import {
  formatFidelityReport,
  type FidelityRecord,
} from './fidelity-report.js';
import { withTransaction, type TransactionResult } from '../transaction/index.js';
import type { IndexDatabase } from '../index-db/database.js';
import type { SchemaValidator } from '../schema-validation/validator.js';

export interface EmitOptions {
  /** Absolute path to the data repo root. */
  dataRepoRoot: string;
  /** IndexDatabase — used only so the export's fidelity-report write goes through withTransaction. */
  index: IndexDatabase;
  /** SchemaValidator — required by withTransaction. */
  validator: SchemaValidator;
  /** Idempotency ULID. */
  requestId: string;
  /** Optional git identity. */
  identity?: { name: string; email: string };
  /** Deterministic clock for tests. */
  now?: () => string;
  /** Optional caller-supplied output path *inside* the data repo (under exports/). Defaults to exports/ancestry-manager-<ts>.ged. */
  outputRelativePath?: string;
}

export interface EmitResult {
  ok: boolean;
  /** The GEDCOM 7 file content (also written to disk under outputRelativePath). */
  gedcom: string;
  /** Path to the fidelity report, relative to dataRepoRoot. */
  fidelityReportPath: string;
  /** Path to the GEDCOM 7 file, relative to dataRepoRoot. */
  gedcomFilePath: string;
  commitSha?: string | undefined;
  errors?: Array<{ path: string; message: string }> | undefined;
  replayed?: boolean | undefined;
  /**
   * Full FidelityRecord set produced by this export, surfaced so callers can
   * compute aggregate metrics (e.g., Story 1.10's material-loss roundtrip
   * report). Identical to the records written into the export fidelity report.
   */
  fidelityRecords: FidelityRecord[];
  /**
   * Story 7.7 — entity counts walked by this export, by type. Surfaced so
   * server callers can return them to clients without re-walking the
   * filesystem. Always present (zero for types with no entities).
   */
  entityCounts: {
    persons: number;
    sources: number;
    artifacts: number;
    places: number;
    events: number;
  };
}

const AM_SOFTWARE_NAME = 'ancestry_manager';
const AM_SOFTWARE_VERSION = '0.1.0';

/** Map canonical Person.sex → GEDCOM 7 SEX value. */
const SEX_REVERSE: Record<string, string> = {
  male: 'M',
  female: 'F',
  unknown: 'U',
  other: 'X',
};

/** Map canonical Conclusion fact-name → GEDCOM 5.5.1/7 event tag. */
const FACT_TO_EVENT_TAG: Record<string, string> = {
  birth: 'BIRT',
  death: 'DEAT',
  baptism: 'BAPM',
  christening: 'CHR',
  burial: 'BURI',
  marriage: 'MARR',
  residence: 'RESI',
  occupation: 'OCCU',
  education: 'EDUC',
  emigration: 'EMIG',
  immigration: 'IMMI',
  naturalization: 'NATU',
};

export async function emitGedcom7(opts: EmitOptions): Promise<EmitResult> {
  const now = opts.now ?? (() => new Date().toISOString());
  const timestamp = now();
  const slug = timestamp.replace(/[:.]/g, '-');
  const fidelityReportPath = path.posix.join('reports', `gedcom-export-${slug}.md`);
  const gedcomFilePath =
    opts.outputRelativePath ?? path.posix.join('exports', `ancestry-manager-${slug}.ged`);

  const fidelity: FidelityRecord[] = [];

  // Load all entities by type.
  // Story 8.2 AC24: Smart Groups are user-config (saved searches), not
  // genealogy data — they are intentionally excluded from GEDCOM export.
  // The structural exclusion is by absence from this load list, NOT by a
  // filter; future top-level entity types must opt in explicitly here.
  const persons = await loadEntitiesOfType(opts.dataRepoRoot, 'person');
  const sources = await loadEntitiesOfType(opts.dataRepoRoot, 'source');
  const places = await loadEntitiesOfType(opts.dataRepoRoot, 'place');
  const artifacts = await loadEntitiesOfType(opts.dataRepoRoot, 'artifact');
  const events = await loadEntitiesOfType(opts.dataRepoRoot, 'event');

  // Artifacts and Events have no clean GEDCOM 7 mapping → record drop.
  for (const a of artifacts) {
    fidelity.push({
      category: 'field_dropped',
      canonical_id: a.frontmatter.id,
      detail: 'Artifact has no GEDCOM 7 representation; preserved in canonical store only.',
    });
  }
  for (const e of events) {
    fidelity.push({
      category: 'field_dropped',
      canonical_id: e.frontmatter.id,
      detail: 'Event entity has no GEDCOM 7 representation (Conclusions on Person carry the same data).',
    });
  }

  const lines: string[] = [];
  // Header
  lines.push('0 HEAD');
  lines.push('1 GEDC');
  lines.push('2 VERS 7.0');
  lines.push('1 SOUR ' + AM_SOFTWARE_NAME);
  lines.push('2 VERS ' + AM_SOFTWARE_VERSION);
  lines.push('2 NAME ' + AM_SOFTWARE_NAME);

  // Person records → INDI
  for (const p of persons) {
    emitPerson(p, lines, fidelity);
  }
  // Source records → SOUR
  for (const s of sources) {
    emitSource(s, lines, fidelity);
  }
  // Place records → emitted as plain comment-records because GEDCOM 7 PLAC
  // is only valid inline under events; standalone PLAC top-level isn't a
  // thing. Record this in fidelity.
  for (const pl of places) {
    fidelity.push({
      category: 'field_dropped',
      canonical_id: pl.frontmatter.id,
      detail: 'Place entity has no top-level GEDCOM 7 record type. Referenced inline via 2 PLAC where used.',
    });
  }

  lines.push('0 TRLR');
  const gedcom = lines.join('\n') + '\n';

  const reportMd = formatFidelityReport(fidelity, {
    direction: 'export_7',
    outputFile: gedcomFilePath,
    entitiesProcessed: persons.length + sources.length,
    timestamp,
  });

  const withTransactionOpts: Parameters<typeof withTransaction>[0] = {
    dataRepoRoot: opts.dataRepoRoot,
    index: opts.index,
    validator: opts.validator,
    meta: {
      operation: 'export_gedcom_7',
      scope: 'reports',
      summary: `Export GEDCOM 7 (${persons.length} persons, ${sources.length} sources)`,
      requestId: opts.requestId,
      provenance: { kind: 'human' },
      reasoning: `See ${fidelityReportPath} for record-by-record fidelity log.`,
    },
    now,
  };
  if (opts.identity) withTransactionOpts.identity = opts.identity;
  const txResult: TransactionResult<{ count: number }> = await withTransaction(
    withTransactionOpts,
    (tx) => {
      tx.writeFile(fidelityReportPath, reportMd);
      tx.writeFile(gedcomFilePath, gedcom);
      return { count: persons.length + sources.length };
    },
  );

  const entityCounts = {
    persons: persons.length,
    sources: sources.length,
    artifacts: artifacts.length,
    places: places.length,
    events: events.length,
  };

  if (!txResult.ok) {
    return {
      ok: false,
      gedcom,
      fidelityReportPath,
      gedcomFilePath,
      errors: txResult.errors,
      fidelityRecords: fidelity,
      entityCounts,
    };
  }
  return {
    ok: true,
    gedcom,
    fidelityReportPath,
    gedcomFilePath,
    commitSha: txResult.commitSha,
    replayed: txResult.replayed,
    fidelityRecords: fidelity,
    entityCounts,
  };
}

// ---------------------------------------------------------------------------
// Per-entity emitters
// ---------------------------------------------------------------------------

function emitPerson(p: EntityFile, lines: string[], fidelity: FidelityRecord[]): void {
  const xref = toXref(p.frontmatter.id);
  lines.push(`0 ${xref} INDI`);

  // NAME — from Conclusions where fact=name (use the preferred one first).
  const conclusions = (p.frontmatter.conclusions as Array<Record<string, unknown>> | undefined) ?? [];
  const nameConclusions = conclusions.filter((c) => c.fact === 'name');
  const nameToEmit = nameConclusions.find((c) => c.preferred === true) ?? nameConclusions[0];
  if (nameToEmit && typeof nameToEmit.value === 'string') {
    lines.push(`1 NAME ${nameToEmit.value}`);
  } else if (typeof p.frontmatter.display_name === 'string') {
    lines.push(`1 NAME ${p.frontmatter.display_name}`);
  }

  // SEX
  if (typeof p.frontmatter.sex === 'string') {
    const gedSex = SEX_REVERSE[p.frontmatter.sex] ?? 'U';
    lines.push(`1 SEX ${gedSex}`);
  }

  // Events from Conclusions
  for (const c of conclusions) {
    const fact = typeof c.fact === 'string' ? c.fact : null;
    if (!fact || fact === 'name') continue;
    const tag = FACT_TO_EVENT_TAG[fact];
    if (!tag) {
      fidelity.push({
        category: 'field_dropped',
        canonical_id: p.frontmatter.id,
        detail: `Conclusion fact='${fact}' has no GEDCOM event tag; dropped on export.`,
      });
      continue;
    }
    lines.push(`1 ${tag}`);
    // Conclusion.value is anyOf [string, DateValue, object]. Extract date / place
    // sub-fields if it's an object, or use it directly if it's a date string.
    const date = extractDateFromConclusionValue(c.value);
    const placeText = extractPlaceTextFromConclusionValue(c.value);
    if (date) lines.push(`2 DATE ${date}`);
    if (placeText) lines.push(`2 PLAC ${placeText}`);
  }

  // Relations
  const relations = (p.frontmatter.relations as Array<Record<string, unknown>> | undefined) ?? [];
  for (const r of relations) {
    const otherId = typeof r.other_id === 'string' ? r.other_id : null;
    if (!otherId) continue;
    const otherXref = toXref(otherId);
    if (r.kind === 'spouse') {
      lines.push(`1 FAMS ${otherXref}`);
    } else if (r.kind === 'parent' || r.kind === 'child') {
      // FAMC/FAMS encode family membership in GEDCOM, but we have person-to-person
      // relations in canonical. Record as a NOTE on export for now.
      fidelity.push({
        category: 'field_transformed',
        canonical_id: p.frontmatter.id,
        detail: `Relation kind='${r.kind}' → emitted as NOTE; full GEDCOM 7 FAM record reconstruction is post-MVP.`,
      });
      lines.push(`1 NOTE relation:${r.kind}:${otherXref}`);
    }
  }
}

function emitSource(s: EntityFile, lines: string[], _fidelity: FidelityRecord[]): void {
  const xref = toXref(s.frontmatter.id);
  lines.push(`0 ${xref} SOUR`);
  if (typeof s.frontmatter.title === 'string') {
    lines.push(`1 TITL ${s.frontmatter.title}`);
  }
  if (typeof s.frontmatter.author === 'string') {
    lines.push(`1 AUTH ${s.frontmatter.author}`);
  }
  if (typeof s.frontmatter.external_image_url === 'string') {
    lines.push(`1 OBJE`);
    lines.push(`2 FILE ${s.frontmatter.external_image_url}`);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Convert a canonical ID like `P-01HX...` to a GEDCOM 7 xref `@P01HX...@`.
 * GEDCOM 7 xref-ids allow alphanumeric; we drop the dash to fit the spec
 * recommendation. ULID body is preserved verbatim so round-trips are stable.
 */
function toXref(id: string): string {
  // canonical-id may be `P-<ULID>` or `S-<ULID>` etc.
  // ulidBodyOf throws on malformed; for safety we just remove the dash if present.
  try {
    const body = ulidBodyOf(id);
    const prefix = id.slice(0, id.indexOf('-'));
    return `@${prefix}${body}@`;
  } catch {
    return `@${id.replace(/[^A-Za-z0-9]/g, '')}@`;
  }
}

function extractDateFromConclusionValue(value: unknown): string | null {
  if (typeof value === 'string') return value.length > 0 ? value : null;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.date === 'string') return obj.date;
  }
  return null;
}

function extractPlaceTextFromConclusionValue(value: unknown): string | null {
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.place_text === 'string') return obj.place_text;
  }
  return null;
}

async function loadEntitiesOfType(
  dataRepoRoot: string,
  type: EntityType,
): Promise<EntityFile[]> {
  const dir = path.join(dataRepoRoot, ENTITY_DIRECTORIES[type]);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out: EntityFile[] = [];
  for (const name of names) {
    if (!name.endsWith('.md')) continue;
    const id = name.replace(/\.md$/, '');
    try {
      const file = await readEntity(dataRepoRoot, type, id);
      out.push(file);
    } catch {
      // Skip malformed files; the emitter is best-effort.
    }
  }
  return out;
}
