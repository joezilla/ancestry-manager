import { describe, expect, it } from 'vitest';
import {
  lexGedcomFile,
} from './parser-551-lex.js';
import { mapRecordsToEntities } from './parser-551-map.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const NOW = '2026-05-11T07:00:00.000Z';

async function lexFromString(content: string): Promise<ReturnType<typeof lexGedcomFile>> {
  const tmp = await mkdtemp(path.join(tmpdir(), 'ged-map-'));
  const p = path.join(tmp, 'in.ged');
  await writeFile(p, content, 'utf8');
  const result = await lexGedcomFile(p);
  await rm(tmp, { recursive: true, force: true });
  return result as unknown as ReturnType<typeof lexGedcomFile>;
}

describe('mapRecordsToEntities', () => {
  it('maps a minimal INDI to a Person entity', async () => {
    const { records } = await lexFromString(
      ['0 @I1@ INDI', '1 NAME Otto /Reppot/', '1 SEX M', '0 TRLR', ''].join('\n'),
    );
    const { entities, fidelity } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    expect(entities).toHaveLength(1);
    const [p] = entities;
    expect(p!.type).toBe('person');
    expect(p!.file.frontmatter.id).toMatch(/^P-/);
    expect(p!.file.frontmatter.ancestry_record_id).toBe('@I1@');
    expect(p!.file.frontmatter.sex).toBe('male');
    expect(p!.file.frontmatter.display_name).toBe('Reppot, Otto');
    expect(p!.file.frontmatter.conclusions).toHaveLength(1);
    const conclusion = (p!.file.frontmatter.conclusions as Array<Record<string, unknown>>)[0]!;
    expect(conclusion.fact).toBe('name');
    expect(conclusion.value).toBe('Otto Reppot');
    expect(conclusion.surety).toBe('medium');
    expect(conclusion.preferred).toBe(true);
    // Fidelity should include record_landed + field_landed for SEX + field_transformed for NAME.
    expect(fidelity.find((f) => f.category === 'record_landed' && f.original_xref === '@I1@')).toBeDefined();
    expect(fidelity.find((f) => f.category === 'field_landed' && f.gedcom_path?.includes('SEX'))).toBeDefined();
    expect(fidelity.find((f) => f.category === 'field_transformed' && f.gedcom_path?.includes('NAME'))).toBeDefined();
  });

  it('creates a Place entity for an inline PLAC and references it on the Conclusion', async () => {
    const { records } = await lexFromString(
      [
        '0 @I1@ INDI',
        '1 NAME Otto /Reppot/',
        '1 BIRT',
        '2 DATE 14 NOV 1857',
        '2 PLAC Köln',
        '0 TRLR',
        '',
      ].join('\n'),
    );
    const { entities } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    const persons = entities.filter((e) => e.type === 'person');
    const places = entities.filter((e) => e.type === 'place');
    expect(persons).toHaveLength(1);
    expect(places).toHaveLength(1);
    expect(places[0]!.file.frontmatter.display_name).toBe('Köln');
    const conclusions = persons[0]!.file.frontmatter.conclusions as Array<Record<string, unknown>>;
    const birthConclusion = conclusions.find((c) => c.fact === 'birth')!;
    expect(birthConclusion).toBeDefined();
    const value = birthConclusion.value as Record<string, unknown>;
    expect(value.date).toBe('14 NOV 1857');
    expect(value.place_ref).toMatch(/^PL-/);
    expect(value.place_ref).toBe(places[0]!.file.frontmatter.id);
  });

  it('deduplicates Place entities by literal name', async () => {
    const { records } = await lexFromString(
      [
        '0 @I1@ INDI',
        '1 NAME Otto /Reppot/',
        '1 BIRT',
        '2 PLAC Köln',
        '1 DEAT',
        '2 PLAC Köln',
        '0 TRLR',
        '',
      ].join('\n'),
    );
    const { entities } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    expect(entities.filter((e) => e.type === 'place')).toHaveLength(1);
  });

  it('maps a SOUR record to a Source with title/author and preserves ancestry_source_id', async () => {
    const { records } = await lexFromString(
      [
        '0 @S1@ SOUR',
        '1 TITL 1900 US Federal Census',
        '1 AUTH United States Census Bureau',
        '1 NOTE Population schedule, 12th decennial enumeration.',
        '0 TRLR',
        '',
      ].join('\n'),
    );
    const { entities } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    const sources = entities.filter((e) => e.type === 'source');
    expect(sources).toHaveLength(1);
    expect(sources[0]!.file.frontmatter.ancestry_source_id).toBe('@S1@');
    expect(sources[0]!.file.frontmatter.title).toBe('1900 US Federal Census');
    expect(sources[0]!.file.frontmatter.author).toBe('United States Census Bureau');
    expect(sources[0]!.file.body).toContain('Population schedule');
  });

  it('maps OBJE with HTTP URL to external_image_url and records photo_url', async () => {
    const { records } = await lexFromString(
      [
        '0 @S1@ SOUR',
        '1 TITL Photo',
        '1 OBJE',
        '2 FILE https://www.example.com/img/photo.jpg',
        '0 TRLR',
        '',
      ].join('\n'),
    );
    const { entities, fidelity } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    const source = entities.find((e) => e.type === 'source')!;
    expect(source.file.frontmatter.external_image_url).toBe('https://www.example.com/img/photo.jpg');
    expect(fidelity.find((f) => f.category === 'photo_url')).toBeDefined();
  });

  it('records photo_embedded for non-URL OBJE FILE references', async () => {
    const { records } = await lexFromString(
      [
        '0 @S1@ SOUR',
        '1 TITL Photo',
        '1 OBJE',
        '2 FILE ./media/photo.jpg',
        '0 TRLR',
        '',
      ].join('\n'),
    );
    const { fidelity } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    expect(fidelity.find((f) => f.category === 'photo_embedded')).toBeDefined();
  });

  it('decomposes a FAM into spouse + parent + child relations on the relevant Persons', async () => {
    const ged = [
      '0 @I1@ INDI',
      '1 NAME Otto /Reppot/',
      '1 SEX M',
      '0 @I2@ INDI',
      '1 NAME Maria /Schmidt/',
      '1 SEX F',
      '0 @I3@ INDI',
      '1 NAME Hans /Reppot/',
      '1 SEX M',
      '0 @F1@ FAM',
      '1 HUSB @I1@',
      '1 WIFE @I2@',
      '1 CHIL @I3@',
      '0 TRLR',
      '',
    ].join('\n');
    const { records } = await lexFromString(ged);
    const { entities, fidelity } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    const persons = entities.filter((e) => e.type === 'person');
    const byXref = new Map(persons.map((p) => [p.file.frontmatter.ancestry_record_id as string, p]));
    const otto = byXref.get('@I1@')!;
    const maria = byXref.get('@I2@')!;
    const hans = byXref.get('@I3@')!;
    const rel = (p: typeof otto): Array<Record<string, unknown>> =>
      (p.file.frontmatter.relations as Array<Record<string, unknown>>) ?? [];

    expect(rel(otto).find((r) => r.kind === 'spouse' && r.other_id === maria.file.frontmatter.id)).toBeDefined();
    expect(rel(maria).find((r) => r.kind === 'spouse' && r.other_id === otto.file.frontmatter.id)).toBeDefined();
    expect(rel(otto).find((r) => r.kind === 'child' && r.other_id === hans.file.frontmatter.id)).toBeDefined();
    expect(rel(maria).find((r) => r.kind === 'child' && r.other_id === hans.file.frontmatter.id)).toBeDefined();
    expect(rel(hans).find((r) => r.kind === 'parent' && r.other_id === otto.file.frontmatter.id)).toBeDefined();
    expect(rel(hans).find((r) => r.kind === 'parent' && r.other_id === maria.file.frontmatter.id)).toBeDefined();

    // Tag the family members for re-reconciliation.
    expect((otto.file.frontmatter.tags as string[]).includes('ancestry-family:@F1@')).toBe(true);
    expect((maria.file.frontmatter.tags as string[]).includes('ancestry-family:@F1@')).toBe(true);
    expect((hans.file.frontmatter.tags as string[]).includes('ancestry-family:@F1@')).toBe(true);

    expect(fidelity.find((f) => f.category === 'field_transformed' && f.gedcom_path?.includes('HUSB'))).toBeDefined();
  });

  it('records field_dropped for unhandled INDI sub-tags', async () => {
    const { records } = await lexFromString(
      [
        '0 @I1@ INDI',
        '1 NAME Otto /Reppot/',
        '1 _MTTAG vendor-specific value',
        '0 TRLR',
        '',
      ].join('\n'),
    );
    const { fidelity } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    const dropped = fidelity.find((f) => f.category === 'field_dropped' && f.gedcom_path?.includes('_MTTAG'));
    expect(dropped).toBeDefined();
  });

  it('records encoding_warning when CHAR is not UTF-8', async () => {
    const { records } = await lexFromString(
      ['0 HEAD', '1 CHAR ANSEL', '0 TRLR', ''].join('\n'),
    );
    const { fidelity } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    expect(fidelity.find((f) => f.category === 'encoding_warning')).toBeDefined();
  });

  it('lands a Source stub with source_stripped when SOUR has no recognized fields', async () => {
    const { records } = await lexFromString(['0 @S1@ SOUR', '0 TRLR', ''].join('\n'));
    const { entities, fidelity } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    const source = entities.find((e) => e.type === 'source')!;
    expect(source.file.frontmatter.title).toMatch(/^Stub source/);
    expect(fidelity.find((f) => f.category === 'source_stripped')).toBeDefined();
  });

  it('preserves the original Ancestry IDs on Person and Source verbatim', async () => {
    const { records } = await lexFromString(
      [
        '0 @I1234@ INDI',
        '1 NAME Otto /Reppot/',
        '0 @S5678@ SOUR',
        '1 TITL Some Source',
        '0 TRLR',
        '',
      ].join('\n'),
    );
    const { entities } = mapRecordsToEntities(records, {
      nowIso: NOW,
      sourceFileName: 'fixture.ged',
    });
    const person = entities.find((e) => e.type === 'person')!;
    const source = entities.find((e) => e.type === 'source')!;
    expect(person.file.frontmatter.ancestry_record_id).toBe('@I1234@');
    expect(source.file.frontmatter.ancestry_source_id).toBe('@S5678@');
  });
});
