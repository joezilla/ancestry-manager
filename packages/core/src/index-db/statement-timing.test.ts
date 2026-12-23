import { afterEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from './database.js';
import { onPerf, setPerfEnabledForTests, type PerfEvent } from '../perf/index.js';

/**
 * Story 25.1 AC 5 — statement timing in perf mode: fingerprints only, never
 * parameter values; results, errors and chaining unchanged.
 */
describe('IndexDatabase statement timing (Story 25.1)', () => {
  afterEach(() => {
    setPerfEnabledForTests(undefined);
  });

  async function openWithTable(perf: boolean): Promise<{ idx: IndexDatabase; events: PerfEvent[]; off: () => void }> {
    setPerfEnabledForTests(perf);
    const idx = await IndexDatabase.openInMemory();
    idx.db.exec('CREATE TABLE perf_t (id INTEGER PRIMARY KEY, secret TEXT)');
    const events: PerfEvent[] = [];
    const off = onPerf((e) => events.push(e));
    return { idx, events, off };
  }

  it('is not installed when perf mode is off', async () => {
    const { idx, events, off } = await openWithTable(false);
    idx.db.prepare('INSERT INTO perf_t (secret) VALUES (?)').run('x');
    off();
    idx.close();
    expect(events).toEqual([]);
  });

  it('times run/get/all/iterate under a fingerprint, without parameter values', async () => {
    const { idx, events, off } = await openWithTable(true);
    const insert = idx.db.prepare('INSERT INTO perf_t (secret)\n   VALUES (?)');
    expect(insert.run('SECRET-VALUE-1')).toMatchObject({ changes: 1 });
    insert.run('SECRET-VALUE-2');
    const one = idx.db.prepare('SELECT secret FROM perf_t WHERE id = ?').get(1) as { secret: string };
    expect(one.secret).toBe('SECRET-VALUE-1');
    const rows = idx.db.prepare('SELECT secret FROM perf_t ORDER BY id').all() as Array<{ secret: string }>;
    expect(rows.map((r) => r.secret)).toEqual(['SECRET-VALUE-1', 'SECRET-VALUE-2']);
    const plucked = idx.db.prepare('SELECT secret FROM perf_t ORDER BY id').pluck().all();
    expect(plucked).toEqual(['SECRET-VALUE-1', 'SECRET-VALUE-2']);
    const seen: unknown[] = [];
    for (const r of idx.db.prepare('SELECT id FROM perf_t ORDER BY id').pluck().iterate()) seen.push(r);
    expect(seen).toEqual([1, 2]);
    off();
    idx.close();

    const sql = events.filter((e): e is Extract<PerfEvent, { kind: 'sql' }> => e.kind === 'sql');
    expect(sql.map((e) => e.fingerprint)).toEqual([
      'INSERT INTO perf_t (secret) VALUES (?)',
      'INSERT INTO perf_t (secret) VALUES (?)',
      'SELECT secret FROM perf_t WHERE id = ?',
      'SELECT secret FROM perf_t ORDER BY id',
      'SELECT secret FROM perf_t ORDER BY id',
      'SELECT id FROM perf_t ORDER BY id',
    ]);
    expect(sql[3]?.rows).toBe(2);
    expect(JSON.stringify(events)).not.toContain('SECRET-VALUE');
  });

  it('emits once when an iteration stops early, and passes errors through', async () => {
    const { idx, events, off } = await openWithTable(true);
    const insert = idx.db.prepare('INSERT INTO perf_t (secret) VALUES (?)');
    insert.run('a');
    insert.run('b');
    events.length = 0;
    for (const r of idx.db.prepare('SELECT id FROM perf_t').pluck().iterate()) {
      expect(r).toBe(1);
      break;
    }
    expect(events.filter((e) => e.kind === 'sql')).toHaveLength(1);
    expect(() => idx.db.prepare('INSERT INTO perf_t (id, secret) VALUES (?, ?)').run(1, 'dup')).toThrow(
      /UNIQUE constraint failed/,
    );
    off();
    idx.close();
  });
});
