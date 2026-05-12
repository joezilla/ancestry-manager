import { Box, Chip, Stack, Typography } from '@mui/material';
import { EntityLink } from '../../ui';
import { usePersonName } from './use-person-name';
import type { DateValue, SourceFrontmatter } from '../person/types';

/**
 * Story 3.1 — Source metadata panel.
 *
 * Renders the Source's frontmatter as a list of label-value rows. Missing
 * optional fields render as em-dash (—), never "undefined". `author` may be
 * a Person reference in the `[[person:P-...]]` form — when it matches, we
 * surface an EntityLink; otherwise plain text.
 *
 * Story 3.4 will toggle this into edit mode (RHF + Zod from source schema).
 */

/**
 * Story 3.1 review P8: tolerate leading/trailing whitespace AND the wikilink
 * alias form `[[person:P-...|Otto Reppot]]`. The id is captured group 1; the
 * (optional) alias is captured group 2 so callers can prefer the alias as a
 * display label before falling back to the resolved Person's display_name.
 */
const AUTHOR_PERSON_REF = /^\s*\[\[person:(P-[0-9A-HJKMNP-TV-Z]{26})(?:\|([^\]]+))?\]\]\s*$/;

function formatDateValue(dv: DateValue | undefined): string {
  if (!dv) return '—';
  switch (dv.precision) {
    case 'exact':
      return dv.value;
    case 'circa':
      // P11: `tolerance_years: 0` is a legitimate "exact year, expressed as
      // circa" semantic — don't drop the suffix via a truthy-check.
      return `circa ${dv.value}${
        dv.tolerance_years !== undefined ? ` (±${dv.tolerance_years}y)` : ''
      }`;
    case 'before':
      return `before ${dv.value}`;
    case 'after':
      return `after ${dv.value}`;
    case 'between':
      return `${dv.from}–${dv.to}`;
  }
}

function fallback(value: string | undefined | null): string {
  return value && value.trim().length > 0 ? value : '—';
}

interface RowProps {
  label: string;
  children: React.ReactNode;
}

function MetadataRow({ label, children }: RowProps) {
  return (
    <Stack direction="row" spacing={2} sx={{ alignItems: 'baseline' }}>
      <Typography
        variant="caption"
        component="dt"
        color="text.secondary"
        sx={{ minWidth: 140, textTransform: 'uppercase', letterSpacing: 0.5 }}
      >
        {label}
      </Typography>
      <Typography variant="body2" component="dd" sx={{ margin: 0, flex: 1 }}>
        {children}
      </Typography>
    </Stack>
  );
}

export interface SourceMetadataProps {
  frontmatter: SourceFrontmatter;
}

export function SourceMetadata({ frontmatter }: SourceMetadataProps) {
  const authorMatch = frontmatter.author?.match(AUTHOR_PERSON_REF);
  const authorPersonId = authorMatch?.[1];
  const authorAlias = authorMatch?.[2]?.trim();
  // P17: resolve the linked Person's display_name when there's no inline
  // alias. usePersonName returns null while loading; EntityLink then shows
  // the id, which upgrades in-place once the query resolves.
  const resolvedAuthorName = usePersonName(authorAlias ? undefined : authorPersonId);
  const tags = frontmatter.tags ?? [];

  return (
    <Box component="dl" sx={{ display: 'flex', flexDirection: 'column', gap: 1, margin: 0 }}>
      <MetadataRow label="Title">{fallback(frontmatter.title)}</MetadataRow>
      <MetadataRow label="Type">{fallback(frontmatter.source_type)}</MetadataRow>
      <MetadataRow label="Author">
        {authorPersonId ? (
          <EntityLink id={authorPersonId} displayName={authorAlias ?? resolvedAuthorName} />
        ) : (
          fallback(frontmatter.author)
        )}
      </MetadataRow>
      <MetadataRow label="Date">
        {formatDateValue(frontmatter.date_published)}
      </MetadataRow>
      <MetadataRow label="Repository">{fallback(frontmatter.repository)}</MetadataRow>
      <MetadataRow label="Visibility">{frontmatter.visibility}</MetadataRow>
      <MetadataRow label="Tags">
        {tags.length === 0 ? (
          '—'
        ) : (
          <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', gap: 0.5 }}>
            {tags.map((t) => (
              <Chip key={t} label={t} size="small" variant="outlined" />
            ))}
          </Stack>
        )}
      </MetadataRow>
      {frontmatter.ancestry_source_id && (
        <MetadataRow label="Ancestry ID">
          <Typography component="code" variant="caption" sx={{ fontFamily: 'monospace' }}>
            {frontmatter.ancestry_source_id}
          </Typography>
        </MetadataRow>
      )}
    </Box>
  );
}
