import { Box, Skeleton, Typography } from '@mui/material';
import { EntityLink, Icon, ProblemDetailsDisplay, SectionHeading } from '../../ui';
import type { Backlink } from './types';

function iconFor(id: string): string {
  if (id.startsWith('S-')) return 'description';
  if (id.startsWith('P-')) return 'person';
  if (id.startsWith('AR-') || id.startsWith('A-')) return 'inventory_2';
  if (id.startsWith('PL-')) return 'place';
  if (id.startsWith('E-')) return 'event';
  return 'link';
}

export interface BacklinksPanelProps {
  backlinks: Backlink[] | undefined;
  isLoading?: boolean;
  /**
   * Story 2.4: widened from `ApiError | null` to `unknown` so any error shape
   * passes cleanly to ProblemDetailsDisplay (which normalizes them).
   */
  error?: unknown;
  /**
   * The record whose backlinks these are. Kept for callers; since Rootline 2.0
   * the panel no longer needs them (they served the tag-match promote flow).
   */
  targetId?: string | undefined;
  targetType?: 'person' | 'source' | 'artifact' | 'place' | 'event' | undefined;
  targetDisplayName?: string | null | undefined;
}

/**
 * The records that link to this one directly (`[[type:ID]]` references,
 * evidence citing a person, …), by name.
 *
 * Rootline 2.0 (owner decision 2026-12-30): records that merely share a tag
 * are no longer listed. Broad tags matched thousands of records, which made
 * the list useless and pages slow; browse by tag in Categories instead.
 */
export function BacklinksPanel({ backlinks, isLoading = false, error = null }: BacklinksPanelProps) {
  const links = [...(backlinks ?? [])]
    .filter((b) => b.link_kind === 'explicit')
    .sort((a, b) => (a.display_name ?? a.source_id).localeCompare(b.display_name ?? b.source_id));

  return (
    <Box component="section" aria-labelledby="backlinks-heading">
      <SectionHeading id="backlinks-heading" {...(links.length > 0 ? { count: links.length } : {})}>
        Backlinks
      </SectionHeading>
      {isLoading ? (
        <Box>
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} variant="text" width={`${70 - i * 12}%`} />
          ))}
        </Box>
      ) : error ? (
        <ProblemDetailsDisplay error={error} />
      ) : links.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No backlinks.
        </Typography>
      ) : (
        <Box component="ul" sx={{ m: 0, p: 0 }}>
          {links.map((bl) => (
            <Box
              component="li"
              key={bl.source_id}
              data-link-kind={bl.link_kind}
              sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, py: 0.625, listStyle: 'none' }}
            >
              <Box component="span" sx={{ display: 'inline-flex', color: 'var(--fg-3)', mt: '1px', flex: 'none', '& .material-symbols-rounded': { fontSize: 18 } }}>
                <Icon name={iconFor(bl.source_id)} aria-hidden />
              </Box>
              <Typography variant="body2" component="span" sx={{ flex: 1, minWidth: 0 }}>
                <EntityLink id={bl.source_id} displayName={bl.display_name} />
              </Typography>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
