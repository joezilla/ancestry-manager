/**
 * NFR27 / Story 7.7 AC5 — GEDCOM 7 export wall-clock budget.
 *
 * Story 7.7 AC5 budget: a 5,000-entity canonical store exports as GEDCOM 7
 * in under 2 minutes (120s). This bench seeds the store by importing a
 * 5,000-person synthetic GEDCOM (warm-up; not timed), then times one
 * `emitGedcom7()` call and asserts wall-clock < 120s.
 *
 * Skipped by default so `pnpm test` stays fast. Runnable via:
 *   SKIP_BENCH=0 pnpm --filter @ancestry-manager/core test emitter-7.bench
 *
 * Single-threaded (real filesystem I/O); do NOT use `it.concurrent`.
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
import { emitGedcom7 } from './emitter-7.js';
import { parseGedcomFile } from './parser-551.js';
import { generateSyntheticGedcom } from './bench-fixtures.js';

const RUN_BENCH = process.env.SKIP_BENCH === '0';
const TEST_IDENTITY = { name: 'Bench User', email: 'bench@example.com' };

describe.skipIf(!RUN_BENCH)('emitGedcom7 NFR27/AC5 benchmark (gated by SKIP_BENCH=0)', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ged-emit-bench-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('exports a 5,000-person canonical store in under 120 seconds (AC5)', async () => {
    const personCount = 5_000;
    const ged = generateSyntheticGedcom({ personCount });
    const gedFile = path.join(dataRoot, 'seed.ged');
    await writeFile(gedFile, ged, 'utf8');

    // Warm-up: seed the canonical store via import. Not counted in the budget.
    const importResult = await parseGedcomFile({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      gedcomFilePath: gedFile,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
    });
    expect(importResult.ok).toBe(true);

    const start = performance.now();
    const result = await emitGedcom7({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      requestId: newRequestId(),
      identity: TEST_IDENTITY,
    });
    const wallMs = performance.now() - start;

    expect(result.ok).toBe(true);
    expect(wallMs).toBeLessThan(120_000);

    // Surface throughput for human inspection. Sum all five entity types
    // so the rate isn't biased by ignoring artifacts/places/events.
    const totalEntities =
      result.entityCounts.persons +
      result.entityCounts.sources +
      result.entityCounts.artifacts +
      result.entityCounts.places +
      result.entityCounts.events;
    // eslint-disable-next-line no-console
    console.log(
      `[bench] exported ${result.entityCounts.persons} persons + ${result.entityCounts.sources} sources ` +
        `+ ${result.entityCounts.artifacts} artifacts + ${result.entityCounts.places} places ` +
        `+ ${result.entityCounts.events} events ` +
        `in ${(wallMs / 1000).toFixed(2)}s (${(totalEntities / (wallMs / 1000)).toFixed(0)} entities/sec)`,
    );
  }, 600_000);
});
