/**
 * Story 32.7 — names for the Storage maintenance screen, so it can say which
 * file and which record each problem is about (never fingerprints alone).
 *
 * - `attachmentInfo`: for Attachment ids in the audit report, the file name
 *   (the index's display name), and the records that use the attachment, by
 *   name, from `entity_attachment_refs`.
 * - `lastKnownInfo`: for unused stored files, what the data repo's history
 *   knows (core `describeBlobsFromHistory`), with the current name of the
 *   record it was last attached to when that record still exists.
 */
import { describeBlobsFromHistory, type BlobLastKnown, type IndexDatabase } from '@ancestry-manager/core';

export interface UsedBy {
  id: string;
  type: string | null;
  display_name: string | null;
  role: string | null;
}

export interface AttachmentInfo {
  name: string | null;
  used_by: UsedBy[];
}

/** At most this many attachments are described in one report (the screen lists fewer). */
export const ATTACHMENT_INFO_MAX = 2000;

export function attachmentInfo(index: IndexDatabase, ids: Iterable<string>): Record<string, AttachmentInfo> {
  const out: Record<string, AttachmentInfo> = {};
  const nameStmt = index.db.prepare<[string], { display_name: string | null }>('SELECT display_name FROM entities WHERE id = ?');
  const refsStmt = index.db.prepare<[string], UsedBy>(
    `SELECT r.entity_id AS id, e.type AS type, e.display_name AS display_name, r.role AS role
     FROM entity_attachment_refs r LEFT JOIN entities e ON e.id = r.entity_id
     WHERE r.attachment_id = ? ORDER BY e.display_name COLLATE NOCASE`,
  );
  let n = 0;
  for (const id of ids) {
    if (out[id] || n >= ATTACHMENT_INFO_MAX) continue;
    n += 1;
    out[id] = { name: nameStmt.get(id)?.display_name ?? null, used_by: refsStmt.all(id) };
  }
  return out;
}

export interface LastKnown extends Omit<BlobLastKnown, 'sha256'> {
  /** The attachment record still exists (the file was replaced in it); its current users. */
  still_used_by?: UsedBy[];
}

export async function lastKnownInfo(dataRepoRoot: string, index: IndexDatabase, sha256s: Iterable<string>): Promise<Record<string, LastKnown>> {
  const found = await describeBlobsFromHistory(dataRepoRoot, sha256s);
  const out: Record<string, LastKnown> = {};
  const nameStmt = index.db.prepare<[string], { display_name: string | null; type: string }>('SELECT display_name, type FROM entities WHERE id = ?');
  for (const [sha, k] of found) {
    const { sha256: _sha, ...rest } = k;
    const entry: LastKnown = { ...rest };
    // A record that still exists: show its name as it is now.
    if (entry.last_used_by && !entry.last_used_by.deleted) {
      const now = nameStmt.get(entry.last_used_by.id);
      if (now) entry.last_used_by = { ...entry.last_used_by, display_name: now.display_name ?? entry.last_used_by.display_name };
      else entry.last_used_by = { ...entry.last_used_by, deleted: true };
    }
    if (entry.attachment_id && nameStmt.get(entry.attachment_id)) {
      entry.still_used_by = attachmentInfo(index, [entry.attachment_id])[entry.attachment_id]?.used_by ?? [];
    }
    out[sha] = entry;
  }
  return out;
}
