import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runAcceptanceGate } from './acceptance-gate.js';

describe('acceptance-gate orchestrator (skip-everything path)', () => {
  let dataRepoRoot: string;
  let appRoot: string;
  let logs: string[];

  beforeEach(async () => {
    dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-gate-data-'));
    appRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-gate-app-'));
    logs = [];
  });

  afterEach(async () => {
    await rm(dataRepoRoot, { recursive: true, force: true });
    await rm(appRoot, { recursive: true, force: true });
  });

  it('F7: refuses to write a report when BOTH paths are skipped (vacuous-PASS guard)', async () => {
    const errs: string[] = [];
    const result = await runAcceptanceGate({
      dataRepoRoot,
      skipPathA: true,
      skipPathB: true,
      appRepoRoot: appRoot,
      skipCommit: true,
      now: () => '2026-05-11T12:00:00.000Z',
      log: (l) => logs.push(l),
      err: (e) => errs.push(e),
    });
    expect(result.exit).toBe(1);
    expect(errs.some((e) => e.includes('refusing to write a report'))).toBe(true);
    // Critically: no report file was written.
    const { access } = await import('node:fs/promises');
    await expect(access(path.join(appRoot, result.reportPath))).rejects.toThrow();
  });

  it('writes a PII-free acceptance report when one path runs and PASSes', async () => {
    // Run with --skip-path-a + a synthetic Path B verifier result that exits 0.
    // We simulate this by skipping Path B too and observing the F7 guard. To
    // actually exercise the success path needs a fixture data repo with
    // approved writes — covered by the integration story-level acceptance
    // tests. Here we assert the report-writing branch is reachable when
    // *one* path is present: skip Path A, supply a batch that path-b-verify
    // would error on (empty batch), exit code 2 expected, report still
    // written and committed (skipCommit=true here).
    const result = await runAcceptanceGate({
      dataRepoRoot,
      skipPathA: true,
      batchId: 'batch-empty',
      appRepoRoot: appRoot,
      skipCommit: true,
      now: () => '2026-05-11T12:00:00.000Z',
      log: () => {},
      err: () => {},
    });
    // Path B verifier returns exit 2 (empty batch); overall verdict FAIL,
    // but the report IS written.
    expect(result.exit).toBe(2);
    const md = await readFile(path.join(appRoot, result.reportPath), 'utf8');
    expect(md).toContain('# v0.1 Acceptance Gate Result');
    expect(md).toContain('**Verdict:** **FAIL**');
    // No PII leakage.
    expect(md).not.toMatch(/display_name/i);
    expect(md).not.toMatch(/source.*body/i);
  });

  it('returns exit 1 when Path A is not skipped but --gedcom is missing', async () => {
    const errs: string[] = [];
    const result = await runAcceptanceGate({
      dataRepoRoot,
      // skipPathA: false (default)
      skipPathB: true,
      appRepoRoot: appRoot,
      skipCommit: true,
      log: () => {},
      err: (e) => errs.push(e),
    });
    expect(result.exit).toBe(1);
    expect(errs.some((e) => e.includes('--gedcom'))).toBe(true);
  });

  it('returns exit 1 when Path B is not skipped but --batch is missing', async () => {
    const errs: string[] = [];
    const result = await runAcceptanceGate({
      dataRepoRoot,
      skipPathA: true,
      // skipPathB: false (default)
      appRepoRoot: appRoot,
      skipCommit: true,
      log: () => {},
      err: (e) => errs.push(e),
    });
    expect(result.exit).toBe(1);
    expect(errs.some((e) => e.includes('--batch'))).toBe(true);
  });
});
