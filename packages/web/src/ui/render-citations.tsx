import { Fragment, type ReactNode } from 'react';
import { EntityLink } from './EntityLink';

/**
 * Story 4.3 — minimal citation renderer.
 *
 * Scans the input string for `[[source:S-<ULID>]]` and `[[person:P-<ULID>]]`
 * tokens and rewrites each into a routable `<EntityLink>`. Returns a `ReactNode`
 * suitable for direct embedding inside `<Typography>` (or any inline parent).
 *
 * Intentionally NOT a full Markdown parser — bold / italic / lists are deferred
 * to a future polish story. Citation rewriting is the load-bearing feature for
 * v0.5: the user can cite Sources and Persons inline in `backstory` notes, and
 * the rendered output is clickable instead of a raw ULID.
 *
 * Unrecognized prefixes inside `[[ ... ]]` (e.g. `[[place:PL-...]]`,
 * `[[artifact:A-...]]`) are also rewritten — EntityLink resolves any
 * top-level entity prefix.
 *
 * Malformed tokens (e.g. `[[source:not-a-ulid]]`) fall through as plain text
 * so the user sees their original input rather than a broken link.
 */
export function renderCitations(text: string): ReactNode {
  if (text.length === 0) return null;

  // Match `[[<type>:<ID>]]`. Type and ID are conservatively scoped to the
  // characters we expect (lowercase type word + ULID alphabet, with the type
  // prefix letters like `S` / `P` / `PL` / `A` allowed before the `-`).
  // We don't validate the entity-type word against the ID prefix here —
  // EntityLink's detectPrefix handles unknown prefixes gracefully by
  // rendering plain text.
  const TOKEN = /\[\[([a-z_]+):([A-Z]{1,3}-[0-9A-HJKMNP-TV-Z]{26})\]\]/g;

  const out: ReactNode[] = [];
  let lastIdx = 0;
  let matchKey = 0;
  let m: RegExpExecArray | null;

  while ((m = TOKEN.exec(text)) !== null) {
    const matchStart = m.index;
    const matchEnd = matchStart + m[0].length;
    const id = m[2];
    if (matchStart > lastIdx) {
      out.push(<Fragment key={`t${matchKey}`}>{text.slice(lastIdx, matchStart)}</Fragment>);
    }
    out.push(
      <EntityLink key={`l${matchKey}`} id={id ?? ''} showQualifier={false} />,
    );
    lastIdx = matchEnd;
    matchKey += 1;
  }
  if (lastIdx < text.length) {
    out.push(<Fragment key={`t${matchKey}`}>{text.slice(lastIdx)}</Fragment>);
  }
  return <>{out}</>;
}
