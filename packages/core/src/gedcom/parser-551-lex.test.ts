import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  childValue,
  findChild,
  findChildren,
  lexGedcomFile,
  tokenizeLine,
} from './parser-551-lex.js';

describe('tokenizeLine', () => {
  it('parses a simple level-0 record header line', () => {
    const t = tokenizeLine('0 @I1@ INDI', 5);
    expect(t).toEqual({
      lineNumber: 5,
      level: 0,
      xref: '@I1@',
      tag: 'INDI',
      value: '',
    });
  });

  it('parses a tag-with-value line at any level', () => {
    const t = tokenizeLine('1 NAME Otto /Reppot/', 12);
    expect(t).toEqual({
      lineNumber: 12,
      level: 1,
      tag: 'NAME',
      value: 'Otto /Reppot/',
    });
  });

  it('parses a level-2 DATE under an event', () => {
    const t = tokenizeLine('2 DATE 12 MAY 1880', 99);
    expect(t).toMatchObject({ level: 2, tag: 'DATE', value: '12 MAY 1880' });
  });

  it('returns null on a blank line', () => {
    expect(tokenizeLine('', 1)).toBeNull();
    expect(tokenizeLine('   ', 2)).toBeNull();
  });

  it('strips trailing CR from CRLF-terminated lines', () => {
    const t = tokenizeLine('1 NAME Otto\r', 7);
    expect(t).toMatchObject({ tag: 'NAME', value: 'Otto' });
  });

  it('strips a BOM on line 1 only', () => {
    const t = tokenizeLine('﻿0 HEAD', 1);
    expect(t).toMatchObject({ level: 0, tag: 'HEAD' });
    const t2 = tokenizeLine('﻿0 HEAD', 5);
    // On non-first lines, the BOM character makes the line malformed.
    expect(t2 && 'message' in t2).toBe(true);
  });

  it('returns LexError shape for a malformed line', () => {
    const result = tokenizeLine('not a gedcom line', 42);
    expect(result).toMatchObject({
      lineNumber: 42,
      message: expect.stringContaining('malformed'),
    });
  });

  it('preserves the @ wrapper on xref-id', () => {
    const t = tokenizeLine('0 @S5678@ SOUR', 100);
    expect(t).toMatchObject({ xref: '@S5678@', tag: 'SOUR' });
  });
});

describe('lexGedcomFile', () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'gedcom-lex-'));
  });
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  async function writeFixture(name: string, content: string): Promise<string> {
    const p = path.join(tmp, name);
    await writeFile(p, content, 'utf8');
    return p;
  }

  it('parses an empty file as zero records, zero errors', async () => {
    const p = await writeFixture('empty.ged', '');
    const result = await lexGedcomFile(p);
    expect(result.records).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  it('parses a header-only file', async () => {
    const ged = ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8', '0 TRLR', ''].join('\n');
    const p = await writeFixture('header.ged', ged);
    const result = await lexGedcomFile(p);
    expect(result.errors).toEqual([]);
    expect(result.records.map((r) => r.root.tag)).toEqual(['HEAD', 'TRLR']);
    const head = result.records[0]!;
    expect(head.children.map((c) => c.line.tag)).toEqual(['GEDC', 'CHAR']);
    const gedc = head.children[0]!;
    expect(gedc.children.map((c) => c.line.tag)).toEqual(['VERS']);
  });

  it('parses a single INDI with NAME, SEX, BIRT/DATE/PLAC', async () => {
    const ged = [
      '0 HEAD',
      '1 CHAR UTF-8',
      '0 @I1@ INDI',
      '1 NAME Otto /Reppot/',
      '1 SEX M',
      '1 BIRT',
      '2 DATE 14 NOV 1857',
      '2 PLAC Köln, Preußen',
      '0 TRLR',
      '',
    ].join('\n');
    const p = await writeFixture('indi.ged', ged);
    const result = await lexGedcomFile(p);
    expect(result.errors).toEqual([]);
    const indi = result.records.find((r) => r.root.tag === 'INDI')!;
    expect(indi.root.xref).toBe('@I1@');
    expect(childValue(indi, 'SEX')).toBe('M');
    expect(childValue(indi, 'NAME')).toBe('Otto /Reppot/');
    const birt = findChild(indi, 'BIRT')!;
    expect(childValue(birt, 'DATE')).toBe('14 NOV 1857');
    expect(childValue(birt, 'PLAC')).toBe('Köln, Preußen');
  });

  it('handles multiple BIRT/DEAT events on a single INDI', async () => {
    const ged = [
      '0 @I1@ INDI',
      '1 NAME Otto /Reppot/',
      '1 BIRT',
      '2 DATE 1857',
      '1 BIRT',
      '2 DATE 1858',
      '1 DEAT',
      '2 DATE 1908',
      '0 TRLR',
      '',
    ].join('\n');
    const p = await writeFixture('multi.ged', ged);
    const result = await lexGedcomFile(p);
    const indi = result.records.find((r) => r.root.tag === 'INDI')!;
    expect(findChildren(indi, 'BIRT')).toHaveLength(2);
    expect(findChildren(indi, 'DEAT')).toHaveLength(1);
  });

  it('parses a FAM with HUSB/WIFE/CHIL pointers', async () => {
    const ged = [
      '0 @F1@ FAM',
      '1 HUSB @I1@',
      '1 WIFE @I2@',
      '1 CHIL @I3@',
      '1 CHIL @I4@',
      '0 TRLR',
      '',
    ].join('\n');
    const p = await writeFixture('fam.ged', ged);
    const { records, errors } = await lexGedcomFile(p);
    expect(errors).toEqual([]);
    const fam = records.find((r) => r.root.tag === 'FAM')!;
    expect(fam.root.xref).toBe('@F1@');
    expect(childValue(fam, 'HUSB')).toBe('@I1@');
    expect(childValue(fam, 'WIFE')).toBe('@I2@');
    expect(findChildren(fam, 'CHIL').map((c) => c.line.value)).toEqual(['@I3@', '@I4@']);
  });

  it('parses a SOUR with TITL and AUTH', async () => {
    const ged = [
      '0 @S1@ SOUR',
      '1 TITL 1900 US Federal Census',
      '1 AUTH United States Census Bureau',
      '0 TRLR',
      '',
    ].join('\n');
    const p = await writeFixture('sour.ged', ged);
    const { records } = await lexGedcomFile(p);
    const sour = records.find((r) => r.root.tag === 'SOUR')!;
    expect(childValue(sour, 'TITL')).toBe('1900 US Federal Census');
    expect(childValue(sour, 'AUTH')).toBe('United States Census Bureau');
  });

  it('reassembles CONT (newline) and CONC (no separator) continuation lines', async () => {
    const ged = [
      '0 @I1@ INDI',
      '1 NOTE Otto was born in Köln.',
      '2 CONT He later moved to Hamburg.',
      '2 CONC  (per census)',
      '0 TRLR',
      '',
    ].join('\n');
    const p = await writeFixture('cont.ged', ged);
    const { records } = await lexGedcomFile(p);
    const indi = records.find((r) => r.root.tag === 'INDI')!;
    const note = findChild(indi, 'NOTE')!;
    expect(note.line.value).toBe(
      'Otto was born in Köln.\nHe later moved to Hamburg. (per census)',
    );
  });

  it('records malformed lines without aborting the parse', async () => {
    const ged = [
      '0 HEAD',
      'this is not a gedcom line',
      '0 @I1@ INDI',
      '1 NAME Otto /Reppot/',
      '0 TRLR',
      '',
    ].join('\n');
    const p = await writeFixture('mixed.ged', ged);
    const { records, errors } = await lexGedcomFile(p);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.lineNumber).toBe(2);
    // Parse continues — INDI is still captured.
    expect(records.find((r) => r.root.tag === 'INDI')).toBeDefined();
  });

  it('handles CRLF line endings (Windows-origin GEDCOM files)', async () => {
    const ged = ['0 HEAD', '1 CHAR UTF-8', '0 TRLR', ''].join('\r\n');
    const p = await writeFixture('crlf.ged', ged);
    const { records, errors } = await lexGedcomFile(p);
    expect(errors).toEqual([]);
    expect(records.map((r) => r.root.tag)).toEqual(['HEAD', 'TRLR']);
  });

  it('records a CONT with no parent as a parse error (defensive)', async () => {
    // First non-blank line is a CONT — there's no in-construction record yet.
    const ged = ['1 CONT orphan', '0 HEAD', '0 TRLR', ''].join('\n');
    const p = await writeFixture('orphan-cont.ged', ged);
    const { records, errors } = await lexGedcomFile(p);
    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(records.map((r) => r.root.tag)).toEqual(['HEAD', 'TRLR']);
  });
});
