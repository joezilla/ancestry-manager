import type { MergeConflict, MergeResolution } from '../api/branches';
import { fieldLabel } from './EntityDiff';
import { isEntityId } from './record-ids';

/**
 * One field that main and a branch both changed: its words and the choices a
 * person can make (Story 29.7; shared by the branch review and History's
 * *Update from main*, Story 35.13).
 */

const TRANSLATION = /^file:translations\/[^/]+\/([^/]+)\.md$/;

/** The conflict's place in words: a field label, "Notes", "The whole record", "Translation (de)". */
export function conflictLabel(path: string, names: Record<string, string> = {}): string {
  if (path === 'body') return 'Notes';
  if (path === 'entity') return 'The whole record';
  const t = TRANSLATION.exec(path);
  if (t) return `Translation (${t[1]})`;
  if (path.startsWith('file:')) return 'A file that travels with it';
  return fieldLabel(path, names);
}

const isTextish = (v: unknown) => v === undefined || v === null || typeof v === 'string';
/** Review 29.7 — a record or item id (optionally `P-…#CO-…`): a reference, chosen, not typed. */
const isRecordId = (v: unknown) => typeof v === 'string' && isEntityId(v.split('#')[0]);

/**
 * Whether *Edit* is offered (decision D4): notes, translation files and text
 * fields take a typed value; the whole record takes main or the branch only,
 * and objects, lists and numbers too (typing JSON on a phone is error-prone).
 */
export function canEditConflict(c: MergeConflict): boolean {
  if (c.path === 'entity') return false;
  if (c.path === 'body' || c.path.startsWith('file:')) return true;
  const sides = [c.base, c.main, c.branch];
  return sides.every(isTextish) && !sides.some(isRecordId);
}

/** The value an edit starts from: the branch's, as text. */
export function editSeed(c: MergeConflict): string {
  return typeof c.branch === 'string' ? c.branch : typeof c.main === 'string' ? c.main : '';
}

/**
 * The resolution an edited text becomes: notes keep their text; an empty
 * (or only blank) translation removes the file, an empty text field the field.
 */
export function editedResolution(c: MergeConflict, text: string): MergeResolution {
  if (c.path === 'body') return { value: text };
  if (text.trim() === '') return { value: null };
  return { value: text };
}

