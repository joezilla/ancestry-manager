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

  // Story 12.3 AC9 extension: match `[[<type>:<ID>[#<EVID>][|<alias>]]]`.
  //
  // Type:   lowercase word characters.
  // ID:     `<PREFIX>-<ULID>` optionally followed by `#<PREFIX>-<ULID>`
  //         for composite refs (e.g. `[[evidence:S-…#EV-…]]`).
  // Alias:  optional `|<text>` after the ID — when present, the alias
  //         becomes the visible chip text (e.g.
  //         `[[person:P-…|Otto Reppot]]` renders as "Otto Reppot").
  //
  // EntityLink handles unknown prefixes by rendering plain text.
  //
  // Story 12.3 review patch: alias group restored to `[^\]]+` per the
  // spec — the prior `[^\]|]+` form silently dropped aliases that
  // contained a `|` (e.g. titles, math notation) by failing the whole
  // match.
  const TOKEN =
    /\[\[([a-z_]+):([A-Z]{1,3}-[0-9A-HJKMNP-TV-Z]{26}(?:#[A-Z]{1,3}-[0-9A-HJKMNP-TV-Z]{26})?)(?:\|([^\]]+))?\]\]/g;

  const out: ReactNode[] = [];
  let lastIdx = 0;
  let matchKey = 0;
  let m: RegExpExecArray | null;

  while ((m = TOKEN.exec(text)) !== null) {
    const matchStart = m.index;
    const matchEnd = matchStart + m[0].length;
    const fullId = m[2] ?? '';
    const alias = m[3];
    if (matchStart > lastIdx) {
      out.push(<Fragment key={`t${matchKey}`}>{text.slice(lastIdx, matchStart)}</Fragment>);
    }
    // For composite IDs (`S-…#EV-…`) split the source id off as the
    // primary EntityLink target; the `#EV-…` portion becomes the
    // `anchor` so EntityLink renders e.g. `/sources/S-…#EV-…`.
    const hashIdx = fullId.indexOf('#');
    const linkId = hashIdx === -1 ? fullId : fullId.slice(0, hashIdx);
    const anchor = hashIdx === -1 ? undefined : fullId.slice(hashIdx + 1);
    out.push(
      <EntityLink
        key={`l${matchKey}`}
        id={linkId}
        displayName={alias ?? null}
        showQualifier={false}
        anchor={anchor}
      />,
    );
    lastIdx = matchEnd;
    matchKey += 1;
  }
  if (lastIdx < text.length) {
    out.push(<Fragment key={`t${matchKey}`}>{text.slice(lastIdx)}</Fragment>);
  }
  return <>{out}</>;
}
