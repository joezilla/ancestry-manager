import type { IndexDatabase } from './database.js';

/**
 * Tests and benches only: every table of an index as sorted rows, to prove two
 * indexes hold the same data (rowids left out; FTS5 shadow tables left out,
 * their virtual table is dumped by its columns).
 */
export function dumpIndexTables(index: IndexDatabase, opts: { skip?: readonly string[] } = {}): Record<string, unknown[]> {
  const skip = new Set(opts.skip ?? []);
  const tables = (index.db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string; sql: string | null }>)
    .filter((t) => !skip.has(t.name));
  const virtual = new Set(tables.filter((t) => /CREATE VIRTUAL TABLE/i.test(t.sql ?? '')).map((t) => t.name));
  const shadow = (name: string): boolean => [...virtual].some((v) => name.startsWith(`${v}_`));
  const out: Record<string, unknown[]> = {};
  for (const t of tables) {
    if (shadow(t.name)) continue;
    const cols = (index.db.prepare(`SELECT * FROM "${t.name}" LIMIT 0`).columns() as Array<{ name: string }>).map((c) => `"${c.name}"`);
    if (cols.length === 0) continue;
    out[t.name] = index.db.prepare(`SELECT ${cols.join(', ')} FROM "${t.name}" ORDER BY ${cols.join(', ')}`).all();
  }
  return out;
}

/** The differences between two dumps, as short readable lines (empty when equal). */
export function diffIndexDumps(a: Record<string, unknown[]>, b: Record<string, unknown[]>, max = 10): string[] {
  const out: string[] = [];
  for (const t of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    const x = (a[t] ?? []).map((r) => JSON.stringify(r));
    const y = (b[t] ?? []).map((r) => JSON.stringify(r));
    const ys = new Set(y);
    const xs = new Set(x);
    const onlyA = x.filter((r) => !ys.has(r));
    const onlyB = y.filter((r) => !xs.has(r));
    if (x.length !== y.length) out.push(`${t}: ${x.length} rows vs ${y.length}`);
    for (const r of onlyA.slice(0, max)) out.push(`${t} only in first: ${r.slice(0, 2000)}`);
    for (const r of onlyB.slice(0, max)) out.push(`${t} only in second: ${r.slice(0, 2000)}`);
  }
  return out;
}
