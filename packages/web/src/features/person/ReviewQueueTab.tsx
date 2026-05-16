import {
  Box,
  Button,
  Card,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Icon, SuretyMeter } from '../../ui';
import {
  approveStagedWrite,
  getPersonById,
  getStagedWrite,
  listStagedWrites,
  rejectStagedWrite,
  type StagedWriteDetailDto,
  type StagedWriteRowDto,
} from '../../api/entities';
import { newRequestId } from '../../api/types';
import type { Conclusion, Surety } from './types';

/**
 * Story 12.3 — ReviewQueueTab.
 *
 * Person-scoped staged-write list. Reuses the
 * `['staged-writes', 'by-target', personId, 'proposed']` cache key shared
 * with Story 12.1's StagedWritesBanner and Story 12.2's tab badge so
 * Accept/Reject here invalidates all three surfaces.
 *
 * Diff rendering is restricted to update_* operations; other op types
 * (create_*, mark_disambiguation_relation, bulk_*) render a "Detailed
 * diff not available for this operation" caption and the raw payload as
 * a <pre> block.
 *
 * Spot-check opens the full /review-queue/<request_id> in a new tab.
 */

const SURETY_VALUES: ReadonlyArray<Surety> = [
  'negligible',
  'low',
  'medium',
  'high',
  'certain',
];

function isSurety(value: unknown): value is Surety {
  return typeof value === 'string' && (SURETY_VALUES as readonly string[]).includes(value);
}

export interface ReviewQueueTabProps {
  personId: string;
  isLoading: boolean;
}

export function ReviewQueueTab({ personId, isLoading }: ReviewQueueTabProps) {
  const listQuery = useQuery({
    queryKey: ['staged-writes', 'by-target', personId, 'proposed'] as const,
    queryFn: () =>
      listStagedWrites({
        target_entity: personId,
        status: ['proposed'],
        limit: 50,
      }),
    enabled: typeof personId === 'string' && personId.length > 0,
    staleTime: 30 * 1000,
  });

  const rows: StagedWriteRowDto[] = listQuery.data?.data.rows ?? [];

  // Fetch full detail per row (per-request cache key).
  const detailQueries = useQueries({
    queries: rows.map((row) => ({
      queryKey: ['staged-write', row.request_id] as const,
      queryFn: () => getStagedWrite(row.request_id),
      staleTime: 30 * 1000,
    })),
  });

  if (isLoading || listQuery.isLoading) {
    return (
      <Box data-testid="tab-content-review">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} variant="rectangular" height={120} sx={{ mb: 1.5 }} />
        ))}
      </Box>
    );
  }

  if (rows.length === 0) {
    return (
      <Box data-testid="tab-content-review">
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5, mb: 2 }}>
          <Typography variant="h5" component="h2" sx={{ fontFamily: 'var(--font-display)' }}>
            Review queue
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
            0 proposals
          </Typography>
        </Box>
        <Typography color="text.secondary">
          No AI-staged proposals for this person.
        </Typography>
      </Box>
    );
  }

  return (
    <Box data-testid="tab-content-review">
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5, mb: 2 }}>
        <Typography variant="h5" component="h2" sx={{ fontFamily: 'var(--font-display)' }}>
          Review queue
        </Typography>
        <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
          {rows.length} proposal{rows.length === 1 ? '' : 's'}
        </Typography>
      </Box>

      <Stack spacing={1.5}>
        {rows.map((row, idx) => {
          const q = detailQueries[idx];
          const detail = q?.data?.data ?? null;
          return (
            <StagedWriteCard
              key={row.request_id}
              row={row}
              detail={detail}
              personId={personId}
            />
          );
        })}
      </Stack>
    </Box>
  );
}

interface StagedWriteCardProps {
  row: StagedWriteRowDto;
  detail: StagedWriteDetailDto | null;
  personId: string;
}

function StagedWriteCard({ row, detail, personId }: StagedWriteCardProps) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<null | 'accept' | 'reject'>(null);
  const [reasoning, setReasoning] = useState(
    'Approved from person profile review queue',
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(action: 'accept' | 'reject') {
    // Review patch: short-circuit double-submit at the handler level —
    // disabling the button alone is racy in React 18 between the
    // setSubmitting(true) and the next render.
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      if (action === 'accept') {
        await approveStagedWrite({
          staged_request_id: row.request_id,
          human_reasoning: reasoning.trim() || 'Approved',
          approval_request_id: newRequestId(),
        });
      } else {
        await rejectStagedWrite({
          staged_request_id: row.request_id,
          human_reasoning: reasoning.trim() || 'Rejected',
          rejection_request_id: newRequestId(),
        });
      }
      // Invalidate the shared cache keys so the banner + badge + this
      // list all refresh.
      queryClient.invalidateQueries({
        queryKey: ['staged-writes', 'by-target', personId, 'proposed'],
      });
      queryClient.invalidateQueries({ queryKey: ['person', personId] });
      setMode(null);
    } catch (e) {
      setError((e as Error).message ?? `Failed to ${action}`);
    } finally {
      setSubmitting(false);
    }
  }

  const proposedBy = detail?.proposed_by;
  const provenanceTag = proposedBy
    ? `${proposedBy.model}@${proposedBy.version}/${proposedBy.prompt_template_id}`
    : row.proposed_by_agent;

  return (
    <Card
      variant="outlined"
      data-testid={`staged-write-card-${row.request_id}`}
      sx={{ p: 1.5 }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1, flexWrap: 'wrap' }}>
        <Box sx={{ color: 'var(--tertiary-30)', display: 'inline-flex' }}>
          <Icon name="auto_awesome" />
        </Box>
        <Box
          component="span"
          sx={{
            px: 0.75,
            py: 0.25,
            borderRadius: 999,
            backgroundColor: 'var(--tertiary-90)',
            color: 'var(--tertiary-30)',
            fontSize: 'var(--text-label)',
            fontFamily: 'var(--font-mono)',
          }}
        >
          {row.operation}
        </Box>
        {isSurety(row.surety) && <SuretyMeter surety={row.surety} />}
        <Typography
          variant="caption"
          sx={{
            color: 'var(--fg-3)',
            fontFamily: 'var(--font-mono)',
            flex: 1,
            textAlign: 'right',
          }}
        >
          {provenanceTag}
        </Typography>
      </Box>

      {/* Diff rendering */}
      <DiffRenderer detail={detail} />

      {/* Reasoning footer */}
      {detail && typeof (detail.payload as Record<string, unknown>)?.reasoning === 'string' && (
        <Typography variant="body2" sx={{ color: 'var(--fg-2)', mt: 1, fontStyle: 'italic' }}>
          {String((detail.payload as Record<string, unknown>).reasoning)}
        </Typography>
      )}

      {/* Actions */}
      {mode === null && (
        <Box sx={{ display: 'flex', gap: 1, mt: 1.5, justifyContent: 'flex-end' }}>
          <Button
            size="small"
            variant="outlined"
            data-testid={`staged-write-${row.request_id}-spot-check`}
            onClick={() => window.open(`/review-queue/${row.request_id}`, '_blank', 'noopener')}
          >
            Spot-check
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="error"
            data-testid={`staged-write-${row.request_id}-reject`}
            onClick={() => {
              setMode('reject');
              setReasoning('');
            }}
          >
            Reject
          </Button>
          <Button
            size="small"
            variant="contained"
            data-testid={`staged-write-${row.request_id}-accept`}
            onClick={() => {
              setMode('accept');
              setReasoning('Approved from person profile review queue');
            }}
          >
            Accept
          </Button>
        </Box>
      )}

      {mode !== null && (
        <Box sx={{ mt: 1.5 }}>
          <TextField
            label={mode === 'accept' ? 'Approval reasoning' : 'Rejection reasoning'}
            value={reasoning}
            onChange={(e) => setReasoning(e.target.value)}
            multiline
            minRows={2}
            fullWidth
            disabled={submitting}
            slotProps={{ htmlInput: { 'aria-label': `${mode} reasoning` } }}
          />
          {error && (
            <Typography variant="caption" sx={{ color: 'var(--error)' }}>
              {error}
            </Typography>
          )}
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 1 }}>
            <Button
              size="small"
              onClick={() => {
                setMode(null);
                // Review patch: reset stale error so it doesn't pop back
                // into the next Accept/Reject form.
                setError(null);
              }}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              size="small"
              variant="contained"
              color={mode === 'accept' ? 'primary' : 'error'}
              onClick={() => submit(mode)}
              disabled={submitting}
              data-testid={`staged-write-${row.request_id}-submit`}
            >
              {submitting
                ? `${mode === 'accept' ? 'Approving' : 'Rejecting'}…`
                : mode === 'accept'
                  ? 'Confirm approve'
                  : 'Confirm reject'}
            </Button>
          </Box>
        </Box>
      )}
    </Card>
  );
}

function DiffRenderer({ detail }: { detail: StagedWriteDetailDto | null }) {
  // Review patch (AC6 Pitfall 9): fetch the current entity for
  // `update_conclusion` proposals so we can render a real Before
  // column — the spec calls for a two-column Before|After diff and
  // the prior implementation only showed Proposed.
  const op = detail?.operation ?? '';
  const isUpdateConclusion = op === 'update_conclusion';
  const payloadObj =
    detail && typeof detail.payload === 'object'
      ? (detail.payload as Record<string, unknown>)
      : null;
  const entityId =
    payloadObj && typeof payloadObj.entity_id === 'string'
      ? payloadObj.entity_id
      : null;
  const conclusionId =
    payloadObj && typeof payloadObj.conclusion_id === 'string'
      ? payloadObj.conclusion_id
      : null;
  const beforeQuery = useQuery({
    queryKey: ['person', entityId] as const,
    queryFn: () => getPersonById(entityId!),
    enabled: isUpdateConclusion && typeof entityId === 'string' && entityId.length > 0,
    staleTime: 30 * 1000,
  });

  if (!detail) {
    return (
      <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
        Loading proposal details…
      </Typography>
    );
  }
  const supportsDiff =
    op === 'update_conclusion' ||
    op === 'update_source_metadata' ||
    op === 'update_artifact_metadata' ||
    op === 'update_place_metadata' ||
    op === 'update_person_metadata';
  if (!supportsDiff) {
    return (
      <Box>
        <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
          Detailed diff not available for this operation — open the full review
          queue for context.
        </Typography>
        <Box
          component="pre"
          sx={{
            mt: 0.5,
            p: 1,
            backgroundColor: 'var(--neutral-94)',
            borderRadius: 'var(--radius-sm)',
            fontSize: 'var(--text-label)',
            overflow: 'auto',
            maxHeight: 200,
          }}
        >
          {safeStringify(detail.payload)}
        </Box>
      </Box>
    );
  }

  // Resolve the current conclusion (if we have it) so the Before column
  // can show the live values. For non-update_conclusion ops the Before
  // column is left blank with a "—" placeholder until we wire similar
  // helpers per entity type.
  const beforeConclusion: Conclusion | null = (() => {
    if (!isUpdateConclusion || !conclusionId) return null;
    const conclusions = beforeQuery.data?.data.frontmatter.conclusions ?? [];
    return conclusions.find((c) => c.id === conclusionId) ?? null;
  })();
  const beforePayload = beforeConclusion as unknown as Record<string, unknown> | null;

  const payload = payloadObj ?? {};
  const fields = Object.entries(payload).filter(
    ([k]) =>
      !['entity_id', 'conclusion_id', 'created_by', 'updated_by', '_provenance'].includes(k),
  );

  return (
    <Box
      component="table"
      data-testid="staged-write-diff"
      sx={{
        width: '100%',
        borderCollapse: 'collapse',
        fontSize: 'var(--text-body-sm)',
        '& th, & td': {
          textAlign: 'left',
          padding: '4px 8px',
          borderBottom: '1px solid var(--border-1)',
          verticalAlign: 'top',
        },
        '& th': { color: 'var(--fg-3)', fontWeight: 500 },
      }}
    >
      <thead>
        <tr>
          <th>Field</th>
          <th>Before</th>
          <th>After</th>
        </tr>
      </thead>
      <tbody>
        {fields.map(([k, v]) => (
          <tr key={k}>
            <td style={{ fontFamily: 'var(--font-mono)' }}>{k}</td>
            <td data-testid={`diff-before-${k}`}>{renderDiffValue(beforePayload?.[k])}</td>
            <td data-testid={`diff-after-${k}`}>{renderDiffValue(v)}</td>
          </tr>
        ))}
      </tbody>
    </Box>
  );
}

// Review patch: render diff cells without crashing on circular refs,
// surface `null`/`undefined` as a visible em-dash rather than the
// literal string "undefined".
function renderDiffValue(value: unknown): React.ReactNode {
  if (value === undefined || value === null) {
    return <Box component="span" sx={{ color: 'var(--fg-3)' }}>—</Box>;
  }
  if (typeof value === 'string') return value;
  return <code>{safeStringify(value)}</code>;
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? '—';
  } catch {
    return '(unrenderable value)';
  }
}
