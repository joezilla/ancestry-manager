/**
 * NFR5 benchmark — GEDCOM 5.5.1 import wall-clock budget.
 *
 * NFR5: import of a representative ~5,000-entity Ancestry export completes
 * within 5 minutes (≤ 300 seconds).
 *
 * This bench imports a 1,000-Person synthetic fixture and extrapolates
 * linearly to 5,000 entities. The asserted ceiling is generous (60 s for
 * 1,000 entities = 5 min for 5,000) — the goal is to catch order-of-magnitude
 * regressions, not to micro-optimize.
 *
 * The bench is skipped by default. Run with:
 *   RUN_BENCH=1 pnpm --filter @ancestry-manager/core test parser-551.bench
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
import { parseGedcomFile } from './parser-551.js';
import { generateSyntheticGedcom } from './bench-fixtures.js';

const RUN_BENCH = process.env.RUN_BENCH === '1';
const TEST_IDENTITY = { name: 'Bench User', email: 'bench@example.com' };

describe.skipIf(!RUN_BENCH)('parseGedcomFile NFR5 benchmark (gated by RUN_BENCH=1)', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ged-bench-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('imports a 1,000-entity fixture within 60 seconds (linear extrapolation → 300s for 5,000)', async () => {
    const personCount = 1_000;
    const ged = generateSyntheticGedcom({ personCount });
    const gedFile = path.join(dataRoot, 'bench.ged');
    await writeFile(gedFile, ged, 'utf8');

    const start = Date.now();
    const result = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
    });
    const elapsedMs = Date.now() - start;
    const elapsedSec = elapsedMs / 1000;

    expect(result.ok).toBe(true);
    // Persons + sources + (unique-name) Places. Place dedup tightens the count
    // but the fixture's place set is small so most are deduplicated.
    expect(result.entitiesCreated).toBeGreaterThanOrEqual(personCount);

    // NFR5 ceiling for 1,000 entities, extrapolated to 5,000.
    expect(elapsedSec).toBeLessThan(60);

    // Surface the throughput for human inspection.
    // eslint-disable-next-line no-console
    console.log(
      `[bench] imported ${result.entitiesCreated} entities in ${elapsedSec.toFixed(2)}s ` +
        `(${(result.entitiesCreated / elapsedSec).toFixed(0)} entities/sec) — ` +
        `5,000-entity extrapolation: ${((elapsedSec * 5000) / result.entitiesCreated).toFixed(1)}s`,
    );
  }, 120_000);
});
