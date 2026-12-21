import type { IndexDatabase } from './database.js';

/** Story 22.1 — a to-do row from the derived `todos` table. */
export interface TodoRow {
  id: string;
  subject_id: string;
  status: 'open' | 'done' | 'wontfix' | string;
  kind: string;
  priority: 'low' | 'normal' | 'high' | string;
  title: string;
  created: string | null;
  updated: string | null;
  created_by: string | null;
}

export interface ListTodosFilter {
  subject_id?: string;
  status?: string[];
  kind?: string[];
  limit?: number;
  offset?: number;
}

/** To-dos, highest priority first, then newest. */
export function listTodos(idx: IndexDatabase, filter: ListTodosFilter = {}): { rows: TodoRow[]; total: number } {
  const where: string[] = [];
  const args: unknown[] = [];
  if (filter.subject_id) {
    where.push('subject_id = ?');
    args.push(filter.subject_id);
  }
  if (filter.status && filter.status.length > 0) {
    where.push(`status IN (${filter.status.map(() => '?').join(', ')})`);
    args.push(...filter.status);
  }
  if (filter.kind && filter.kind.length > 0) {
    where.push(`kind IN (${filter.kind.map(() => '?').join(', ')})`);
    args.push(...filter.kind);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (idx.db.prepare(`SELECT COUNT(*) AS n FROM todos ${clause}`).get(...args) as { n: number }).n;
  const rows = idx.db
    .prepare(
      `SELECT * FROM todos ${clause}
       ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, created DESC, id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...args, Math.min(Math.max(filter.limit ?? 100, 1), 500), Math.max(filter.offset ?? 0, 0)) as TodoRow[];
  return { rows, total };
}

/** Open to-do counts per subject (for badges). */
export function countOpenTodos(idx: IndexDatabase, subjectId: string): number {
  return (idx.db.prepare("SELECT COUNT(*) AS n FROM todos WHERE subject_id = ? AND status = 'open'").get(subjectId) as { n: number }).n;
}
