import { Box, Paper, Typography } from '@mui/material';
import { useCallback } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { usePersonDetail } from './use-person-detail';
import { EnrichedIdentityHeader } from './EnrichedIdentityHeader';
import { TabBarV2, parsePersonTab, type PersonTabId } from './TabBarV2';
import { OverviewTab } from './OverviewTab';
import { FactsTab } from './FactsTab';
import { FamilyTab, FAMILY_KIND_WHITELIST } from './FamilyTab';
import { EvidenceTab } from './EvidenceTab';
import { HeirloomsTab } from './HeirloomsTab';
import { DocumentsTab, personDocumentsKey } from './DocumentsTab';
import { getPersonDocuments } from '../../api/collections';
import { GalleryTab } from './GalleryTab';
import { TodoList, todosKey } from '../todos/TodoList';
import { listTodos } from '../../api/todos';
import { NotesTab, countParsedNotes } from './NotesTab';
import { ReviewQueueTab } from './ReviewQueueTab';
import { StagedWritesBanner } from './StagedWritesBanner';
import { ApiError, ERROR_TYPES } from '../../api';
import { listStagedWrites } from '../../api/entities';
import { ProblemDetailsDisplay } from '../../ui';
import { distinctSourceIds } from './conclusion-helpers';
import type { Backlink } from '../backlinks/types';
import type { PersonFrontmatter } from './types';

/**
 * Story 12.1 — Person page surface.
 *
 * Layout: identity header → staged-writes banner → sticky tab bar → tab body.
 * Story 12.2 wired the Facts tab. Story 12.3 wires the remaining 5 tabs
 * (Family / Evidence / Heirlooms / Notes / Review queue).
 *
 * `FactsPanel` and `BacklinksPanel` are intentionally not rendered here —
 * the new tab components replace them.
 */
export function PersonView() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { entityQuery, backlinksQuery } = usePersonDetail(id);
  // The open tab lives in the URL (`?tab=facts`) so it can be linked to and
  // survives a refresh. Overview is the default and keeps the URL clean.
  // `replace` so switching tabs doesn't fill the back-button history.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parsePersonTab(searchParams.get('tab'));
  const setTab = useCallback(
    (next: PersonTabId) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (next === 'overview') params.delete('tab');
          else params.set('tab', next);
          return params;
        },
        { replace: true, preventScrollReset: true },
      );
    },
    [setSearchParams],
  );

  // Story 12.1 P10 (review): wire the Review queue tab badge to the
  // staged-writes query result. Same cache key as <StagedWritesBanner>
  // and Story 12.3's <ReviewQueueTab>, so this read is free.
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

  // Story 22.1 — open to-dos for the tab badge (shares the To-dos tab's cache).
  const todosQuery = useQuery({
    queryKey: todosKey(id, 'open'),
    queryFn: ({ signal }) => listTodos({ subject: id!, status: ['open'], limit: 500 }, { signal }),
    enabled: typeof id === 'string' && id.length > 0,
  });

  // Documents tab badge (shares the tab's "all roles" cache).
  const documentsQuery = useQuery({
    queryKey: personDocumentsKey(id ?? '', null),
    queryFn: ({ signal }) => getPersonDocuments(id!, undefined, { signal }),
    enabled: typeof id === 'string' && id.length > 0,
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
  // Story 8.5 review patch P6: type-guard body at the boundary so a malformed
  // server response (non-string) can't crash EntityBodyContent's .trim() call.
  const rawBody = entityQuery.data?.data.body;
  const body = typeof rawBody === 'string' ? rawBody : '';

  const isLoading = entityQuery.isLoading;
  const factsCount = person?.conclusions?.length ?? 0;
  // Review patch: only count relation kinds that FamilyTab renders, so
  // the badge agrees with the on-tab section count.
  const familyCount = (person?.relations ?? []).filter((r) =>
    FAMILY_KIND_WHITELIST.includes(r.kind),
  ).length;
  const evidenceCount = countDistinctSources(person?.conclusions);
  const notesCount = countParsedNotes(body);
  const reviewCount = stagedWritesQuery.data?.data.total ?? 0;
  const openTodos = todosQuery.data?.data.total ?? 0;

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
          documents: documentsQuery.data?.data.total ?? 0,
          gallery: galleryCount(person),
          // Story 12.3: heirlooms count remains 0 in the tab badge — the
          // client-side reverse-walk happens inside <HeirloomsTab> only
          // when that tab is active. A future server-side
          // get_artifacts_by_custodian helper would let us surface the
          // count up here without paying the fetch on every page load.
          heirlooms: 0,
          notes: notesCount,
          todos: openTodos,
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
        body={body}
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
  body: string;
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
  body,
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
        body={body}
      />
    );
  }
  if (tab === 'facts') {
    return <FactsTab person={person} isLoading={isLoading} />;
  }
  if (tab === 'family') {
    return <FamilyTab person={person} isLoading={isLoading} />;
  }
  if (tab === 'evidence' && personId) {
    return (
      <EvidenceTab
        personId={personId}
        backlinks={backlinks}
        backlinksError={backlinksQuery.error}
        personDisplayName={personDisplayName}
        isLoading={isLoading || backlinksQuery.isLoading}
      />
    );
  }
  if (tab === 'gallery') {
    return <GalleryTab person={person} isLoading={isLoading} />;
  }
  if (tab === 'documents' && personId) {
    return <DocumentsTab personId={personId} />;
  }
  if (tab === 'heirlooms' && personId) {
    return <HeirloomsTab personId={personId} isLoading={isLoading} />;
  }
  if (tab === 'notes') {
    return <NotesTab person={person} body={body} isLoading={isLoading} />;
  }
  if (tab === 'todos' && personId) {
    return <TodoList subject={personId} />;
  }
  if (tab === 'review' && personId) {
    return <ReviewQueueTab personId={personId} isLoading={isLoading} />;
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
  todos: {
    story: 'Story 22.1',
    body: 'Things still missing or inconsistent about this person.',
  },
  documents: {
    story: 'Collections',
    body: 'Documents this person wrote, received or is mentioned in.',
  },
  gallery: {
    story: 'Story 21.6',
    body: "The person's pictures and documents.",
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

/** Story 21.6 — gallery badge: own media plus media only on facts. */
function galleryCount(person: PersonFrontmatter | undefined): number {
  if (!person) return 0;
  const ids = new Set((person.attachments ?? []).map((a) => a.attachment_id));
  for (const c of person.conclusions ?? []) for (const id of c.attachment_ids ?? []) ids.add(id);
  return ids.size;
}

