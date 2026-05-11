/**
 * GEDCOM 5.5.1 record → canonical entity mapper.
 *
 * Decomposes the lexed `GedcomRecord` tree into:
 *   - one `MappedEntity` per imported canonical entity (Person, Source, Place)
 *   - a `FidelityRecord[]` log capturing every mapping decision
 *
 * The mapping is purely in-memory. Disk writes happen in `parser-551.ts`
 * inside a single `withTransaction()` call.
 *
 * Tag-coverage scope (Story 1.7 Task 3.1):
 *   - 0 INDI    → Person
 *   - 0 SOUR    → Source
 *   - 0 FAM     → Person-to-Person relations (parent/child/spouse)
 *   - 0 OBJE    → Source with attached image
 *   - 0 HEAD/TRLR/SUBM → ignored (header/trailer/submitter — recorded as
 *                       record_skipped if unhandled)
 *
 *   Inside INDI:
 *     1 NAME    → Conclusion fact=name, plus display_name
 *     1 SEX     → Person.sex (M/F/U/X → male/female/unknown/other)
 *     1 BIRT, DEAT, BAPM, CHR, BURI, MARR, RESI, OCCU → Conclusion
 *     1 NOTE    → appended to Person body
 *     1 SOUR    → ignored at INDI level (Source records are top-level)
 *
 *   Inside SOUR:
 *     1 TITL    → Source.title
 *     1 AUTH    → Source.author
 *     1 PUBL    → not mapped (recorded as field_dropped)
 *     1 NOTE    → appended to Source body
 *
 *   Inside OBJE / 1 OBJE under INDI:
 *     1 FILE    → URL → Source.external_image_url
 *     (embedded BLOB OBJE → recorded photo_embedded; decoding deferred to
 *      a later story since Ancestry rarely emits embedded BLOBs)
 */

import type { EntityFile, FrontmatterBase } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import {
  newConclusionId,
  newPersonId,
  newPlaceId,
  newSourceId,
} from '../ids/index.js';
import { newFrontmatterBase } from '../canonical-store/index.js';
import {
  childValue,
  findChild,
  findChildren,
  type GedcomRecord,
} from './parser-551-lex.js';
import type { FidelityRecord } from './fidelity-report.js';

export interface MappedEntity {
  type: EntityType;
  file: EntityFile;
}

export interface MapOptions {
  /** ISO 8601 string for `created` / `updated` on every entity. */
  nowIso: string;
  /** Source filename, for fidelity-record `detail` text. */
  sourceFileName: string;
}

export interface MapResult {
  entities: MappedEntity[];
  fidelity: FidelityRecord[];
}

/** GEDCOM 5.5.1 SEX values → canonical Person.sex. */
const SEX_MAP: Record<string, 'male' | 'female' | 'unknown' | 'other'> = {
  M: 'male',
  F: 'female',
  U: 'unknown',
  X: 'other',
  N: 'other',
};

/** GEDCOM event-tag → human-readable fact name for Conclusions. */
const EVENT_FACT_MAP: Record<string, string> = {
  BIRT: 'birth',
  DEAT: 'death',
  BAPM: 'baptism',
  CHR: 'christening',
  BURI: 'burial',
  MARR: 'marriage',
  RESI: 'residence',
  OCCU: 'occupation',
  EDUC: 'education',
  EMIG: 'emigration',
  IMMI: 'immigration',
  NATU: 'naturalization',
};

/**
 * Map all top-level GEDCOM records to canonical entities + fidelity records.
 *
 * Two passes:
 *   1. Build the xref → canonical-id map. Every INDI/SOUR/FAM gets a canonical
 *      ID assigned, even though FAM doesn't produce its own entity. Place
 *      strings encountered inline get a PL- ID per unique value.
 *   2. Walk each record building the EntityFile (or, for FAM, mutating prior
 *      Person entities' `relations[]`).
 */
export function mapRecordsToEntities(
  records: GedcomRecord[],
  opts: MapOptions,
): MapResult {
  const fidelity: FidelityRecord[] = [];

  // Pass 1: assign canonical IDs to every named record.
  const xrefMap = new Map<string, string>();
  for (const rec of records) {
    if (!rec.root.xref) continue;
    const xref = rec.root.xref;
    switch (rec.root.tag) {
      case 'INDI':
        xrefMap.set(xref, newPersonId());
        break;
      case 'SOUR':
        xrefMap.set(xref, newSourceId());
        break;
      case 'OBJE':
        // OBJE in Ancestry exports usually appears as an inline 1 OBJE under INDI
        // referencing a FILE. Top-level OBJE with xref is also valid (a shared
        // photo). Map to a Source.
        xrefMap.set(xref, newSourceId());
        break;
      default:
        break;
    }
  }

  // Bookkeeping for inline Place names → PL-IDs (deduplicated by literal value).
  const placeIdByName = new Map<string, string>();
  const placeEntities = new Map<string, MappedEntity>();

  // Indices for relation building.
  const personEntities = new Map<string, MappedEntity>();
  const sourceEntities = new Map<string, MappedEntity>();
  const otherEntities: MappedEntity[] = [];

  // Pass 2: build entities.
  for (const rec of records) {
    switch (rec.root.tag) {
      case 'HEAD':
        handleHeader(rec, fidelity);
        break;
      case 'TRLR':
        // No-op trailer.
        break;
      case 'INDI':
        handleIndividual(rec, opts, fidelity, personEntities, placeIdByName, placeEntities);
        break;
      case 'SOUR':
        handleSource(rec, opts, fidelity, sourceEntities);
        break;
      case 'OBJE':
        handleObject(rec, opts, fidelity, sourceEntities);
        break;
      case 'FAM':
        handleFamily(rec, opts, fidelity, xrefMap, personEntities);
        break;
      case 'SUBM':
      case 'SUBN':
      case 'REPO':
        fidelity.push({
          category: 'record_skipped',
          original_xref: rec.root.xref,
          gedcom_path: `0 ${rec.root.tag}`,
          detail: `${rec.root.tag} record skipped — no canonical-store equivalent (post-MVP).`,
        });
        break;
      default:
        fidelity.push({
          category: 'record_skipped',
          original_xref: rec.root.xref,
          gedcom_path: `0 ${rec.root.tag}`,
          detail: `Unhandled top-level record tag '${rec.root.tag}'.`,
        });
    }
  }

  const entities: MappedEntity[] = [
    ...personEntities.values(),
    ...sourceEntities.values(),
    ...placeEntities.values(),
    ...otherEntities,
  ];

  return { entities, fidelity };
}

// ---------------------------------------------------------------------------
// Per-record handlers
// ---------------------------------------------------------------------------

function handleHeader(rec: GedcomRecord, fidelity: FidelityRecord[]): void {
  const charNode = findChild(rec, 'CHAR');
  const encoding = charNode?.line.value.trim().toUpperCase() ?? 'UTF-8';
  if (encoding !== 'UTF-8' && encoding !== 'UTF8') {
    fidelity.push({
      category: 'encoding_warning',
      gedcom_path: '0 HEAD > 1 CHAR',
      detail: `Declared encoding '${encoding}' is not UTF-8. Parser assumes UTF-8; non-ASCII characters may be corrupted. Convert the file before re-importing if data looks wrong.`,
    });
  }
  // SOUR header (the originating software) is informational only.
  const sourNode = findChild(rec, 'SOUR');
  if (sourNode) {
    fidelity.push({
      category: 'field_landed',
      gedcom_path: '0 HEAD > 1 SOUR',
      detail: `Originating software: ${sourNode.line.value}`,
    });
  }
}

function handleIndividual(
  rec: GedcomRecord,
  opts: MapOptions,
  fidelity: FidelityRecord[],
  personEntities: Map<string, MappedEntity>,
  placeIdByName: Map<string, string>,
  placeEntities: Map<string, MappedEntity>,
): void {
  const xref = rec.root.xref;
  if (!xref) {
    fidelity.push({
      category: 'record_skipped',
      gedcom_path: '0 INDI',
      detail: 'INDI record without xref-id; skipped (cannot anchor relations).',
    });
    return;
  }
  const canonicalId = findCanonicalIdForXref(xref, personEntities) ?? null;
  // Should always exist from pass 1.
  const personId = canonicalId ?? newPersonId();

  const front: FrontmatterBase = {
    ...newFrontmatterBase({
      id: personId,
      type: 'person',
      schemaVersion: 1,
      now: opts.nowIso,
      by: { kind: 'human' },
    }),
    ancestry_record_id: xref,
  };

  // SEX
  const sexNode = findChild(rec, 'SEX');
  if (sexNode) {
    const mapped = SEX_MAP[sexNode.line.value.trim().toUpperCase()] ?? 'unknown';
    front.sex = mapped;
    fidelity.push({
      category: 'field_landed',
      original_xref: xref,
      canonical_id: personId,
      gedcom_path: '0 INDI > 1 SEX',
      detail: `Sex '${sexNode.line.value}' → '${mapped}'.`,
    });
  }

  // NAME(s)
  const nameNodes = findChildren(rec, 'NAME');
  const conclusions: Array<Record<string, unknown>> = [];
  let displayName: string | undefined;
  for (const [i, nameNode] of nameNodes.entries()) {
    const formatted = formatGedcomName(nameNode.line.value);
    if (i === 0) displayName = formatted.display;
    const conclusionId = newConclusionId();
    conclusions.push({
      id: conclusionId,
      fact: 'name',
      value: formatted.full,
      surety: 'medium',
      created: opts.nowIso,
      created_by: { kind: 'human' },
      updated: opts.nowIso,
      updated_by: { kind: 'human' },
      preferred: i === 0,
    });
    fidelity.push({
      category: 'field_transformed',
      original_xref: xref,
      canonical_id: personId,
      gedcom_path: '0 INDI > 1 NAME',
      detail: `NAME '${nameNode.line.value}' → Conclusion fact=name (surety=medium by default; rate after audit).`,
    });
  }
  front.display_name = displayName ?? `Unknown (${xref})`;

  // Events: BIRT, DEAT, etc. Conclusion schema has additionalProperties:false,
  // so we encode date + place_ref into the structured `value` object (which
  // accepts `anyOf [string, dateValue, object]`).
  for (const [gedcomTag, factName] of Object.entries(EVENT_FACT_MAP)) {
    for (const evtNode of findChildren(rec, gedcomTag)) {
      const date = childValue(evtNode, 'DATE');
      const placeText = childValue(evtNode, 'PLAC');
      let placeId: string | undefined;
      if (placeText) {
        placeId = getOrCreatePlace(placeText, opts.nowIso, placeIdByName, placeEntities);
      }
      const value: Record<string, unknown> = {};
      if (date) value.date = date;
      if (placeId) value.place_ref = placeId;
      if (placeText) value.place_text = placeText;
      conclusions.push({
        id: newConclusionId(),
        fact: factName,
        // If we have no structured data, fall back to the GEDCOM tag name so
        // `value` is never empty (the schema requires it to be present).
        value: Object.keys(value).length === 0 ? gedcomTag : value,
        surety: 'medium',
        created: opts.nowIso,
        created_by: { kind: 'human' },
        updated: opts.nowIso,
        updated_by: { kind: 'human' },
        preferred: true,
      });
      fidelity.push({
        category: 'field_transformed',
        original_xref: xref,
        canonical_id: personId,
        gedcom_path: `0 INDI > 1 ${gedcomTag}`,
        detail: `${gedcomTag} → Conclusion fact=${factName} (date=${date ?? 'none'}, place=${placeText ?? 'none'}, surety=medium by default).`,
      });
    }
  }

  // NOTE → markdown body.
  const noteNodes = findChildren(rec, 'NOTE');
  const bodyChunks: string[] = [`# ${front.display_name}`, ''];
  for (const n of noteNodes) {
    bodyChunks.push(n.line.value, '');
    fidelity.push({
      category: 'field_landed',
      original_xref: xref,
      canonical_id: personId,
      gedcom_path: '0 INDI > 1 NOTE',
      detail: `NOTE (${n.line.value.length} chars) appended to Person body.`,
    });
  }

  // OBJE references (inline)
  for (const objeNode of findChildren(rec, 'OBJE')) {
    const fileRef = childValue(objeNode, 'FILE');
    if (fileRef) {
      fidelity.push({
        category: 'field_dropped',
        original_xref: xref,
        canonical_id: personId,
        gedcom_path: '0 INDI > 1 OBJE > 2 FILE',
        detail: `Inline OBJE on INDI references '${fileRef}'. Per architecture, inline-OBJE-on-Person is post-MVP — surface as a stand-alone Source later via AI peer.`,
      });
    }
  }

  // Unhandled direct children — log as dropped.
  const handledTags = new Set([
    'SEX',
    'NAME',
    'NOTE',
    'OBJE',
    ...Object.keys(EVENT_FACT_MAP),
    'FAMC',
    'FAMS',
    'SOUR',
    'CHAN',
    'REFN',
  ]);
  for (const child of rec.children) {
    if (!handledTags.has(child.line.tag)) {
      fidelity.push({
        category: 'field_dropped',
        original_xref: xref,
        canonical_id: personId,
        gedcom_path: `0 INDI > 1 ${child.line.tag}`,
        detail: `Unhandled INDI sub-tag '${child.line.tag}' (value: '${child.line.value || '<empty>'}').`,
      });
    }
  }

  if (conclusions.length > 0) front.conclusions = conclusions;
  // Initialize relations to empty so FAM-handler can push.
  front.relations = [];

  const file: EntityFile = { frontmatter: front, body: bodyChunks.join('\n') };
  personEntities.set(xref, { type: 'person', file });

  fidelity.push({
    category: 'record_landed',
    original_xref: xref,
    canonical_id: personId,
    gedcom_path: '0 INDI',
    detail: `Person landed with display_name='${front.display_name}'.`,
  });
}

function handleSource(
  rec: GedcomRecord,
  opts: MapOptions,
  fidelity: FidelityRecord[],
  sourceEntities: Map<string, MappedEntity>,
): void {
  const xref = rec.root.xref;
  if (!xref) {
    fidelity.push({
      category: 'record_skipped',
      gedcom_path: '0 SOUR',
      detail: 'SOUR record without xref-id; skipped.',
    });
    return;
  }
  const sourceId = newSourceId();

  const front: FrontmatterBase = {
    ...newFrontmatterBase({
      id: sourceId,
      type: 'source',
      schemaVersion: 1,
      now: opts.nowIso,
      by: { kind: 'human' },
    }),
    ancestry_source_id: xref,
  };

  const title = childValue(rec, 'TITL');
  const author = childValue(rec, 'AUTH');
  const repository = childValue(rec, 'REPO');
  if (title) front.title = title;
  if (author) front.author = author;
  if (repository) front.repository = repository;

  // PUBL is not in our Source schema — drop with fidelity record.
  const publ = childValue(rec, 'PUBL');
  if (publ) {
    fidelity.push({
      category: 'field_dropped',
      original_xref: xref,
      canonical_id: sourceId,
      gedcom_path: '0 SOUR > 1 PUBL',
      detail: `Publication info '${publ}' — no canonical-store field (post-MVP).`,
    });
  }

  // NOTE(s) → body.
  const noteNodes = findChildren(rec, 'NOTE');
  const bodyChunks: string[] = [`# ${title ?? `Source ${xref}`}`, ''];
  for (const n of noteNodes) {
    bodyChunks.push(n.line.value, '');
  }

  // OBJE → external_image_url.
  for (const objeNode of findChildren(rec, 'OBJE')) {
    const fileRef = childValue(objeNode, 'FILE');
    if (fileRef && /^https?:\/\//i.test(fileRef)) {
      front.external_image_url = fileRef;
      fidelity.push({
        category: 'photo_url',
        original_xref: xref,
        canonical_id: sourceId,
        gedcom_path: '0 SOUR > 1 OBJE > 2 FILE',
        detail: `External image URL recorded: ${fileRef}`,
      });
    } else if (fileRef) {
      fidelity.push({
        category: 'photo_embedded',
        original_xref: xref,
        canonical_id: sourceId,
        gedcom_path: '0 SOUR > 1 OBJE > 2 FILE',
        detail: `OBJE references local/embedded '${fileRef}' — decoding deferred to a later story. Recorded for follow-up.`,
      });
    }
  }

  if (!title && !author && !repository && noteNodes.length === 0) {
    fidelity.push({
      category: 'source_stripped',
      original_xref: xref,
      canonical_id: sourceId,
      gedcom_path: '0 SOUR',
      detail: 'SOUR record had no title, author, repository, or notes — landed as a stub for re-reconciliation.',
    });
    front.title = `Stub source (${xref})`;
  }

  const file: EntityFile = { frontmatter: front, body: bodyChunks.join('\n') };
  sourceEntities.set(xref, { type: 'source', file });

  fidelity.push({
    category: 'record_landed',
    original_xref: xref,
    canonical_id: sourceId,
    gedcom_path: '0 SOUR',
    detail: `Source landed with title='${front.title ?? '<unknown>'}'.`,
  });
}

function handleObject(
  rec: GedcomRecord,
  opts: MapOptions,
  fidelity: FidelityRecord[],
  sourceEntities: Map<string, MappedEntity>,
): void {
  const xref = rec.root.xref;
  if (!xref) {
    fidelity.push({
      category: 'record_skipped',
      gedcom_path: '0 OBJE',
      detail: 'Top-level OBJE without xref-id; skipped.',
    });
    return;
  }
  // Map top-level OBJE to a stub Source pointing at the external image.
  const sourceId = newSourceId();
  const front: FrontmatterBase = {
    ...newFrontmatterBase({
      id: sourceId,
      type: 'source',
      schemaVersion: 1,
      now: opts.nowIso,
      by: { kind: 'human' },
    }),
    ancestry_source_id: xref,
    title: `Photo ${xref}`,
  };

  const fileRef = childValue(rec, 'FILE');
  if (fileRef && /^https?:\/\//i.test(fileRef)) {
    front.external_image_url = fileRef;
    fidelity.push({
      category: 'photo_url',
      original_xref: xref,
      canonical_id: sourceId,
      gedcom_path: '0 OBJE > 1 FILE',
      detail: `Top-level OBJE external URL: ${fileRef}`,
    });
  } else if (fileRef) {
    fidelity.push({
      category: 'photo_embedded',
      original_xref: xref,
      canonical_id: sourceId,
      gedcom_path: '0 OBJE > 1 FILE',
      detail: `Top-level OBJE references '${fileRef}' (non-URL); decoding deferred.`,
    });
  }

  const body = `# Photo ${xref}\n\nImported from GEDCOM OBJE record.\n`;
  sourceEntities.set(xref, { type: 'source', file: { frontmatter: front, body } });

  fidelity.push({
    category: 'record_landed',
    original_xref: xref,
    canonical_id: sourceId,
    gedcom_path: '0 OBJE',
    detail: 'Top-level OBJE landed as Source stub.',
  });
}

function handleFamily(
  rec: GedcomRecord,
  _opts: MapOptions,
  fidelity: FidelityRecord[],
  xrefMap: Map<string, string>,
  personEntities: Map<string, MappedEntity>,
): void {
  const xref = rec.root.xref;
  if (!xref) {
    fidelity.push({
      category: 'record_skipped',
      gedcom_path: '0 FAM',
      detail: 'FAM record without xref-id; skipped.',
    });
    return;
  }

  const husbXref = childValue(rec, 'HUSB');
  const wifeXref = childValue(rec, 'WIFE');
  const childXrefs = findChildren(rec, 'CHIL').map((n) => n.line.value);
  void xrefMap; // currently unused; reserved for future cross-record refs

  const husb = husbXref ? personEntities.get(husbXref) : undefined;
  const wife = wifeXref ? personEntities.get(wifeXref) : undefined;

  // Spouse ↔ spouse
  if (husb && wife) {
    addRelation(husb, 'spouse', getPersonId(wife), 'medium');
    addRelation(wife, 'spouse', getPersonId(husb), 'medium');
    fidelity.push({
      category: 'field_transformed',
      original_xref: xref,
      gedcom_path: '0 FAM > 1 HUSB / 1 WIFE',
      detail: `Spouse relation: ${husbXref} ↔ ${wifeXref} (surety=medium by default).`,
    });
  }

  // Parent → child + child → parent (both directions recorded explicitly per
  // person.schema.json: "Reciprocal relations are NOT auto-mirrored in storage").
  for (const childXref of childXrefs) {
    const childEntity = personEntities.get(childXref);
    if (!childEntity) {
      fidelity.push({
        category: 'field_dropped',
        original_xref: xref,
        gedcom_path: '0 FAM > 1 CHIL',
        detail: `CHIL points at ${childXref} which has no INDI record — relation dropped.`,
      });
      continue;
    }
    const childPid = getPersonId(childEntity);
    if (husb) {
      addRelation(husb, 'child', childPid, 'medium');
      addRelation(childEntity, 'parent', getPersonId(husb), 'medium');
    }
    if (wife) {
      addRelation(wife, 'child', childPid, 'medium');
      addRelation(childEntity, 'parent', getPersonId(wife), 'medium');
    }
  }

  // Record family xref as a tag on each member for re-reconciliation.
  const familyTag = `ancestry-family:${xref}`;
  for (const member of [husb, wife, ...childXrefs.map((x) => personEntities.get(x))]) {
    if (!member) continue;
    const tags = ((member.file.frontmatter.tags as string[] | undefined) ?? []).slice();
    if (!tags.includes(familyTag)) tags.push(familyTag);
    member.file.frontmatter.tags = tags;
  }

  fidelity.push({
    category: 'record_landed',
    original_xref: xref,
    gedcom_path: '0 FAM',
    detail: `FAM decomposed: husb=${husbXref ?? 'none'}, wife=${wifeXref ?? 'none'}, children=${childXrefs.length}.`,
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function findCanonicalIdForXref(
  _xref: string,
  _personEntities: Map<string, MappedEntity>,
): string | null {
  // Pass-1 reservation was used for cross-record refs (FAM); pass 2 creates the
  // entity with a fresh ID anyway. This function exists for future use; for now
  // it returns null so the caller mints a fresh ID.
  return null;
}

function getPersonId(entity: MappedEntity): string {
  return entity.file.frontmatter.id;
}

function addRelation(
  entity: MappedEntity,
  kind: string,
  otherId: string,
  surety: string,
): void {
  const existing = (entity.file.frontmatter.relations as Array<Record<string, unknown>> | undefined) ?? [];
  // De-duplicate identical relation tuples.
  if (existing.some((r) => r.kind === kind && r.other_id === otherId)) return;
  existing.push({ kind, other_id: otherId, surety });
  entity.file.frontmatter.relations = existing;
}

function getOrCreatePlace(
  rawName: string,
  nowIso: string,
  placeIdByName: Map<string, string>,
  placeEntities: Map<string, MappedEntity>,
): string {
  const name = rawName.trim();
  const existing = placeIdByName.get(name);
  if (existing) return existing;
  const id = newPlaceId();
  placeIdByName.set(name, id);
  const front: FrontmatterBase = {
    ...newFrontmatterBase({
      id,
      type: 'place',
      schemaVersion: 1,
      now: nowIso,
      by: { kind: 'human' },
    }),
    display_name: name,
  };
  placeEntities.set(name, {
    type: 'place',
    file: { frontmatter: front, body: `# ${name}\n` },
  });
  return id;
}

interface FormattedName {
  full: string;
  display: string;
}

/**
 * GEDCOM 5.5.1 NAME values are "Given /Surname/ Suffix" with slash-delimited
 * surname. We render display as "Surname, Given" per project convention.
 */
function formatGedcomName(raw: string): FormattedName {
  const m = /^(.*?)\/([^/]*)\/(.*)$/.exec(raw);
  if (!m) {
    return { full: raw.trim(), display: raw.trim() };
  }
  const given = (m[1] ?? '').trim();
  const surname = (m[2] ?? '').trim();
  const suffix = (m[3] ?? '').trim();
  const full = [given, surname, suffix].filter(Boolean).join(' ');
  const display = surname && given ? `${surname}, ${given}${suffix ? ` ${suffix}` : ''}` : full;
  return { full, display };
}
