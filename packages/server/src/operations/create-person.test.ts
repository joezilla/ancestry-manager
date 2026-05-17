import { describe, expect, it } from 'vitest';
import { createPersonOperation, type CreatePersonArgs } from './create-person.js';
import type { OperationExecutionCtx } from './types.js';

/**
 * Story 12.4 Task 3 — create_person operation tests.
 *
 * Boundary-validation tests on `parseArgs` + pure-function checks on
 * `buildPayload` (mints fresh person_id, threads provenance).
 * The route-layer round-trip lives in routes/create-person.test.ts and
 * the end-to-end chain is in 12-4-integration.test.ts.
 */

const REQ_ID = '01HXTEST00000000000000000000';

function parseArgs(args: unknown) {
  return createPersonOperation.parseArgs(args, REQ_ID);
}

function isProblem(r: unknown): r is { status: number; detail: string } {
  return typeof r === 'object' && r !== null && 'status' in r && 'detail' in r;
}

function mockEctx(): OperationExecutionCtx {
  return {
    ctx: { now: () => '2026-05-16T12:00:00.000Z' } as unknown as OperationExecutionCtx['ctx'],
    requestId: REQ_ID,
    provenance: {
      kind: 'agent',
      model: 'test',
      version: '1',
      prompt_template_id: 'test-v1',
    },
    batchId: 'test-batch',
  };
}

describe('create_person.parseArgs', () => {
  it('accepts minimal args: only display_name', () => {
    const r = parseArgs({ display_name: 'Reppot, Otto' });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) expect(r.display_name).toBe('Reppot, Otto');
  });

  it('accepts all optional fields', () => {
    const r = parseArgs({
      display_name: 'Reppot, Otto (1857–1908)',
      sex: 'male',
      ancestry_record_id: '@I1234@',
      visibility: 'family_only',
      tags: ['imported-2026'],
      living: false,
    });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) {
      expect(r.sex).toBe('male');
      expect(r.living).toBe(false);
    }
  });

  it('rejects missing display_name', () => {
    const r = parseArgs({ sex: 'male' });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('display_name');
  });

  it('rejects whitespace-only display_name', () => {
    const r = parseArgs({ display_name: '   ' });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('display_name');
  });

  it('rejects display_name longer than 200 chars', () => {
    const r = parseArgs({ display_name: 'a'.repeat(201) });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('display_name');
  });

  it('rejects display_name containing control characters', () => {
    const r = parseArgs({ display_name: 'Otto\x00Reppot' });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('control characters');
  });

  it('rejects sex outside the enum', () => {
    const r = parseArgs({ display_name: 'X', sex: 'martian' });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('sex');
  });

  it('rejects visibility outside the enum', () => {
    const r = parseArgs({ display_name: 'X', visibility: 'secret' });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('visibility');
  });

  it('rejects living that is not a boolean', () => {
    const r = parseArgs({ display_name: 'X', living: 'yes' });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('living');
  });

  it('rejects tags with control characters (via shared validateTagsArray)', () => {
    const r = parseArgs({ display_name: 'X', tags: ['ok', 'bad\x00tag'] });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('control');
  });

  it('rejects extra/unknown properties at the boundary', () => {
    const r = parseArgs({ display_name: 'X', sneaky: true });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('sneaky');
  });

  it('rejects the route-only direct_execute flag at parseArgs', () => {
    // direct_execute is a route-layer concern; the operation must reject it.
    const r = parseArgs({ display_name: 'X', direct_execute: true });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('direct_execute');
  });
});

describe('create_person.buildPayload', () => {
  it('mints a fresh P-<ULID> person_id', () => {
    const args: CreatePersonArgs = { display_name: 'Reppot, Otto' };
    const p = createPersonOperation.buildPayload(args, mockEctx());
    expect(p.person_id).toMatch(/^P-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('threads provenance + created_at through to the payload', () => {
    const args: CreatePersonArgs = { display_name: 'Reppot, Otto' };
    const p = createPersonOperation.buildPayload(args, mockEctx());
    expect(p.created_by.kind).toBe('agent');
    expect(p.created_by.model).toBe('test');
    expect(p.created_at).toBe('2026-05-16T12:00:00.000Z');
  });

  it('mints a different person_id on each call (no caching)', () => {
    const a = createPersonOperation.buildPayload({ display_name: 'A' }, mockEctx());
    const b = createPersonOperation.buildPayload({ display_name: 'B' }, mockEctx());
    expect(a.person_id).not.toBe(b.person_id);
  });
});
