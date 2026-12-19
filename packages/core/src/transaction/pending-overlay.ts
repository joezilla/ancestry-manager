import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import type { EntityFile } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';

/**
 * Story 20.3 — read-your-own-writes inside a transaction.
 *
 * `withTransaction` queues entity writes and only puts them on disk after the
 * callback returns. Operations' `apply()` load the entity they change with
 * `readEntity()` (from disk), so when ONE transaction applies several writes
 * to the same entity — a bulk-approve chunk with two notes or two relations
 * on one person — each later write started from the on-disk copy and the
 * earlier write was lost.
 *
 * While a transaction callback runs, its queued writes and deletes live here,
 * scoped with AsyncLocalStorage to that callback's async context only (other
 * requests reading concurrently still see the disk), and `readEntity()`
 * consults them first.
 */

interface Overlay {
  root: string;
  files: Map<string, EntityFile | null>; // null = deleted in this transaction
}

const storage = new AsyncLocalStorage<Overlay>();

const key = (type: EntityType, id: string) => `${type}:${id}`;

export function runWithPendingOverlay<T>(dataRepoRoot: string, fn: () => Promise<T>): Promise<T> {
  return storage.run({ root: path.resolve(dataRepoRoot), files: new Map() }, fn);
}

export function recordPendingWrite(type: EntityType, file: EntityFile): void {
  const o = storage.getStore();
  const id = (file.frontmatter as { id?: unknown }).id;
  if (o && typeof id === 'string') o.files.set(key(type, id), structuredClone(file));
}

export function recordPendingDelete(type: EntityType, id: string): void {
  storage.getStore()?.files.set(key(type, id), null);
}

/**
 * The pending version of an entity in the current transaction:
 * `undefined` when the transaction has not touched it (read the disk),
 * `null` when the transaction deleted it.
 */
export function pendingEntity(
  dataRepoRoot: string,
  type: EntityType,
  id: string,
): EntityFile | null | undefined {
  const o = storage.getStore();
  if (!o || o.root !== path.resolve(dataRepoRoot)) return undefined;
  const f = o.files.get(key(type, id));
  if (f === undefined) return undefined;
  return f === null ? null : structuredClone(f);
}
