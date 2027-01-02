/**
 * Story 7.4 — shared entity-ID guards for the review-queue feature.
 *
 * These regex literals MUST stay in sync with the canonical prefixes in
 * `packages/core/src/ids/index.ts:ID_PREFIXES`. The web package cannot
 * import `@ancestry-manager/core` per architecture (see deferred-work D2 +
 * deferred-from-7.4-R1 D5 on the planned `@ancestry-manager/ids-browser`
 * sub-export), so the canonical mirror lives here as the single web-side
 * source of truth.
 *
 * Anywhere the web side needs to recognize an entity ID — review-queue
 * dialogs, the ProposedDiff, the keyboard handler — should import from this
 * module rather than re-declaring the pattern inline.
 */

const ULID_BODY = '[0-9A-HJKMNP-TV-Z]{26}';

/** Records with files of their own (core `ID_PREFIXES`, plus `AR` for artifacts). */
const RECORD_PREFIXES = 'P|S|A|AR|E|PL|SG|AT|TV|TD|AL|PH|CL';
/** Items inside a record (core `ID_PREFIXES`, plus a photo's `FACE`). */
const ITEM_PREFIXES = 'EV|CO|N|REG|REL|ACQ|FACE';

export const RECORD_ID_PATTERN = new RegExp(`^(${RECORD_PREFIXES})-${ULID_BODY}$`);
export const ITEM_ID_PATTERN = new RegExp(`^(${ITEM_PREFIXES})-${ULID_BODY}$`);
/** Any record or item id. */
export const ENTITY_ID_PATTERN = new RegExp(`^(${RECORD_PREFIXES}|${ITEM_PREFIXES})-${ULID_BODY}$`);

export function isEntityId(value: unknown): value is string {
  return typeof value === 'string' && ENTITY_ID_PATTERN.test(value);
}

export function isRecordId(value: unknown): value is string {
  return typeof value === 'string' && RECORD_ID_PATTERN.test(value);
}

export function isItemId(value: unknown): value is string {
  return typeof value === 'string' && ITEM_ID_PATTERN.test(value);
}

export function isPersonId(id: string | null): id is string {
  return id !== null && new RegExp(`^P-${ULID_BODY}$`).test(id);
}
