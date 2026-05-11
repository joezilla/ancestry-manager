import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  gitInit,
  IndexDatabase,
  initializeDataRepo,
  newRequestId,
  SchemaValidator,
} from '../index.js';
import { emitGedcom7 } from './emitter-7.js';
import { parseGedcomFile } from './parser-551.js';

const NOW = '2026-05-11T07:00:00.000Z';
const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

const TINY_TREE = [
  '0 HEAD',
  '1 CHAR UTF-8',
  '0 @I1@ INDI',
  '1 NAME Otto /Reppot/',
  '1 SEX M',
  '1 BIRT',
  '2 DATE 14 NOV 1857',
  '0 @S1@ SOUR',
  '1 TITL 1900 Census',
  '0 TRLR',
  '',
].join('\n');

describe('emitGedcom7', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ged-emit-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('emits a valid HEAD/TRLR for an empty canonical store', async () => {
    const result = await emitGedcom7({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => NOW,
    });
    expect(result.ok).toBe(true);
    expect(result.gedcom).toContain('0 HEAD');
    expect(result.gedcom).toContain('2 VERS 7.0');
    expect(result.gedcom).toContain('1 SOUR ancestry_manager');
    expect(result.gedcom).toContain('0 TRLR');
  });

  it('emits INDI for every Person and SOUR for every Source', async () => {
    // Seed the canonical store via an import.
    const gedFile = path.join(dataRoot, 'in.ged');
    await writeFile(gedFile, TINY_TREE, 'utf8');
    const importResult = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => NOW,
    });
    expect(importResult.ok).toBe(true);

    const result = await emitGedcom7({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => '2026-05-11T07:01:00.000Z',
    });
    expect(result.ok).toBe(true);
    // One INDI record + one SOUR record.
    const indiCount = result.gedcom.split('\n').filter((l) => / INDI$/.test(l)).length;
    const sourCount = result.gedcom.split('\n').filter((l) => / SOUR$/.test(l)).length;
    expect(indiCount).toBe(1);
    expect(sourCount).toBe(1);
    // The INDI record carries NAME and SEX and BIRT.
    expect(result.gedcom).toContain('1 NAME Otto Reppot');
    expect(result.gedcom).toContain('1 SEX M');
    expect(result.gedcom).toContain('1 BIRT');
    expect(result.gedcom).toContain('2 DATE 14 NOV 1857');
    // The SOUR record carries TITL.
    expect(result.gedcom).toContain('1 TITL 1900 Census');
  });

  it('writes the GEDCOM file and a fidelity report committed in one transaction', async () => {
    const gedFile = path.join(dataRoot, 'in.ged');
    await writeFile(gedFile, TINY_TREE, 'utf8');
    await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => NOW,
    });

    const result = await emitGedcom7({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => '2026-05-11T07:01:00.000Z',
    });
    expect(result.ok).toBe(true);
    // Both files should exist on disk under the data repo.
    const gedContent = await readFile(path.join(dataRoot, result.gedcomFilePath), 'utf8');
    expect(gedContent).toContain('0 HEAD');
    expect(gedContent).toContain('0 TRLR');
    const reportContent = await readFile(
      path.join(dataRoot, result.fidelityReportPath),
      'utf8',
    );
    expect(reportContent).toContain('# GEDCOM 7 Export Fidelity Report');
  });

  it('records a field_dropped fidelity entry for any Artifact in the canonical store', async () => {
    // Manually drop an Artifact entity into the store via withTransaction to
    // exercise emitter behavior. We use the canonical-store reader path so we
    // don't have to write a full Artifact entity here; just create a file
    // under artifacts/ that the readEntity helper can parse.
    const { writeEntityFile, newFrontmatterBase, newArtifactId } = await import('../index.js');
    const artifactId = newArtifactId();
    await writeEntityFile(
      dataRoot,
      'artifact',
      artifactId,
      {
        frontmatter: {
          ...newFrontmatterBase({
            id: artifactId,
            type: 'artifact',
            schemaVersion: 1,
            now: NOW,
            by: { kind: 'human' },
          }),
          display_name: 'Test Artifact',
        },
        body: '',
      },
    );

    const result = await emitGedcom7({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => NOW,
    });
    expect(result.ok).toBe(true);
    const reportContent = await readFile(
      path.join(dataRoot, result.fidelityReportPath),
      'utf8',
    );
    expect(reportContent).toContain('Artifact has no GEDCOM 7 representation');
  });

  it('uses GEDCOM 7 xref form @<prefix><ulid>@ (no dash)', async () => {
    const gedFile = path.join(dataRoot, 'in.ged');
    await writeFile(gedFile, TINY_TREE, 'utf8');
    await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => NOW,
    });

    const result = await emitGedcom7({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
      now: () => '2026-05-11T07:01:00.000Z',
    });
    // Xref form looks like @P01HX...@ (P prefix, no dash).
    expect(result.gedcom).toMatch(/0 @P[0-9A-Z]{26}@ INDI/);
    expect(result.gedcom).toMatch(/0 @S[0-9A-Z]{26}@ SOUR/);
  });
});
