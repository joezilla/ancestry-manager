import { describe, expect, it } from 'vitest';
import { updatePersonRelationsOperation } from './update-person-relations.js';

/**
 * Story 12.4 Task 7 — boundary-validation tests for update_person_relations.
 * Apply-time logic (auto-mirror, locator semantics, ambiguity rejection,
 * relation_index out-of-bounds) is covered in the integration test.
 */

const REQ_ID = '01HXTEST00000000000000000000';
const P1 = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const P2 = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0Y';

function parseArgs(args: unknown) {
  return updatePersonRelationsOperation.parseArgs(args, REQ_ID);
}

function isProblem(r: unknown): r is { status: number; detail: string } {
  return typeof r === 'object' && r !== null && 'status' in r && 'detail' in r;
}

describe('update_person_relations.parseArgs — add', () => {
  it('accepts a minimal add', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'add',
      kind: 'parent',
      other_id: P2,
      surety: 'high',
    });
    expect(isProblem(r)).toBe(false);
  });

  it('defaults auto_mirror to true', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'add',
      kind: 'parent',
      other_id: P2,
      surety: 'high',
    });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) expect((r as { auto_mirror?: boolean }).auto_mirror).toBe(true);
  });

  it('accepts explicit auto_mirror: false', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'add',
      kind: 'parent',
      other_id: P2,
      surety: 'high',
      auto_mirror: false,
    });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) expect((r as { auto_mirror?: boolean }).auto_mirror).toBe(false);
  });

  it('rejects self-relation (other_id === entity_id)', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'add',
      kind: 'parent',
      other_id: P1,
      surety: 'high',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('self-relations');
  });

  it('rejects kind outside the 9-entry enum', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'add',
      kind: 'cousin',
      other_id: P2,
      surety: 'high',
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects missing surety on add', () => {
    const r = parseArgs({ entity_id: P1, action: 'add', kind: 'parent', other_id: P2 });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('surety');
  });
});

describe('update_person_relations.parseArgs — update', () => {
  it('accepts update by relation_index', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      relation_index: 0,
      patch: { surety: 'high' },
    });
    expect(isProblem(r)).toBe(false);
  });

  it('accepts update by composite (kind, other_id)', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      kind: 'parent',
      other_id: P2,
      patch: { surety: 'high' },
    });
    expect(isProblem(r)).toBe(false);
  });

  it('rejects update without a locator', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      patch: { surety: 'high' },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('relation_index');
  });

  it('rejects update with empty patch', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      relation_index: 0,
      patch: {},
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects update with non-patchable patch field', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      relation_index: 0,
      patch: { id: 'something' },
    });
    expect(isProblem(r)).toBe(true);
  });
});

describe('update_person_relations.parseArgs — delete', () => {
  it('accepts delete by relation_index', () => {
    const r = parseArgs({ entity_id: P1, action: 'delete', relation_index: 0 });
    expect(isProblem(r)).toBe(false);
  });

  it('accepts delete by composite', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'delete',
      kind: 'parent',
      other_id: P2,
    });
    expect(isProblem(r)).toBe(false);
  });

  it('rejects delete without a locator', () => {
    const r = parseArgs({ entity_id: P1, action: 'delete' });
    expect(isProblem(r)).toBe(true);
  });
});

describe('update_person_relations.parseArgs — boundary', () => {
  it('rejects unknown action', () => {
    const r = parseArgs({ entity_id: P1, action: 'replace' });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects extra unknown top-level property', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'add',
      kind: 'parent',
      other_id: P2,
      surety: 'high',
      sneaky: true,
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects negative relation_index', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'delete',
      relation_index: -1,
    });
    expect(isProblem(r)).toBe(true);
  });

  // ─── Review patches (H4, H5, MED) ───

  it('H4: update with composite locator pointing at self is rejected', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      kind: 'parent',
      other_id: P1,
      patch: { surety: 'high' },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('self-relations');
  });

  it('H4: delete with composite locator pointing at self is rejected', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'delete',
      kind: 'parent',
      other_id: P1,
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('self-relations');
  });

  it('H4: update with patch.other_id pointing at self is rejected', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      relation_index: 0,
      patch: { other_id: P1 },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('self-relations');
  });

  it('MED: ambiguity rejected when BOTH relation_index AND composite are supplied', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      relation_index: 0,
      kind: 'parent',
      other_id: P2,
      patch: { surety: 'high' },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('not both');
  });

  it('H5: update.patch.qualifiers with non-allowlist key is rejected', () => {
    // Note: JS literal `{__proto__:…}` sets the prototype rather than a
    // property; to inject a real `__proto__` *property* through the API
    // boundary, use JSON.parse (which is how the request would actually
    // arrive over the wire).
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      relation_index: 0,
      patch: { qualifiers: JSON.parse('{"__proto__": {"polluted": true}}') as Record<string, string> },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('qualifiers');
  });

  it('H5: update.patch.qualifiers with arbitrary extra key is rejected', () => {
    // Use a clearly-bogus key — NOT `reason_ended` (which used to be the
    // example here, but is now confusingly close to the real `end_reason`
    // qualifier added in Story 12.6). Use `started_when` instead.
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      relation_index: 0,
      patch: { qualifiers: { started_when: 'never' } as unknown as Record<string, string> },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('qualifiers');
  });

  it('Story 12.6: add accepts qualifiers.end_reason free-text', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'add',
      kind: 'spouse',
      other_id: P2,
      surety: 'high',
      qualifiers: { start_time: '1972', end_time: '1989', end_reason: 'divorced' },
    });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) {
      const args = r as { qualifiers?: { end_reason?: string } };
      expect(args.qualifiers?.end_reason).toBe('divorced');
    }
  });

  it('Story 12.6: update.patch.qualifiers.end_reason is allowlisted (round-trip)', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      relation_index: 0,
      patch: { qualifiers: { end_reason: 'his death' } },
    });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) {
      const args = r as { patch?: { qualifiers?: { end_reason?: string } } };
      expect(args.patch?.qualifiers?.end_reason).toBe('his death');
    }
  });

  it('H5: update.patch.qualifiers with inverted time range is rejected', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      relation_index: 0,
      patch: { qualifiers: { start_time: '1900', end_time: '1850' } },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('end_time');
  });

  it('MED: update.patch.evidence_refs over 100 entries cap is rejected', () => {
    const r = parseArgs({
      entity_id: P1,
      action: 'update',
      relation_index: 0,
      patch: {
        evidence_refs: Array.from(
          { length: 101 },
          () => 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X#EV-01HX5K3J9P0E2VKQ8M2NWNZA0Y',
        ),
      },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('100 entries');
  });
});

describe('update_person_relations.parseArgs — Story 18.1 pedigree', () => {
  it.each(['birth', 'adoptive', 'candidate'])('add accepts pedigree %s on a parent relation', (pedigree) => {
    const r = parseArgs({ entity_id: P1, action: 'add', kind: 'parent', other_id: P2, surety: 'low', pedigree });
    expect(isProblem(r)).toBe(false);
    expect((r as { pedigree?: string }).pedigree).toBe(pedigree);
  });

  it('add rejects pedigree on a non parent/child relation', () => {
    const r = parseArgs({ entity_id: P1, action: 'add', kind: 'spouse', other_id: P2, surety: 'high', pedigree: 'birth' });
    expect(isProblem(r)).toBe(true);
    expect((r as { detail: string }).detail).toMatch(/pedigree applies only to parent\/child/);
  });

  it('add rejects an unknown pedigree value', () => {
    const r = parseArgs({ entity_id: P1, action: 'add', kind: 'child', other_id: P2, surety: 'high', pedigree: 'foster' });
    expect(isProblem(r)).toBe(true);
  });

  it('update.patch accepts pedigree alone', () => {
    const r = parseArgs({ entity_id: P1, action: 'update', kind: 'parent', other_id: P2, patch: { pedigree: 'adoptive' } });
    expect(isProblem(r)).toBe(false);
    expect((r as { patch: { pedigree?: string } }).patch.pedigree).toBe('adoptive');
  });

  it('update.patch rejects an unknown pedigree value', () => {
    const r = parseArgs({ entity_id: P1, action: 'update', kind: 'parent', other_id: P2, patch: { pedigree: 'step' } });
    expect(isProblem(r)).toBe(true);
  });
});
