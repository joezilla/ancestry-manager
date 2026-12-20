import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { invalidateForChange } from './live-invalidation';
import type { ChangedEvent } from '../api/sse';

const ev = (over: Partial<ChangedEvent>): ChangedEvent => ({
  type: 'changed',
  at: '2026-12-20T10:00:00.000Z',
  request_id: '01KS0000000000000000000001',
  operation: 'approve',
  actor: { kind: 'human', label: 'you' },
  entities: [],
  staged: [],
  ...over,
});

function keysFor(event: ChangedEvent): string[] {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, 'invalidateQueries');
  invalidateForChange(qc, event);
  return spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
}

const P = 'P-01KS0000000000000000000002';

describe('invalidateForChange', () => {
  it('a person change refreshes the person, the tree, backlinks, lists and search', () => {
    const keys = keysFor(ev({ entities: [{ type: 'person', id: P, op: 'upsert' }] }));
    for (const k of [['person', P], ['entity', P], ['tree', 'neighborhood'], ['person-backlinks'], ['people-list'], ['search'], ['recent-edits']]) {
      expect(keys).toContain(JSON.stringify(k));
    }
    expect(keys).not.toContain(JSON.stringify(['review-queue']));
  });

  it('a proposal refreshes the review queue and that record’s pending writes', () => {
    const keys = keysFor(
      ev({ operation: 'staged', staged: [{ request_id: 'R1', status: 'proposed', target_entity: P, operation: 'create_note' }] }),
    );
    for (const k of [['review-queue'], ['staged-write', 'R1'], ['staged-writes', 'by-target', P], ['staged-writes', P]]) {
      expect(keys).toContain(JSON.stringify(k));
    }
    expect(keys).not.toContain(JSON.stringify(['search']));
  });

  it('maps attachments, saved views and smart groups to their own keys', () => {
    const keys = keysFor(
      ev({
        entities: [
          { type: 'attachment', id: 'AT-1', op: 'upsert' },
          { type: 'saved_view', id: 'TV-1', op: 'upsert' },
          { type: 'smart_group', id: 'SG-1', op: 'delete' },
        ],
      }),
    );
    for (const k of [['attachment', 'AT-1'], ['attachment-text', 'AT-1'], ['tree', 'saved-views'], ['smart-groups']]) {
      expect(keys).toContain(JSON.stringify(k));
    }
  });

  it('an empty event refreshes nothing', () => {
    expect(keysFor(ev({}))).toEqual([]);
  });
});
