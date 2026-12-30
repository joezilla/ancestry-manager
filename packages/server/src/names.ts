/**
 * Rootline 2.0, Story 32.4 — names for the records an answer refers to, so
 * the web app shows a person's name or a source's title instead of a bare ID
 * (docs/ui/ui-rules.md §3). Names come from the derived index
 * (`entities.display_name`), the same lookup the to-do list uses for
 * `subject_name`.
 */
import { getEntityRow } from '@ancestry-manager/core';
import type { ServerContext } from './context.js';

/** IDs of records that have a row (and so a name) in the index. Longer prefixes first. */
export const RECORD_ID_PATTERN =
  /\b(?:AR|AT|PL|SG|TV|TD|AL|PH|CL|P|S|A|E)-[0-9A-HJKMNP-TV-Z]{26}\b/g;
const ONE_ID = new RegExp(`^${RECORD_ID_PATTERN.source.replace(/\\b/g, '')}$`);

export const isRecordId = (v: unknown): v is string => typeof v === 'string' && ONE_ID.test(v);

/** The record's name, or null when it isn't in the index (deleted, not indexed yet) or has none. */
export function nameOf(ctx: ServerContext, id: string | null | undefined): string | null {
  if (!id) return null;
  const n = getEntityRow(ctx.index, id)?.display_name;
  return n ? n : null;
}

/** Names for the given IDs; IDs without a name are left out. */
export function namesFor(ctx: ServerContext, ids: Iterable<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of new Set(ids)) {
    const n = nameOf(ctx, id);
    if (n) out[id] = n;
  }
  return out;
}

/** Every record ID mentioned anywhere in a JSON value (keys and strings), at most `limit`. */
export function idsIn(value: unknown, limit = 500): Set<string> {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (found.size >= limit) return;
    if (typeof v === 'string') {
      for (const m of v.matchAll(RECORD_ID_PATTERN)) {
        found.add(m[0]);
        if (found.size >= limit) return;
      }
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        walk(k);
        walk(x);
      }
    }
  };
  walk(value);
  return found;
}
