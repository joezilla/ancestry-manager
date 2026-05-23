/**
 * Story 14.2 — sort priority for Attachment refs by their `role`.
 *
 * The `AttachmentRole` union is re-exported from `api/entities.ts` (the
 * single source of truth on the web side; mirrors core's canonical list at
 * `packages/core/src/types/attachment.ts`). Single declaration keeps the
 * priority table and the type from drifting if a role is added.
 *
 * Order places the most important "scan" content first so SourceView
 * renders e.g. the primary marriage-cert scan above the audio interview
 * clip:
 *
 *   primary_scan → supporting_scan → transcript → audio_clip
 *   → video_clip → gedcom_export → portrait → other
 *
 * `undefined` and unknown roles sort to the end (priority `Infinity`).
 * Stable sort: same-priority entries keep their authored order.
 */

import type { AttachmentRole } from '../../api/entities';
export type { AttachmentRole };

export const ROLE_PRIORITY: Record<AttachmentRole, number> = {
  primary_scan: 0,
  supporting_scan: 1,
  transcript: 2,
  audio_clip: 3,
  video_clip: 4,
  gedcom_export: 5,
  portrait: 6,
  other: 7,
};

function priorityOf(role: string | undefined): number {
  if (role === undefined) return Infinity;
  const known = (ROLE_PRIORITY as Record<string, number | undefined>)[role];
  return known === undefined ? Infinity : known;
}

/**
 * Return a NEW array sorted by role priority. Stable: entries with the same
 * priority keep their original relative order. Does not mutate the input.
 *
 * `Array.prototype.sort` is spec-stable in modern engines, but the explicit
 * index-tiebreaker below pins stability regardless of engine drift.
 */
export function sortByRolePriority<T extends { role?: string | undefined }>(
  arr: ReadonlyArray<T>,
): T[] {
  return arr
    .map((item, index) => ({ item, index, priority: priorityOf(item.role) }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map((wrapped) => wrapped.item);
}
