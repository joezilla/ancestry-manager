import { Box, Paper, Typography } from '@mui/material';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { usePersonDetail } from './use-person-detail';
import { EnrichedIdentityHeader } from './EnrichedIdentityHeader';
import { TabBarV2, type PersonTabId } from './TabBarV2';
import { OverviewTab } from './OverviewTab';
import { FactsTab } from './FactsTab';
import { StagedWritesBanner } from './StagedWritesBanner';
import { BacklinksPanel } from './BacklinksPanel';
import { ApiError, ERROR_TYPES } from '../../api';
import { listStagedWrites } from '../../api/entities';
import { ProblemDetailsDisplay } from '../../ui';
import { distinctSourceIds } from './conclusion-helpers';
import type { Backlink, PersonFrontmatter } from './types';

/**
 * Story 12.1 — Person page surface.
 *
 * Layout: identity header → staged-writes banner → sticky tab bar → tab body.
 * The OverviewTab is wired; the other six tabs render placeholder cards
 * pointing at their owning future stories (12.2 / 12.3).
 *
 * `FactsPanel` and `BacklinksPanel` are intentionally not rendered here —
 * Story 12.2 replaces FactsPanel with `<TimelineV2>`, and Story 12.3 absorbs
 * BacklinksPanel content into the Evidence tab.
 */
export function PersonView() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { entityQuery, backlinksQuery } = usePersonDetail(id);
  const [tab, setTab] = useState<PersonTabId>('overview');

  // Story 12.1 P10 (review): wire the Review queue tab badge to the
  // staged-writes query result. Uses the SAME cache key as
  // `<StagedWritesBanner>`, so this read is free (TanStack Query
  // deduplicates by key). Hook MUST be called before the error
  // early-return below to satisfy React's rules-of-hooks.
  const stagedWritesQuery = useQuery({
    queryKey: ['staged-writes', 'by-target', id, 'proposed'] as const,
    queryFn: () =>
      listStagedWrites({
        target_entity: id,
        status: ['proposed'],
        limit: 50,
      }),
    enabled: typeof id === 'string' && id.length > 0,
    staleTime: 30 * 1000,
  });

  if (entityQuery.isError) {
    const err = entityQuery.error;
    const apiErr = err instanceof ApiError ? err : null;
    if (apiErr && apiErr.problem.type === ERROR_TYPES.not_found) {
      return <NotFoundSurface id={id} />;
    }
    return <ProblemDetailsDisplay error={err} />;
  }

  const person = entityQuery.data?.data.frontmatter;
  const backlinks = backlinksQuery.data?.data.backlinks;

  const isLoading = entityQuery.isLoading;
  const factsCount = person?.conclusions?.length ?? 0;
  const familyCount = person?.relations?.length ?? 0;
  const evidenceCount = countDistinctSources(person?.conclusions);
  const notesCount = countNoteSections(entityQuery.data?.data.body ?? '');
  const reviewCount = stagedWritesQuery.data?.data.total ?? 0;

  return (
    <Box>
      <EnrichedIdentityHeader
        person={person}
        isLoading={isLoading}
        onEditProfile={() => navigate(`/people/${id ?? ''}/edit`)}
      />
      {id && <StagedWritesBanner personId={id} />}
      <TabBarV2
        active={tab}
        onChange={setTab}
        counts={{
          facts: factsCount,
          family: familyCount,
          evidence: evidenceCount,
          // Story 12.3 wires custody-chain reverse lookup; 0 for 12.1.
          heirlooms: 0,
          notes: notesCount,
          review: reviewCount,
        }}
      />
      <TabBody
        tab={tab}
        personId={id}
        person={person}
        backlinks={backlinks}
        backlinksQuery={backlinksQuery}
        personDisplayName={person?.display_name ?? null}
        isLoading={isLoading}
        onJumpToTab={(t) => setTab(t)}
      />
    </Box>
  );
}

// Story 12.1 P22 (review): replaced the conditional `infer never` shape
// with explicit imports — the original silently degraded to `never` if
// the upstream hook ever changed its data shape, masking type errors
// behind a runtime "no person ever rendered" surface.
interface TabBodyProps {
  tab: PersonTabId;
  personId: string | undefined;
  person: PersonFrontmatter | undefined;
  backlinks: Backlink[] | undefined;
  backlinksQuery: UseQueryResult<{ data: { backlinks: Backlink[] } }>;
  personDisplayName: string | null;
  isLoading: boolean;
  onJumpToTab: (id: Exclude<PersonTabId, 'overview' | 'lifestory'>) => void;
}

function TabBody({
  tab,
  personId,
  person,
  backlinks,
  backlinksQuery,
  personDisplayName,
  isLoading,
  onJumpToTab,
}: TabBodyProps) {
  if (tab === 'overview') {
    return (
      <OverviewTab
        person={person}
        backlinks={backlinks}
        isLoading={isLoading}
        onJumpToTab={onJumpToTab}
      />
    );
  }
  // Story 12.2: Facts tab replaces the prior placeholder.
  if (tab === 'facts') {
    return <FactsTab person={person} isLoading={isLoading} />;
  }
  // Story 12.1 P6 (review): Evidence tab temporarily renders the existing
  // BacklinksPanel inside the placeholder so Story 6.4's tag-match →
  // Promote integration tests keep their assertion targets. Story 12.3
  // replaces this with the full Source-grouped Evidence view.
  if (tab === 'evidence') {
    return (
      <Paper
        variant="outlined"
        data-testid="tab-placeholder-evidence"
        sx={{ p: 4, backgroundColor: 'var(--surface)' }}
      >
        <Typography variant="overline" sx={{ color: 'var(--fg-3)', display: 'block', mb: 2 }}>
          Coming in Story 12.3 — interim backlinks panel below
        </Typography>
        <Typography variant="body2" sx={{ color: 'var(--fg-2)', mb: 3 }}>
          Three-layer evidence chain (Source → Evidence rows → conclusions) arrives in Story 12.3.
        </Typography>
        <BacklinksPanel
          backlinks={backlinks}
          isLoading={backlinksQuery.isLoading}
          error={backlinksQuery.error}
          targetId={personId}
          targetType="person"
          targetDisplayName={personDisplayName}
        />
      </Paper>
    );
  }
  return <PlaceholderCard tab={tab} />;
}

const PLACEHOLDER_COPY: Record<Exclude<PersonTabId, 'overview'>, { story: string; body: string }> = {
  facts: {
    story: 'Story 12.2',
    body: 'LifeArc, Timeline, ConflictCard, and EvidencePeek arrive in Story 12.2.',
  },
  family: {
    story: 'Story 12.3',
    body: 'FamilyCards (parents / spouse / children / siblings / extended) arrive in Story 12.3.',
  },
  evidence: {
    story: 'Story 12.3',
    body: 'Three-layer evidence chain (Source → Evidence rows → conclusions) arrives in Story 12.3.',
  },
  heirlooms: {
    story: 'Story 12.3',
    body: 'Heirlooms with custody-chain ribbon arrive in Story 12.3.',
  },
  notes: {
    story: 'Story 12.3',
    body: 'Notes feed with inline citation pills arrives in Story 12.3.',
  },
  review: {
    story: 'Story 12.3',
    body: 'Person-scoped review queue with full Accept / Reject / Spot-check actions arrives in Story 12.3.',
  },
  lifestory: {
    story: 'future',
    body: 'The Life story narrative is locked.',
  },
};

function PlaceholderCard({ tab }: { tab: Exclude<PersonTabId, 'overview'> }) {
  const copy = PLACEHOLDER_COPY[tab];
  return (
    <Paper
      variant="outlined"
      data-testid={`tab-placeholder-${tab}`}
      sx={{ p: 4, textAlign: 'center', backgroundColor: 'var(--surface)' }}
    >
      <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
        Coming in {copy.story}
      </Typography>
      <Typography variant="body1" sx={{ color: 'var(--fg-2)', mt: 1 }}>
        {copy.body}
      </Typography>
    </Paper>
  );
}

function NotFoundSurface({ id }: { id: string | undefined }) {
  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Person not found
      </Typography>
      <Typography variant="body1" color="text.secondary">
        No Person entity exists for id {id ?? '(missing)'} in the archive.
      </Typography>
    </Box>
  );
}

// Story 12.1 P-MED7 (review): shared helper lives in conclusion-helpers.
function countDistinctSources(
  conclusions: { evidence_refs?: string[] }[] | undefined,
): number {
  return distinctSourceIds(conclusions).size;
}

// Story 12.1 P-MED5 (review): match `## Note`, `## Notes`, `## Note 1`,
// `##  Note` (extra whitespace), but NOT `## Notebook`. Trailing word
// chars before a non-word boundary are allowed for plurals/numbering.
function countNoteSections(body: string): number {
  const matches = body.match(/^##\s+Notes?(?:\b|$)/gm);
  return matches ? matches.length : 0;
}
