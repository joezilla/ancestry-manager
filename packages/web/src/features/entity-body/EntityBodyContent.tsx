import { Alert, Box } from '@mui/material';
import { Markdown } from '../../ui';
import { SmartGroupEmbed } from './SmartGroupEmbed';

/**
 * Story 8.5 — entity body content with inline Smart Group embeds.
 *
 * Parses the body into a sequence of text segments and `{{smart-group: <slug>}}`
 * embeds in a single regex pass. Text segments render as GitHub-flavored
 * Markdown with citation links (ui/Markdown.tsx); embeds render live.
 *
 * Recognized directive forms (whitespace is flexible inside the braces):
 *   - `{{smart-group: living-reppots}}`
 *   - `{{smart-group:living-reppots}}`
 *   - `{{ smart-group: living-reppots }}`
 *
 * Anything else (e.g. `{{smartgroup: ...}}`, `{{ smart_group: ... }}`) is NOT
 * a directive and renders as literal text. This matches AC #1 verbatim.
 *
 * Invalid slug values inside an otherwise-well-formed directive (e.g.
 * `{{smart-group: BAD!}}`) render as an inline error Alert per AC #6.
 *
 * Multiple embeds in one body render INDEPENDENTLY — each `<SmartGroupEmbed>`
 * is its own React node with its own query state (AC #7).
 */

const DIRECTIVE_REGEX = /\{\{\s*smart-group\s*:\s*([^}]+?)\s*\}\}/g;
const SLUG_VALIDATION = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

type Segment =
  | { kind: 'text'; value: string }
  | { kind: 'embed'; slug: string }
  | { kind: 'invalid-embed'; raw: string };

export function parseBodyForEmbeds(body: string): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const match of body.matchAll(DIRECTIVE_REGEX)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      segments.push({ kind: 'text', value: body.slice(cursor, start) });
    }
    const rawSlug = (match[1] ?? '').trim();
    if (SLUG_VALIDATION.test(rawSlug)) {
      segments.push({ kind: 'embed', slug: rawSlug });
    } else {
      segments.push({ kind: 'invalid-embed', raw: rawSlug });
    }
    cursor = start + match[0].length;
  }
  if (cursor < body.length) {
    segments.push({ kind: 'text', value: body.slice(cursor) });
  }
  return segments;
}

export interface EntityBodyContentProps {
  readonly body: string;
}

export function EntityBodyContent({ body }: EntityBodyContentProps) {
  const content = stripLeadingTitle(body);
  if (content.trim().length === 0) return null;

  const segments = parseBodyForEmbeds(content);
  return (
    <Box data-testid="entity-body-content">
      {segments.map((segment, idx) => {
        if (segment.kind === 'embed') {
          return <SmartGroupEmbed key={idx} slug={segment.slug} />;
        }
        if (segment.kind === 'invalid-embed') {
          // Story 8.5 review patch P3: bound DOM size — a directive value of
          // thousands of characters would otherwise blow out layout. MUI
          // auto-escapes children safely, so this is a size cap, not a
          // security control.
          const MAX_RAW_DISPLAY = 50;
          const display =
            segment.raw.length > MAX_RAW_DISPLAY
              ? `${segment.raw.slice(0, MAX_RAW_DISPLAY)}…`
              : segment.raw;
          return (
            <Box key={idx} sx={{ my: 2 }}>
              <Alert severity="error" variant="outlined" data-testid="entity-body-invalid-embed">
                Invalid embed syntax: <code>{display}</code>
              </Alert>
            </Box>
          );
        }
        return <TextSegment key={idx} value={segment.value} />;
      })}
    </Box>
  );
}

/**
 * Render a text segment as GitHub-flavored Markdown (ui/Markdown.tsx), with
 * citation tokens as entity links. Whitespace-only segments (around embeds)
 * render nothing so the body doesn't leave gaps next to embeds.
 */
function TextSegment({ value }: { value: string }) {
  if (value.trim().length === 0) return null;
  return <Markdown>{value.trim()}</Markdown>;
}

/**
 * Bodies written by importers start with `# <title>`, repeating the page's own
 * heading; drop that one leading level-1 heading.
 */
export function stripLeadingTitle(body: string): string {
  return body.replace(/^\s*#(?!#)[^\n]*\n?/, '');
}
