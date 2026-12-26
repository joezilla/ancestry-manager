import {
  Box,
  Button,
  Card,
  IconButton,
  Skeleton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import AddLinkIcon from '@mui/icons-material/AddLink';
import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { EntityLink, Icon, ProblemDetailsDisplay, SectionHeading } from '../../ui';
import { getSourceById } from '../../api/entities';
import type { ApiResult } from '../../api';
import { PromoteToEvidenceDialog } from './PromoteToEvidenceDialog';
import { PendingReviewChip } from './PendingReviewChip';
import { usePersonName } from '../source/use-person-name';
import { SourceUploadModal } from './modals';
import type { Backlink } from '../backlinks/types';
import type { SourceResponse } from './types';
import { Can } from '../../auth/Can';

/**
 * Story 12.3 — EvidenceTab.
 *
 * Source-grouped view of every Source that references this Person, plus
 * a tag-match section (Story 6.4) and a "sources that mention but aren't
 * wired" callout.
 *
 * **Delete affordances are disabled** because `update_source_metadata`'s
 * EDITABLE_FIELDS whitelist doesn't include `evidence` — patching the
 * evidence array would 400 at the server boundary. The buttons render
 * for design fidelity with a tooltip pointing at the gap.
 *
 * Story 6.4 tag-match Promote integration tests migrate here from
 * PersonView.test.tsx — the rendered DOM emits the same
 * `Promote tag-match to Evidence` button label and `Matched on:` dialog
 * caption so the assertions transfer without rewrite.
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
  const [openFor, setOpenFor] = useState<Backlink | null>(null);
  const [stagedEvidenceByRow, setStagedEvidenceByRow] = useState<Record<string, string>>({});
  // Story 12.7 — SourceUploadModal trigger state.
  const [addSourceOpen, setAddSourceOpen] = useState(false);

  // Group explicit-link Sources (S- prefix only).
  const explicitSources = (backlinks ?? []).filter(
    (b) => b.link_kind === 'explicit' && b.source_id.startsWith('S-'),
  );
  const tagMatches = (backlinks ?? []).filter((b) => b.link_kind === 'tag_match');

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

  // "Sources that mention but aren't wired to a conclusion" — tag-match
  // sources that aren't already in the explicit-link set.
  const explicitIds = new Set(explicitSources.map((b) => b.source_id));
  const mentionedNotWired = tagMatches.filter(
    (b) => b.source_id.startsWith('S-') && !explicitIds.has(b.source_id),
  );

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
      {uniqueSourceIds.length === 0 && tagMatches.length === 0 && (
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

      {/* "Sources that mention but aren't yet wired to a conclusion" callout */}
      {mentionedNotWired.length > 0 && (
        <Card
          data-testid="evidence-tab-mentions-callout"
          sx={{
            mt: 3,
            p: 2,
            backgroundColor: 'var(--secondary-95)',
            border: '1px dashed var(--secondary-70)',
          }}
        >
          <Typography variant="overline" sx={{ color: 'var(--secondary-30)' }}>
            Sources that mention {personDisplayName ?? 'this person'} but aren't yet wired to a conclusion
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5, color: 'var(--fg-2)' }}>
            These sources share tags with this person but no Evidence row cites them yet.
          </Typography>
          <Can cap="write">
            <Tooltip title="Extracting facts from sources arrives in Story 12.7 (modals)">
              <span>
                <Button
                  size="small"
                  variant="outlined"
                  disabled
                  startIcon={<Icon name="auto_awesome" />}
                  sx={{ mt: 1 }}
                >
                  Extract facts
                </Button>
              </span>
            </Tooltip>
          </Can>
        </Card>
      )}

      {/* Tag-match (Story 6.4) Promote section */}
      {tagMatches.length > 0 && (
        <Box data-testid="evidence-tab-tag-matches" sx={{ mt: 3 }}>
          <Typography variant="overline" sx={{ color: 'var(--fg-3)', display: 'block', mb: 1 }}>
            Possibly related sources (matched by tag)
          </Typography>
          <Stack spacing={1}>
            {tagMatches.map((bl, idx) => {
              // Review patch: include `idx` in the rowKey so duplicate
              // (source_id, link_kind) tag-match rows from per-tag backend
              // emissions don't collide on a single React key.
              const rowKey = `${bl.source_id}|${bl.link_kind}|${idx}`;
              const stagedReq = stagedEvidenceByRow[rowKey];
              const isSourceRow = bl.source_id.startsWith('S-');
              return (
                <Stack
                  key={rowKey}
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                  data-testid={`tag-match-row-${bl.source_id}`}
                >
                  <Typography variant="body2" component="span">
                    <EntityLink id={bl.source_id} displayName={bl.display_name} />
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    (tag match)
                  </Typography>
                  {isSourceRow && !stagedReq && (
                    <Can cap="write">
                      <Tooltip title="Promote tag-match to an explicit Evidence claim">
                        <IconButton
                          size="small"
                          onClick={() => setOpenFor(bl)}
                          aria-label={`Promote tag-match to Evidence: ${bl.source_id}`}
                        >
                          <AddLinkIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Can>
                  )}
                  {stagedReq && (
                    <PendingReviewChip
                      requestId={stagedReq}
                      scope={{ entityType: 'person', entityId: personId }}
                      proposedReasoning={`Promote tag-match (${bl.source_id} → ${personId}) to explicit Evidence claim`}
                      onResolved={() => {
                        setStagedEvidenceByRow((prev) => {
                          const next = { ...prev };
                          delete next[rowKey];
                          return next;
                        });
                      }}
                    />
                  )}
                </Stack>
              );
            })}
          </Stack>
        </Box>
      )}

      {openFor && (
        <PromoteToEvidenceDialog
          open
          sourceId={openFor.source_id}
          sourceDisplayName={openFor.display_name}
          sourceTags={openFor.source_tags}
          matchedTags={openFor.matched_tags}
          personId={personId}
          personDisplayName={personDisplayName}
          onClose={() => setOpenFor(null)}
          onStaged={(requestId, sourceId) => {
            // Match the same composite key shape we render with above so
            // PendingReviewChip resolves the right row. Find idx of the
            // currently-open backlink by reference identity.
            const idx = (backlinks ?? []).findIndex(
              (b) => b === openFor,
            );
            const rowKey = `${sourceId}|tag_match|${idx >= 0 ? idx : 0}`;
            setStagedEvidenceByRow((prev) => ({ ...prev, [rowKey]: requestId }));
            setOpenFor(null);
          }}
        />
      )}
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
        <Can cap="write">
          <Tooltip title="Source-evidence deletion arrives in a future story (requires update_source_metadata to whitelist `evidence`)">
            <span>
              <IconButton
                size="small"
                disabled
                aria-label={`Delete source backlink: ${sourceId}`}
              >
                <Icon name="delete" />
              </IconButton>
            </span>
          </Tooltip>
        </Can>
      </Box>

      {evidenceRows.length === 0 ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          No Evidence row in this source cites {personId} directly.
        </Typography>
      ) : (
        <Stack spacing={1} sx={{ mt: 1 }}>
          {evidenceRows.map((ev) => (
            <EvidenceRow
              key={ev.id}
              evidenceId={ev.id}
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
  evidenceId: string;
  statement: string;
  subjectRefs: string[];
}

function EvidenceRow({ evidenceId, statement, subjectRefs }: EvidenceRowProps) {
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
      <Can cap="write">
        <Tooltip title="Evidence deletion arrives in a future story (requires update_source_metadata to whitelist `evidence`)">
          <span>
            <IconButton size="small" disabled aria-label={`Delete evidence row: ${evidenceId}`}>
              <Icon name="delete" />
            </IconButton>
          </span>
        </Tooltip>
      </Can>
    </Box>
  );
}

function SubjectChip({ id }: { id: string }) {
  const name = usePersonName(id);
  return <EntityLink id={id} displayName={name} />;
}
