/**
 * GEDCOM round-trip integration test.
 *
 * Verifies the full v0.1 Path A flow against a real ephemeral git repo:
 *   1. Import a synthetic GEDCOM 5.5.1 file via parseGedcomFile().
 *   2. Verify ancestry_record_id preserved on every Person.
 *   3. Verify FAM → relations[] decomposition (spouse, parent, child).
 *   4. Verify the fidelity report exists in the same git commit as the
 *      imported entities.
 *   5. Export the canonical store as GEDCOM 7 via emitGedcom7().
 *   6. Verify the exported file is structurally valid (HEAD/TRLR + records).
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  gitInit,
  gitLog,
  IndexDatabase,
  initializeDataRepo,
  newRequestId,
  parseFrontmatter,
  SchemaValidator,
} from '../index.js';
import { git } from '../git/exec.js';
import { emitGedcom7 } from './emitter-7.js';
import { parseGedcomFile } from './parser-551.js';

const NOW = '2026-05-11T07:00:00.000Z';
const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

const ROUND_TRIP_FIXTURE = [
  '0 HEAD',
  '1 CHAR UTF-8',
  '1 SOUR ANCESTRY.COM',
  '2 VERS Pro',
  '0 @I1@ INDI',
  '1 NAME Otto /Reppot/',
  '1 SEX M',
  '1 BIRT',
  '2 DATE 14 NOV 1857',
  '2 PLAC Köln',
  '1 DEAT',
  '2 DATE 1908',
  '0 @I2@ INDI',
  '1 NAME Maria /Schmidt/',
  '1 SEX F',
  '1 BIRT',
  '2 DATE 1860',
  '0 @I3@ INDI',
  '1 NAME Hans /Reppot/',
  '1 SEX M',
  '0 @S1@ SOUR',
  '1 TITL 1900 US Federal Census',
  '1 AUTH United States Census Bureau',
  '0 @F1@ FAM',
  '1 HUSB @I1@',
  '1 WIFE @I2@',
  '1 CHIL @I3@',
  '0 TRLR',
  '',
].join('\n');

describe('GEDCOM round-trip (parse → emit) integration', () => {
  let dataRoot: string;
  let gedFile: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ged-rt-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
    gedFile = path.join(dataRoot, 'family.ged');
    await writeFile(gedFile, ROUND_TRIP_FIXTURE, 'utf8');
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('imports → verifies ancestry IDs + FAM relations → re-emits GEDCOM 7 in one round-trip', async () => {
    // === Phase 1: import ===
    const importRequestId = newRequestId();
    const importResult = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: importRequestId,
      identity: TEST_IDENTITY,
      now: () => NOW,
    });
    expect(importResult.ok).toBe(true);
    expect(importResult.commitSha).toBeDefined();

    // === Phase 2: ancestry_record_id preserved verbatim on every Person ===
    const { readdir } = await import('node:fs/promises');
    const personFiles = await readdir(path.join(dataRoot, 'people'));
    expect(personFiles).toHaveLength(3);
    const personFrontmatter = await Promise.all(
      personFiles.map(async (f) => {
        const content = await readFile(path.join(dataRoot, 'people', f), 'utf8');
        return parseFrontmatter(content).frontmatter;
      }),
    );
    const ancestryIds = personFrontmatter
      .map((fm) => fm.ancestry_record_id as string)
      .sort();
    expect(ancestryIds).toEqual(['@I1@', '@I2@', '@I3@']);

    // === Phase 3: FAM decomposed into spouse + parent + child relations ===
    const otto = personFrontmatter.find((fm) => fm.ancestry_record_id === '@I1@')!;
    const maria = personFrontmatter.find((fm) => fm.ancestry_record_id === '@I2@')!;
    const hans = personFrontmatter.find((fm) => fm.ancestry_record_id === '@I3@')!;

    const ottoRel = otto.relations as Array<Record<string, unknown>>;
    const mariaRel = maria.relations as Array<Record<string, unknown>>;
    const hansRel = hans.relations as Array<Record<string, unknown>>;

    expect(ottoRel.find((r) => r.kind === 'spouse' && r.other_id === maria.id)).toBeDefined();
    expect(mariaRel.find((r) => r.kind === 'spouse' && r.other_id === otto.id)).toBeDefined();
    expect(ottoRel.find((r) => r.kind === 'child' && r.other_id === hans.id)).toBeDefined();
    expect(mariaRel.find((r) => r.kind === 'child' && r.other_id === hans.id)).toBeDefined();
    expect(hansRel.find((r) => r.kind === 'parent' && r.other_id === otto.id)).toBeDefined();
    expect(hansRel.find((r) => r.kind === 'parent' && r.other_id === maria.id)).toBeDefined();

    // === Phase 4: fidelity report present in the SAME commit as entities ===
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(1);
    expect(log[0]!.parsedMeta.requestId).toBe(importRequestId);

    // Use git show --name-only to list the files committed in HEAD.
    const filesInCommit = (await git(dataRoot, ['show', '--name-only', '--format=', 'HEAD']))
      .split('\n')
      .filter(Boolean);
    expect(filesInCommit.some((f) => f === importResult.fidelityReportPath)).toBe(true);
    expect(filesInCommit.some((f) => f.startsWith('people/'))).toBe(true);
    expect(filesInCommit.some((f) => f.startsWith('sources/'))).toBe(true);

    // The fidelity report has structure.
    const reportContent = await readFile(
      path.join(dataRoot, importResult.fidelityReportPath),
      'utf8',
    );
    expect(reportContent).toContain('# GEDCOM 5.5.1 Import Fidelity Report');
    expect(reportContent).toContain('@I1@');
    expect(reportContent).toContain('@F1@');

    // === Phase 5: emit GEDCOM 7 ===
    const emitResult = await emitGedcom7({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => '2026-05-11T07:05:00.000Z',
    });
    expect(emitResult.ok).toBe(true);

    // === Phase 6: emitted file is structurally valid ===
    const gedcom7 = emitResult.gedcom;
    expect(gedcom7).toMatch(/^0 HEAD\n/);
    expect(gedcom7).toContain('2 VERS 7.0');
    expect(gedcom7).toContain('0 TRLR');
    const indiCount = gedcom7.split('\n').filter((l) => / INDI$/.test(l)).length;
    expect(indiCount).toBe(3);
    const sourCount = gedcom7.split('\n').filter((l) => / SOUR$/.test(l)).length;
    // 1 SOUR record at level 0 from imported Source + 1 SOUR line in HEAD (level 1)
    // for ancestry_manager software — our level-0 count should be exactly 1 SOUR.
    expect(sourCount).toBe(1);

    // === Phase 7: each export commit is its own atomic boundary ===
    const log2 = await gitLog(dataRoot);
    expect(log2).toHaveLength(2);
    expect(log2[0]!.subject).toMatch(/^export_gedcom_7\(reports\):/);
    expect(log2[1]!.subject).toMatch(/^import_gedcom_551\(reports\):/);
  });

  it('schema-validates every imported Person and Source via withTransaction', async () => {
    const result = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => NOW,
    });
    // If any entity failed schema validation, withTransaction would have
    // rolled back and ok would be false.
    expect(result.ok).toBe(true);
    expect(result.errors).toBeUndefined();
  });
});
