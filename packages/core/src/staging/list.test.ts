import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from '../index.js';
import { list } from './list.js';

function seedRow(
  idx: IndexDatabase,
  overrides: Partial<{
    request_id: string;
    batch_id: string;
    status: string;
    proposed_at: string;
    target_entity: string | null;
    operation: string;
  }> = {},
): void {
  const row = {
    request_id: overrides.request_id ?? Math.random().toString(36).slice(2),
    batch_id: overrides.batch_id ?? 'batch-default',
    status: overrides.status ?? 'proposed',
    proposed_by_agent: 'm@v/t',
    proposed_at: overrides.proposed_at ?? '2026-05-11T10:00:00.000Z',
    target_entity: overrides.target_entity ?? null,
    operation: overrides.operation ?? 'create_note',
    file_path: `staging/${overrides.batch_id ?? 'batch-default'}/${overrides.request_id ?? 'x'}.md`,
  };
  idx.db
    .prepare(
      `INSERT INTO staged_writes
       (request_id, batch_id, status, proposed_by_agent, proposed_at, target_entity, operation, file_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.request_id,
      row.batch_id,
      row.status,
      row.proposed_by_agent,
      row.proposed_at,
      row.target_entity,
      row.operation,
      row.file_path,
    );
}

describe('staging.list', () => {
  let idx: IndexDatabase;

  beforeEach(async () => {
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(() => {
    idx.close();
  });

  it('returns all rows by default, ordered by proposed_at DESC', () => {
    seedRow(idx, { request_id: 'a', proposed_at: '2026-05-11T10:00:00.000Z' });
    seedRow(idx, { request_id: 'b', proposed_at: '2026-05-11T11:00:00.000Z' });
    seedRow(idx, { request_id: 'c', proposed_at: '2026-05-11T09:00:00.000Z' });

    const result = list(idx);
    expect(result.total).toBe(3);
    expect(result.rows.map((r) => r.request_id)).toEqual(['b', 'a', 'c']);
  });

  it('filters by single status', () => {
    seedRow(idx, { request_id: 'a', status: 'proposed' });
    seedRow(idx, { request_id: 'b', status: 'approved' });
    seedRow(idx, { request_id: 'c', status: 'rejected' });

    const result = list(idx, { status: 'approved' });
    expect(result.total).toBe(1);
    expect(result.rows[0].request_id).toBe('b');
  });

  it('filters by status array (any-of)', () => {
    seedRow(idx, { request_id: 'a', status: 'proposed' });
    seedRow(idx, { request_id: 'b', status: 'approved' });
    seedRow(idx, { request_id: 'c', status: 'rejected' });

    const result = list(idx, { status: ['approved', 'rejected'] });
    expect(result.total).toBe(2);
    expect(new Set(result.rows.map((r) => r.request_id))).toEqual(new Set(['b', 'c']));
  });

  it('filters by batch_id', () => {
    seedRow(idx, { request_id: 'a', batch_id: 'batch-1' });
    seedRow(idx, { request_id: 'b', batch_id: 'batch-2' });
    seedRow(idx, { request_id: 'c', batch_id: 'batch-1' });

    const result = list(idx, { batchId: 'batch-1' });
    expect(result.total).toBe(2);
    expect(new Set(result.rows.map((r) => r.request_id))).toEqual(new Set(['a', 'c']));
  });

  it('filters by target_entity', () => {
    seedRow(idx, { request_id: 'a', target_entity: 'P-X' });
    seedRow(idx, { request_id: 'b', target_entity: 'P-Y' });
    seedRow(idx, { request_id: 'c', target_entity: null });

    const result = list(idx, { targetEntity: 'P-X' });
    expect(result.total).toBe(1);
    expect(result.rows[0].request_id).toBe('a');
  });

  it('paginates with limit and offset', () => {
    for (let i = 0; i < 25; i++) {
      seedRow(idx, {
        request_id: `r${i.toString().padStart(2, '0')}`,
        proposed_at: `2026-05-11T10:00:${i.toString().padStart(2, '0')}.000Z`,
      });
    }
    const first = list(idx, { limit: 10, offset: 0 });
    expect(first.total).toBe(25);
    expect(first.rows).toHaveLength(10);
    const second = list(idx, { limit: 10, offset: 10 });
    expect(second.rows).toHaveLength(10);
    const third = list(idx, { limit: 10, offset: 20 });
    expect(third.rows).toHaveLength(5);

    // Disjoint windows
    const seen = new Set([
      ...first.rows.map((r) => r.request_id),
      ...second.rows.map((r) => r.request_id),
      ...third.rows.map((r) => r.request_id),
    ]);
    expect(seen.size).toBe(25);
  });

  it('clamps limit to 1 when too low', () => {
    seedRow(idx, { request_id: 'a' });
    seedRow(idx, { request_id: 'b' });
    seedRow(idx, { request_id: 'c' });
    const tooLow = list(idx, { limit: 0 });
    expect(tooLow.rows).toHaveLength(1); // clamped to 1
    const negative = list(idx, { limit: -5 });
    expect(negative.rows).toHaveLength(1); // clamped to 1
  });

  it('clamps limit to 500 when too high (verified against a 600-row corpus)', () => {
    // Seed 600 rows so the 500 cap is observably less than the table size.
    for (let i = 0; i < 600; i++) {
      seedRow(idx, {
        request_id: `r${i.toString().padStart(4, '0')}`,
        proposed_at: `2026-05-11T10:${Math.floor(i / 60)
          .toString()
          .padStart(2, '0')}:${(i % 60).toString().padStart(2, '0')}.000Z`,
      });
    }
    const tooHigh = list(idx, { limit: 10_000 });
    expect(tooHigh.total).toBe(600);
    expect(tooHigh.rows).toHaveLength(500);
  });

  it('defaults limit to 50', () => {
    for (let i = 0; i < 75; i++) {
      seedRow(idx, {
        request_id: `r${i.toString().padStart(2, '0')}`,
        proposed_at: `2026-05-11T10:00:${i.toString().padStart(2, '0')}.000Z`,
      });
    }
    const result = list(idx);
    expect(result.total).toBe(75);
    expect(result.rows).toHaveLength(50);
  });

  it('combines multiple filters with AND', () => {
    seedRow(idx, { request_id: 'a', status: 'proposed', batch_id: 'b1' });
    seedRow(idx, { request_id: 'b', status: 'approved', batch_id: 'b1' });
    seedRow(idx, { request_id: 'c', status: 'proposed', batch_id: 'b2' });

    const result = list(idx, { status: 'proposed', batchId: 'b1' });
    expect(result.total).toBe(1);
    expect(result.rows[0].request_id).toBe('a');
  });

  it('orders deterministically by (proposed_at DESC, request_id DESC) so pagination is stable when timestamps collide', () => {
    // Three rows with identical proposed_at — tiebreaker is request_id DESC.
    seedRow(idx, { request_id: 'z', proposed_at: '2026-05-11T10:00:00.000Z' });
    seedRow(idx, { request_id: 'a', proposed_at: '2026-05-11T10:00:00.000Z' });
    seedRow(idx, { request_id: 'm', proposed_at: '2026-05-11T10:00:00.000Z' });

    const result = list(idx);
    expect(result.rows.map((r) => r.request_id)).toEqual(['z', 'm', 'a']);

    // Pagination across the same window is disjoint and stable.
    const p1 = list(idx, { limit: 1, offset: 0 }).rows[0].request_id;
    const p2 = list(idx, { limit: 1, offset: 1 }).rows[0].request_id;
    const p3 = list(idx, { limit: 1, offset: 2 }).rows[0].request_id;
    expect([p1, p2, p3]).toEqual(['z', 'm', 'a']);
  });

  it('returns total=0 and empty rows for no matches', () => {
    seedRow(idx, { request_id: 'a', status: 'proposed' });
    const result = list(idx, { status: 'rejected' });
    expect(result.total).toBe(0);
    expect(result.rows).toEqual([]);
  });
});
