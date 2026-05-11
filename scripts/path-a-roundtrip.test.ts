import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  generateSyntheticGedcom,
  gitInit,
  initializeDataRepo,
} from '@ancestry-manager/core';
import { runPathA } from './path-a-roundtrip.js';

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

describe('path-a-roundtrip integration', () => {
  let dataRepoRoot: string;
  let gedcomFile: string;
  let logs: string[];
  let errs: string[];
  let nowCounter: number;

  beforeEach(async () => {
    dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-path-a-'));
    await initializeDataRepo(dataRepoRoot);
    await gitInit(dataRepoRoot);
    gedcomFile = path.join(dataRepoRoot, 'fixture.ged');
    const ged = generateSyntheticGedcom({ personCount: 10 });
    await writeFile(gedcomFile, ged, 'utf8');
    logs = [];
    errs = [];
    nowCounter = 0;
  });

  afterEach(async () => {
    await rm(dataRepoRoot, { recursive: true, force: true });
  });

  it('round-trips a synthetic 10-person GEDCOM and writes a roundtrip report', async () => {
    const result = await runPathA({
      gedcomFilePath: gedcomFile,
      dataRepoRoot,
      identity: TEST_IDENTITY,
      now: () => {
        nowCounter += 1;
        const ms = String(nowCounter).padStart(3, '0');
        return `2026-05-11T12:00:00.${ms}Z`;
      },
      log: (line) => logs.push(line),
      err: (line) => errs.push(line),
    });

    expect(result.exit).toBe(0);
    expect(result.classification).toBe('pass');
    expect(result.importEntities).toBeGreaterThan(0);
    expect(result.exportEntities).toBeGreaterThan(0);
    expect(errs).toEqual([]);

    // Final summary line follows the AC1-prescribed format.
    const summaryLine = logs.find((l) => l.startsWith('path-a: ') && l.includes('material loss'));
    expect(summaryLine).toBeDefined();
    expect(summaryLine).toMatch(/^path-a: \d+ entities; \d+(\.\d+)?% material loss; (PASS|FAIL)$/);

    // Roundtrip report exists at the expected path.
    const reportAbs = path.join(dataRepoRoot, result.roundtripReportPath);
    const reportContent = await readFile(reportAbs, 'utf8');
    expect(reportContent).toContain('# GEDCOM Roundtrip Fidelity Report');
    expect(reportContent).toContain('## Import (GEDCOM 5.5.1 → canonical)');
    expect(reportContent).toContain('## Export (canonical → GEDCOM 7)');
    expect(reportContent).toContain('## Roundtrip Summary by Original Ancestry Record');
  });

  it('returns exit 1 when the GEDCOM file does not exist', async () => {
    const result = await runPathA({
      gedcomFilePath: path.join(dataRepoRoot, 'nonexistent.ged'),
      dataRepoRoot,
      identity: TEST_IDENTITY,
      log: (line) => logs.push(line),
      err: (line) => errs.push(line),
    });
    expect(result.exit).toBe(1);
    expect(errs.some((e) => e.includes('GEDCOM file not found'))).toBe(true);
  });
});
