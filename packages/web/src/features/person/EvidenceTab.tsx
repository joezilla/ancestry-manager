import { Box, Button, Card, Skeleton, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { EntityLink, Icon, ProblemDetailsDisplay, SectionHeading } from '../../ui';
import { getSourceById } from '../../api/entities';
import type { ApiResult } from '../../api';
import { usePersonName } from '../source/use-person-name';
import { SourceUploadModal } from './modals';
import type { Backlink } from '../backlinks/types';
import type { SourceResponse } from './types';
import { Can } from '../../auth/Can';

/**
 * Story 12.3 — EvidenceTab.
 *
 * Source-grouped view of every Source that references this Person.
 *
 * Rootline 2.0 (owner decision 2026-12-30): the "matched by tag" list and the
 * "sources that mention but aren't wired" callout built on it are gone. Broad
 * tags matched thousands of records, which made the tab useless and slow.
 * The disabled "delete arrives in a future story" buttons are gone too
 * (docs/ui/ui-rules.md §1.5: no controls that do nothing).
 */

export interface EvidenceTabProps {
  personId: string;
  backlinks: Backlink[] | undefined;
  backlinksError: unknown;
  personDisplayName: string | null;
  isLoading: boolean;
}

export function EvidenceTab({
  personId,
  backlinks,
  backlinksError,
  personDisplayName,
  isLoading,
}: EvidenceTabProps) {
  // Story 12.7 — SourceUploadModal trigger state.
  const [addSourceOpen, setAddSourceOpen] = useState(false);

  // Group explicit-link Sources (S- prefix only).
  const explicitSources = (backlinks ?? []).filter(
    (b) => b.link_kind === 'explicit' && b.source_id.startsWith('S-'),
  );

  // Fetch each explicit source's full frontmatter (for the evidence[] array).
  const uniqueSourceIds = Array.from(new Set(explicitSources.map((b) => b.source_id)));
  const sourceQueries = useQueries({
    queries: uniqueSourceIds.map((sid) => ({
      queryKey: ['source', sid] as const,
      queryFn: () => getSourceById(sid),
      staleTime: 5 * 60 * 1000,
    })),
  });
  type SourceQuery = UseQueryResult<ApiResult<SourceResponse>>;

  if (isLoading) {
    return (
      <Box data-testid="tab-content-evidence">
        <Skeleton variant="rectangular" height={120} sx={{ mb: 2 }} />
        <Skeleton variant="rectangular" height={120} />
      </Box>
    );
  }
  if (backlinksError) {
    return (
      <Box data-testid="tab-content-evidence">
        <ProblemDetailsDisplay error={backlinksError} />
      </Box>
    );
  }

  return (
    <Box data-testid="tab-content-evidence">
      {/* Header */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          mb: 2,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5 }}>
          <SectionHeading flush meta={<>{uniqueSourceIds.length} source{uniqueSourceIds.length === 1 ? '' : 's'}</>}>
            Evidence
          </SectionHeading>
        </Box>
        <Can cap="write">
          <Button
            variant="outlined"
            size="small"
            startIcon={<Icon name="add" />}
            onClick={() => setAddSourceOpen(true)}
            data-testid="evidence-add-source"
          >
            Add source
          </Button>
        </Can>
      </Box>

      <SourceUploadModal
        open={addSourceOpen}
        onClose={() => setAddSourceOpen(false)}
        focalPersonId={personId}
        focalPersonName={personDisplayName}
      />

      {/* Source cards (explicit links only — these are the "wired" sources) */}
      {uniqueSourceIds.length === 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          No sources cite this person yet.
        </Typography>
      )}

      {uniqueSourceIds.map((sourceId, idx) => {
        const q = sourceQueries[idx] as SourceQuery | undefined;
        const source = q?.data?.data ?? null;
        return (
          <SourceCard
            key={sourceId}
            sourceId={sourceId}
            source={source}
            personId={personId}
          />
        );
      })}

    </Box>
  );
}

interface SourceCardProps {
  sourceId: string;
  source: SourceResponse | null;
  personId: string;
}

function SourceCard({ sourceId, source, personId }: SourceCardProps) {
  const title =
    source?.frontmatter.title ??
    source?.frontmatter.display_name ??
    null;
  const evidenceRows = (source?.frontmatter.evidence ?? []).filter((ev) =>
    (ev.subject_refs ?? []).includes(personId),
  );

  return (
    <Card
      variant="outlined"
      data-testid={`source-card-${sourceId}`}
      sx={{ p: 1.5, mb: 1.5 }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography variant="h6" component="h3" sx={{ m: 0, minWidth: 0 }}>
          <EntityLink id={sourceId} displayName={title} />
        </Typography>
      </Box>

      {evidenceRows.length === 0 ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          No Evidence row in this source cites this person directly.
        </Typography>
      ) : (
        <Stack spacing={1} sx={{ mt: 1 }}>
          {evidenceRows.map((ev) => (
            <EvidenceRow
              key={ev.id}
              statement={ev.statement}
              subjectRefs={ev.subject_refs ?? []}
            />
          ))}
        </Stack>
      )}
    </Card>
  );
}

interface EvidenceRowProps {
  statement: string;
  subjectRefs: string[];
}

function EvidenceRow({ statement, subjectRefs }: EvidenceRowProps) {
  // The record's words first (14 px), then who it is about as a quiet
  // 13 px line — the same order as the Source page's evidence cards.
  return (
    <Box sx={{ pl: 2, borderLeft: '3px solid var(--neutral-90)', display: 'flex', gap: 1, alignItems: 'flex-start' }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ color: 'var(--fg-1)', lineHeight: 1.6 }}>
          {statement}
        </Typography>
        {subjectRefs.length > 0 && (
          <Typography variant="caption" component="div" sx={{ color: 'var(--fg-3)', mt: 0.5 }}>
            About{' '}
            {subjectRefs.map((id, i) => (
              <Box component="span" key={id}>
                {i > 0 && ', '}
                <SubjectChip id={id} />
              </Box>
            ))}
          </Typography>
        )}
      </Box>
    </Box>
  );
}

function SubjectChip({ id }: { id: string }) {
  const name = usePersonName(id);
  return <EntityLink id={id} displayName={name} />;
}
