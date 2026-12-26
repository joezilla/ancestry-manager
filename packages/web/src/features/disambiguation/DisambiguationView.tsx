import { useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import {
  EntityLink,
  Icon,
  ProblemDetailsDisplay,
  ProvenanceBadge,
} from '../../ui';
import { newRequestId } from '../../api';
import { queryBySlug } from '../../api/entities';
import type { EntityRow } from '../person/types';
import { PendingReviewChip } from '../person/PendingReviewChip';
import { useMarkDisambiguationRelation } from './use-mark-disambiguation-relation';
import { Can } from '../../auth/Can';

/**
 * Story 5.3 — Disambiguation view.
 *
 * Renders all Persons whose `slugifyDisplayName(display_name) === slug`
 * (server-side slug filter). Lets the user mark any pair as either
 * "different" (suppress merge-suggester) or "candidate same" (queue for
 * merge consideration with a reasoning note).
 *
 * Edge cases (per AC8):
 *   - 0 matches: "No people with this name found."
 *   - 1 match: "No conflicts for {display_name}."
 *   - ≥2 matches: full table + action buttons per pair.
 */

export interface DisambiguationViewProps {
  readonly slug: string;
}

interface PairTarget {
  /** Source entity ("from"). */
  readonly a: EntityRow;
  /** Target entity ("to"). */
  readonly b: EntityRow;
  readonly relation: 'different' | 'candidate_same';
}

function PendingChipForRelation({
  requestId,
  scope,
  onResolved,
}: {
  requestId: string;
  scope: { entityType: 'person'; entityId: string };
  onResolved: () => void;
}) {
  return (
    <PendingReviewChip
      requestId={requestId}
      scope={scope}
      proposedReasoning="Disambiguation relation"
      onResolved={onResolved}
    />
  );
}

function CandidateReasoningDialog({
  open,
  onClose,
  onConfirm,
  isSubmitting,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (reasoning: string) => void;
  readonly isSubmitting: boolean;
}) {
  const [reasoning, setReasoning] = useState('');
  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (reasoning.trim().length > 0) onConfirm(reasoning);
    }
  }
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" onKeyDown={handleKeyDown}>
      <DialogTitle>Mark as candidate same person</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Record a reasoning note explaining why these two might be the same person.
          Both Persons keep their stable IDs and survive any later merge decision.
        </Typography>
        <TextField
          label="Reasoning"
          value={reasoning}
          onChange={(e) => setReasoning(e.target.value)}
          multiline
          minRows={3}
          fullWidth
          autoFocus
          helperText="e.g., Same dates and birthplace — likely the same person."
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={() => onConfirm(reasoning)}
          disabled={isSubmitting || reasoning.trim().length === 0}
          aria-label="confirm candidate same"
        >
          Mark as candidate (⌘↵)
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PersonRow({
  row,
  others,
  onMarkDifferent,
  onOpenCandidateDialog,
  pendingRequestIdFor,
  onResolved,
}: {
  readonly row: EntityRow;
  readonly others: readonly EntityRow[];
  readonly onMarkDifferent: (target: PairTarget) => void;
  readonly onOpenCandidateDialog: (other: EntityRow) => void;
  readonly pendingRequestIdFor: (otherId: string) => string | null;
  readonly onResolved: (otherId: string) => void;
}) {
  return (
    <Box
      data-person-row={row.id}
      sx={{
        p: 1.5,
        border: '1px solid var(--border-1)',
        borderRadius: 'var(--radius-md, 12px)',
        background: 'var(--surface)',
        boxShadow: 'var(--elev-1)',
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <EntityLink id={row.id} displayName={row.display_name ?? row.id} />
          <Typography
            variant="caption"
            color="text.secondary"
            component="div"
            sx={{ mt: 0.5, fontFamily: 'var(--font-mono)' }}
          >
            {row.id}
          </Typography>
          <ProvenanceBadge
            by={
              row.created_by_kind === 'agent'
                ? { kind: 'agent', model: row.created_by_agent ?? 'unknown' }
                : { kind: 'human' }
            }
          />
        </Box>
      </Stack>
      {others.length > 0 && (
        <Stack
          direction="row"
          spacing={1}
          sx={{ mt: 2, alignItems: 'center', flexWrap: 'wrap' }}
        >
          <Typography variant="caption" color="text.secondary" sx={{ mr: 1 }}>
            Versus:
          </Typography>
          {others.map((other) => {
            const pendingId = pendingRequestIdFor(other.id);
            return (
              <Box
                key={other.id}
                data-pair-target={other.id}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.5,
                  flexWrap: 'wrap',
                }}
              >
                <Chip
                  label={other.id.slice(0, 14) + '…'}
                  size="small"
                  variant="outlined"
                  sx={{ fontFamily: 'var(--font-mono)' }}
                />
                <Can cap="write">
                  <IconButton
                    size="small"
                    onClick={() =>
                      onMarkDifferent({ a: row, b: other, relation: 'different' })
                    }
                    aria-label={`mark ${other.id} as different from ${row.id}`}
                    title="Mark as different people"
                  >
                    <Icon name="block" />
                  </IconButton>
                </Can>
                <Can cap="write">
                  <IconButton
                    size="small"
                    onClick={() => onOpenCandidateDialog(other)}
                    aria-label={`mark ${other.id} as candidate same as ${row.id}`}
                    title="Mark as candidate same person"
                  >
                    <Icon name="link" />
                  </IconButton>
                </Can>
                {pendingId && (
                  <PendingChipForRelation
                    requestId={pendingId}
                    scope={{ entityType: 'person', entityId: row.id }}
                    onResolved={() => onResolved(other.id)}
                  />
                )}
              </Box>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}

export function DisambiguationView({ slug }: DisambiguationViewProps) {
  const query = useQuery({
    queryKey: ['disambiguation', slug],
    queryFn: async () => {
      const result = await queryBySlug({ slug, type: 'person' });
      return result.data;
    },
  });

  // Map of `${a.id}::${b.id}` → request_id for the chip surfacing.
  const [pendingChips, setPendingChips] = useState<Record<string, string>>({});
  const [candidateTarget, setCandidateTarget] = useState<{
    sourceId: string;
    targetId: string;
  } | null>(null);
  const markRelation = useMarkDisambiguationRelation();

  function recordPending(aId: string, bId: string, reqId: string): void {
    setPendingChips((prev) => ({ ...prev, [`${aId}::${bId}`]: reqId }));
  }
  function clearPending(aId: string, bId: string): void {
    setPendingChips((prev) => {
      const { [`${aId}::${bId}`]: _drop, ...rest } = prev;
      void _drop;
      return rest;
    });
  }

  async function handleMarkDifferent(target: PairTarget): Promise<void> {
    const reqId = newRequestId();
    try {
      const result = await markRelation.mutateAsync({
        args: {
          entity_id_a: target.a.id,
          entity_id_b: target.b.id,
          relation: 'different',
        },
        requestId: reqId,
      });
      recordPending(target.a.id, target.b.id, result.data.request_id);
    } catch {
      // Surface via markRelation.isError below.
    }
  }

  async function handleMarkCandidate(
    sourceId: string,
    targetId: string,
    reasoning: string,
  ): Promise<void> {
    const reqId = newRequestId();
    try {
      const result = await markRelation.mutateAsync({
        args: {
          entity_id_a: sourceId,
          entity_id_b: targetId,
          relation: 'candidate_same',
          reasoning,
        },
        requestId: reqId,
      });
      recordPending(sourceId, targetId, result.data.request_id);
      setCandidateTarget(null);
    } catch {
      // Keep the dialog open if mutation throws; user can retry.
    }
  }

  if (query.isLoading) {
    return (
      <Box>
        <Skeleton variant="text" width="50%" height={48} />
        <Skeleton variant="rectangular" height={100} sx={{ mt: 2 }} />
        <Skeleton variant="rectangular" height={100} sx={{ mt: 1 }} />
      </Box>
    );
  }
  if (query.isError) {
    return <ProblemDetailsDisplay error={query.error} />;
  }
  const data = query.data;
  const rows = (data?.rows ?? []) as EntityRow[];

  const displayName = rows[0]?.display_name ?? slug.replace(/-/g, ' ');

  if (rows.length === 0) {
    return (
      <Box>
        <Typography variant="h4" component="h1" sx={{ fontFamily: 'var(--font-display)', mb: 2 }}>
          Disambiguation
        </Typography>
        <Typography variant="body1" color="text.secondary">
          No people with the name &ldquo;{displayName}&rdquo; found in the archive.
        </Typography>
      </Box>
    );
  }

  if (rows.length === 1) {
    return (
      <Box>
        <Typography variant="h4" component="h1" sx={{ fontFamily: 'var(--font-display)', mb: 2 }}>
          Disambiguation — {displayName}
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
          No conflicts. Only one person named &ldquo;{displayName}&rdquo; is in the archive.
        </Typography>
        <Box>
          <EntityLink id={rows[0]!.id} displayName={rows[0]!.display_name ?? rows[0]!.id} />
        </Box>
      </Box>
    );
  }

  return (
    <Box>
      <Typography variant="h4" component="h1" sx={{ fontFamily: 'var(--font-display)', mb: 1 }}>
        Disambiguation — {displayName}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        {rows.length} people share this name. Mark pairs as different (suppress the
        merge-suggester) or as candidate same (record a reasoning note for later
        review).
      </Typography>
      <Stack spacing={2}>
        {rows.map((row) => (
          <PersonRow
            key={row.id}
            row={row}
            others={rows.filter((r) => r.id !== row.id)}
            onMarkDifferent={(target) => void handleMarkDifferent(target)}
            onOpenCandidateDialog={(other) =>
              setCandidateTarget({ sourceId: row.id, targetId: other.id })
            }
            pendingRequestIdFor={(otherId) => pendingChips[`${row.id}::${otherId}`] ?? null}
            onResolved={(otherId) => clearPending(row.id, otherId)}
          />
        ))}
      </Stack>
      {markRelation.isError && (
        <Box sx={{ mt: 2 }}>
          <ProblemDetailsDisplay error={markRelation.error} />
        </Box>
      )}
      <CandidateReasoningDialog
        open={candidateTarget !== null}
        onClose={() => setCandidateTarget(null)}
        onConfirm={(reasoning) => {
          if (candidateTarget !== null) {
            void handleMarkCandidate(
              candidateTarget.sourceId,
              candidateTarget.targetId,
              reasoning,
            );
          }
        }}
        isSubmitting={markRelation.isPending}
      />
    </Box>
  );
}
