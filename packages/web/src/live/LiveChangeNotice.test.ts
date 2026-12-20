import { afterEach, describe, expect, it } from 'vitest';
import { focusOf, noticeFor } from './LiveChangeNotice';
import { __recordOwnWrite, __resetOwnWrites } from '../api/client';
import type { ChangedEvent } from '../api/sse';

const P = 'P-01KX0000000000000000000003';
const ev = (over: Partial<ChangedEvent>): ChangedEvent => ({
  type: 'changed',
  at: '2026-12-20T10:00:00.000Z',
  request_id: '01KS0000000000000000000001',
  operation: 'approve',
  actor: { kind: 'agent', label: 'claude-opus-5-5' },
  entities: [],
  staged: [],
  ...over,
});

describe('LiveChangeNotice', () => {
  afterEach(() => __resetOwnWrites());

  it('finds the record a page is about', () => {
    expect(focusOf(`/people/${P}`)).toEqual({ id: P, noun: 'person' });
    expect(focusOf(`/people/${P}/edit`)).toEqual({ id: P, noun: 'person' });
    expect(focusOf('/sources/S-01KX0000000000000000000005')).toEqual({ id: 'S-01KX0000000000000000000005', noun: 'source' });
    expect(focusOf('/review-queue')).toEqual({ review: true });
    expect(focusOf('/people')).toBeNull();
  });

  it('Claude changing the person on screen gets a notice', () => {
    expect(noticeFor(ev({ entities: [{ type: 'person', id: P, op: 'upsert' }] }), `/people/${P}`)).toBe('Claude updated this person');
  });

  it('proposals for the record on screen, and on the review queue', () => {
    const staged = [
      { request_id: 'R1', status: 'proposed', target_entity: P, operation: 'create_note' },
      { request_id: 'R2', status: 'proposed', target_entity: P, operation: 'create_note' },
    ];
    expect(noticeFor(ev({ operation: 'staged', staged }), `/people/${P}`)).toBe('Claude proposed 2 changes to this person');
    expect(noticeFor(ev({ operation: 'staged', staged }), '/review-queue')).toBe('Claude proposed 2 changes');
  });

  it('nothing for unrelated records or pages', () => {
    const e = ev({ entities: [{ type: 'person', id: 'P-01KS0000000000000000000009', op: 'upsert' }] });
    expect(noticeFor(e, `/people/${P}`)).toBeNull();
    expect(noticeFor(e, '/people')).toBeNull();
  });

  it("nothing for this tab's own writes; another window's approval is announced", () => {
    const human = ev({ actor: { kind: 'human', label: 'you' }, entities: [{ type: 'person', id: P, op: 'upsert' }] });
    expect(noticeFor(human, `/people/${P}`)).toBe('Changes to this person were applied');
    __recordOwnWrite('01KS0000000000000000000001');
    expect(noticeFor(human, `/people/${P}`)).toBeNull();
    // A bulk-approval chunk commits under its own id: still ours if it lands right after our write.
    expect(noticeFor({ ...human, request_id: '01KS000000000000000000CHNK' }, `/people/${P}`)).toBeNull();
  });
});
