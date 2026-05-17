import { describe, expect, it } from 'vitest';
import { createConclusionOperation } from './create-conclusion.js';
import type { OperationExecutionCtx } from './types.js';

/**
 * Story 12.4 Task 6 — boundary-validation tests on parseArgs for
 * create_conclusion. Apply-time surety-divergence enforcement and
 * preferred-flip live in the integration test (12-4-integration.test.ts).
 */

const REQ_ID = '01HXTEST00000000000000000000';
const VALID_PERSON_ID = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';

function parseArgs(args: unknown) {
  return createConclusionOperation.parseArgs(args, REQ_ID);
}

function isProblem(r: unknown): r is { status: number; detail: string } {
  return typeof r === 'object' && r !== null && 'status' in r && 'detail' in r;
}

function mockEctx(): OperationExecutionCtx {
  return {
    ctx: { now: () => '2026-05-16T12:00:00.000Z' } as unknown as OperationExecutionCtx['ctx'],
    requestId: REQ_ID,
    provenance: { kind: 'agent', model: 'test', version: '1', prompt_template_id: 'test-v1' },
    batchId: 'test-batch',
  };
}

describe('create_conclusion.parseArgs', () => {
  it('accepts a minimal valid conclusion: target/fact/value/surety (low surety, no evidence)', () => {
    // Review patch (H10): unevidenced surety must be < 'high' to skip the
    // reasoning requirement. Test the minimal-no-reasoning path with
    // surety 'medium'.
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'medium',
    });
    expect(isProblem(r)).toBe(false);
  });

  it('accepts surety:high with no evidence when reasoning is provided', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'high',
      reasoning: 'Confirmed by gravestone inspection.',
    });
    expect(isProblem(r)).toBe(false);
  });

  it('accepts a string value (name fact)', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'name',
      value: 'Otto Reppot',
      surety: 'certain',
      reasoning: 'Birth record states this name verbatim.',
    });
    expect(isProblem(r)).toBe(false);
  });

  it('accepts all optional fields together', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'high',
      evidence_refs: ['S-01HX5K3J9P0E2VKQ8M2NWNZA0X#EV-01HX5K3J9P0E2VKQ8M2NWNZA0Y'],
      reasoning: 'Per parish entry.',
      qualifiers: { start_time: '1857-03', end_time: '1857-04' },
      preferred: true,
    });
    expect(isProblem(r)).toBe(false);
  });

  it('rejects missing target_entity', () => {
    const r = parseArgs({ fact: 'born', value: 'x', surety: 'high' });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects target_entity with wrong prefix', () => {
    const r = parseArgs({
      target_entity: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      fact: 'born',
      value: 'x',
      surety: 'high',
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects empty fact', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: '   ',
      value: 'x',
      surety: 'high',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('fact');
  });

  it('rejects missing value', () => {
    const r = parseArgs({ target_entity: VALID_PERSON_ID, fact: 'born', surety: 'high' });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('value');
  });

  it('rejects surety outside the enum', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: 'x',
      surety: 'maybe',
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects evidence_refs that do not match S-#EV- shape', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'high',
      reasoning: 'Provided to test evidence_refs validation path.',
      evidence_refs: ['not-a-ref'],
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('evidence_refs');
  });

  it('rejects qualifiers with unexpected keys', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'medium',
      qualifiers: { start_time: 'x', reason: 'bad' },
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects reasoning longer than 10,000 chars', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'medium',
      reasoning: 'a'.repeat(10_001),
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects extra top-level properties', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'medium',
      sneaky: true,
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('sneaky');
  });

  // ─── Review patches (H9, H10, MED) — new validation paths ───

  it('rejects empty/whitespace-only reasoning at the boundary (review patch LOW)', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'medium',
      reasoning: '   ',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('reasoning');
  });

  it('H10: rejects surety:high with no evidence_refs and no reasoning', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'high',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('reasoning is required');
  });

  it('H10: rejects surety:certain with no evidence_refs and no reasoning', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'name',
      value: 'Otto',
      surety: 'certain',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('reasoning is required');
  });

  it('H10: accepts surety:medium with no evidence and no reasoning', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'medium',
    });
    expect(isProblem(r)).toBe(false);
  });

  it('H9: rejects non-DateValue value for fact:born', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: '1857-03-15', // string, not DateValue object
      surety: 'medium',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('DateValue');
  });

  it('H9: rejects DateValue with inverted between range', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'between', from: '1900', to: '1800' },
      surety: 'medium',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('between');
  });

  it('H9: rejects empty string for fact:name', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'name',
      value: '   ',
      surety: 'medium',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('name');
  });

  it('H9: accepts freeform value object for fact:event (other facts pass through)', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'event',
      value: { description: 'attended naturalization ceremony', location: 'Cologne' },
      surety: 'medium',
    });
    expect(isProblem(r)).toBe(false);
  });

  it('MED: rejects qualifiers with inverted time range', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'occupation',
      value: { description: 'baker' },
      surety: 'medium',
      qualifiers: { start_time: '1900', end_time: '1850' },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('end_time');
  });

  it('MED: rejects evidence_refs over 100 entries cap', () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'medium',
      evidence_refs: Array.from(
        { length: 101 },
        () => 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X#EV-01HX5K3J9P0E2VKQ8M2NWNZA0Y',
      ),
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('100 entries');
  });
});

describe('create_conclusion.buildPayload', () => {
  it('mints a fresh CO-<ULID> conclusion_id', () => {
    const p = createConclusionOperation.buildPayload(
      {
        target_entity: VALID_PERSON_ID,
        fact: 'born',
        value: { precision: 'exact', value: '1857-03-15' },
        surety: 'medium',
      },
      mockEctx(),
    );
    expect(p.conclusion_id).toMatch(/^CO-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('defaults evidence_refs to [] and preferred to false', () => {
    const p = createConclusionOperation.buildPayload(
      {
        target_entity: VALID_PERSON_ID,
        fact: 'born',
        value: { precision: 'exact', value: '1857-03-15' },
        surety: 'medium',
      },
      mockEctx(),
    );
    expect(p.evidence_refs).toEqual([]);
    expect(p.preferred).toBe(false);
  });
});
