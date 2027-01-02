import path from 'node:path';
import { isEntityRelPath } from '../canonical-store/paths.js';
import { STAGING_PATH } from '../staging/history.js';
import { gitBlobId, type CommitChange } from './index-head.js';

/**
 * What a write put into the index, path by path (repo-relative, `/`):
 * checked against the commit that records it before index-head moves (I-13).
 */
export interface IndexedWrites {
  /** Paths written, with the exact text written. */
  written: Map<string, string>;
  /** Paths removed. */
  removed: Set<string>;
  /** Entity file paths whose index rows the write set (entity writes and deletes, other-layout copies removed). */
  entityPaths: Set<string>;
  /** Staged-write rows the write set: their file paths… */
  stagedPaths: Set<string>;
  /** …and request ids (a row deleted by id). */
  stagedRequestIds: Set<string>;
}

export function emptyIndexedWrites(): IndexedWrites {
  return { written: new Map(), removed: new Set(), entityPaths: new Set(), stagedPaths: new Set(), stagedRequestIds: new Set() };
}

/**
 * True when every change the commit records is one the write made and
 * indexed as a re-index of that commit would: each written path's committed
 * blob is the text that was written (and indexed), each removed path is
 * removed, every entity file among them had its index row set by the write
 * (not written as a raw file), and every staging proposal among them had its
 * staged-write row set. Paths a re-index ignores (reports, blobs, layout
 * files) need no row. Anything else (a path the write did not touch, content
 * changed between the write and the commit, a filter that rewrote the blob)
 * answers false, and index-head stays for the next catch-up.
 */
export function writesCoverCommit(w: IndexedWrites, changes: readonly CommitChange[]): boolean {
  for (const c of changes) {
    if (c.status === 'D' || /^0+$/.test(c.newMode)) {
      if (!w.removed.has(c.path)) return false;
    } else {
      const text = w.written.get(c.path);
      if (text === undefined || !/^100(644|755)$/.test(c.newMode) || gitBlobId(text, c.newBlob) !== c.newBlob) return false;
    }
    const entity = isEntityRelPath(c.path);
    if (entity && !entity.misplaced && !w.entityPaths.has(c.path)) return false;
    if (STAGING_PATH.test(c.path) && !w.stagedPaths.has(c.path) && !w.stagedRequestIds.has(path.posix.basename(c.path, '.md'))) return false;
  }
  return true;
}
