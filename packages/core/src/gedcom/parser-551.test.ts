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
  readEntity,
  SchemaValidator,
} from '../index.js';
import { parseGedcomFile } from './parser-551.js';

const NOW = '2026-05-11T07:00:00.000Z';
const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

const SAMPLE_GEDCOM = [
  '0 HEAD',
  '1 CHAR UTF-8',
  '1 SOUR ANCESTRY.COM',
  '0 @I1@ INDI',
  '1 NAME Otto /Reppot/',
  '1 SEX M',
  '1 BIRT',
  '2 DATE 14 NOV 1857',
  '2 PLAC Köln',
  '0 @I2@ INDI',
  '1 NAME Maria /Schmidt/',
  '1 SEX F',
  '0 @I3@ INDI',
  '1 NAME Hans /Reppot/',
  '0 @S1@ SOUR',
  '1 TITL 1900 Census',
  '1 AUTH Census Bureau',
  '0 @F1@ FAM',
  '1 HUSB @I1@',
  '1 WIFE @I2@',
  '1 CHIL @I3@',
  '0 TRLR',
  '',
].join('\n');

describe('parseGedcomFile (orchestrator)', () => {
  let dataRoot: string;
  let gedFile: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ged-orch-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
    gedFile = path.join(dataRoot, 'fixture.ged');
    await writeFile(gedFile, SAMPLE_GEDCOM, 'utf8');
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('imports a complete GEDCOM file into a single atomic commit', async () => {
    const requestId = newRequestId();
    const result = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId,
      identity: TEST_IDENTITY,
      now: () => NOW,
    });

    expect(result.ok).toBe(true);
    // 3 persons + 1 source + 1 place (Köln).
    expect(result.entitiesCreated).toBe(5);
    expect(result.commitSha).toMatch(/^[0-9a-f]{7,}/);
    expect(result.fidelityReportPath).toMatch(
      /^reports\/gedcom-import-2026-05-11T07-00-00-000Z\.md$/,
    );

    // Single git commit containing all the new files.
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(1);
    expect(log[0]!.subject).toMatch(/^import_gedcom_551\(reports\): Import fixture\.ged/);
    expect(log[0]!.parsedMeta.requestId).toBe(requestId);
    expect(log[0]!.parsedMeta.provenance).toBe('human');

    // The fidelity report exists on disk.
    const reportContent = await readFile(
      path.join(dataRoot, result.fidelityReportPath),
      'utf8',
    );
    expect(reportContent).toContain('# GEDCOM 5.5.1 Import Fidelity Report');
    expect(reportContent).toContain('@I1@');
    expect(reportContent).toContain('Records Landed');
  });

  it('preserves ancestry_record_id verbatim (with @-markers) on every imported Person', async () => {
    const result = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => NOW,
    });
    expect(result.ok).toBe(true);

    // Walk the people/ directory and parse each frontmatter.
    const { readdir } = await import('node:fs/promises');
    const personFiles = await readdir(path.join(dataRoot, 'people'));
    const ancestryIds: string[] = [];
    for (const f of personFiles) {
      const content = await readFile(path.join(dataRoot, 'people', f), 'utf8');
      const { frontmatter } = parseFrontmatter(content);
      if (typeof frontmatter.ancestry_record_id === 'string') {
        ancestryIds.push(frontmatter.ancestry_record_id);
      }
    }
    expect(ancestryIds.sort()).toEqual(['@I1@', '@I2@', '@I3@']);
  });

  it('writes a fidelity report that the user can audit', async () => {
    const result = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => NOW,
    });
    const reportContent = await readFile(
      path.join(dataRoot, result.fidelityReportPath),
      'utf8',
    );
    // Records-landed section should reference each imported entity.
    expect(reportContent).toContain('## Records Landed');
    expect(reportContent).toContain('@I1@');
    expect(reportContent).toContain('@S1@');
    expect(reportContent).toContain('@F1@');
    // Source header SOUR (Ancestry.com) appears as field_landed.
    expect(reportContent).toContain('Originating software');
  });

  it('idempotency: re-running with the same requestId returns the original result without re-applying', async () => {
    const requestId = newRequestId();
    const first = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId,
      identity: TEST_IDENTITY,
      now: () => NOW,
    });
    const second = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId, // same!
      identity: TEST_IDENTITY,
      now: () => NOW,
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(second.replayed).toBe(true);
    expect(second.commitSha).toBe(first.commitSha);

    // Still exactly one commit.
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(1);
  });

  it('records parse errors in the fidelity report without aborting the import', async () => {
    const malformed = ['0 HEAD', 'GARBAGE LINE', '0 @I1@ INDI', '1 NAME Otto /Reppot/', '0 TRLR', ''].join('\n');
    await writeFile(gedFile, malformed, 'utf8');
    const result = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => NOW,
    });
    expect(result.ok).toBe(true);
    const reportContent = await readFile(
      path.join(dataRoot, result.fidelityReportPath),
      'utf8',
    );
    expect(reportContent).toContain('Parse Errors');
    expect(reportContent).toContain('line 2');
  });

  it('imported Person entities are readable via readEntity (round-trip via canonical-store)', async () => {
    const result = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => NOW,
    });
    expect(result.ok).toBe(true);
    // Find the person file for @I1@ Otto.
    const { readdir } = await import('node:fs/promises');
    const files = await readdir(path.join(dataRoot, 'people'));
    let found = false;
    for (const f of files) {
      const id = f.replace(/\.md$/, '');
      const file = await readEntity(dataRoot, 'person', id);
      if (file.frontmatter.ancestry_record_id === '@I1@') {
        expect(file.frontmatter.display_name).toBe('Reppot, Otto');
        expect(file.frontmatter.sex).toBe('male');
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
  });
});
