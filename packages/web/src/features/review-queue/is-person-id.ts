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

export const ENTITY_ID_PATTERN = new RegExp(
  `^(P|S|A|E|PL|EV|CO|N|REG|REL|ACQ)-${ULID_BODY}$`,
);

export function isEntityId(value: unknown): value is string {
  return typeof value === 'string' && ENTITY_ID_PATTERN.test(value);
}

export function isPersonId(id: string | null): id is string {
  return id !== null && new RegExp(`^P-${ULID_BODY}$`).test(id);
}
