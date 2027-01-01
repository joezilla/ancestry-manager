import { Alert, Box, Chip, Stack, Tooltip, Typography } from '@mui/material';
import { Link as RouterLink } from '../../ui/Link';
import { EntityLink, Icon, ProvenanceBadge, IdCopy, operationLabel } from '../../ui';
import type { StagedWriteDetailDto } from '../../api/entities';
import { useSession } from '../../auth/session-store';

/**
 * Story 7.4 — provenance + status panel rendered above the proposed-change
 * diff on the staged-write detail page (AC3).
 *
 * Layout (left-to-right): ProvenanceBadge → batch chip → proposed-at time →
 * operation chip → target entity → status chip. When the staged write is in
 * a terminal state (`approved`/`rejected`), an info Alert below summarizes
 * the human decision + reasoning + when it was taken.
 */
export interface StagedWriteProvenancePanelProps {
  readonly detail: StagedWriteDetailDto;
}

function relativeTime(isoString: string): string {
  const t = new Date(isoString).getTime();
  if (Number.isNaN(t)) return isoString;
  // If the server clock is ahead of the client, `proposed_at` can be in the
  // future; rendering "-3s ago" or a perpetual "0s ago" is worse than the
  // honest "just now".
  const diffMs = Date.now() - t;
  if (diffMs <= 0) return 'just now';
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

const STATUS_COLOR: Record<
  StagedWriteDetailDto['status'],
  'default' | 'primary' | 'success' | 'error'
> = {
  proposed: 'primary',
  approved: 'success',
  rejected: 'error',
};

/**
 * Story 7.3 P8 (DRY): the keyboard-accessible time pattern. Inlined here
 * rather than centralized into a shared `<AccessibleTime>` because it's
 * only used in two places (this panel + ReviewQueueTable). If a third
 * site shows up, extract.
 */
function AccessibleTime({ iso, label = 'proposed at' }: { iso: string; label?: string }) {
  return (
    <Tooltip title={iso}>
      <Box
        component="time"
        dateTime={iso}
        tabIndex={0}
        aria-label={`${label} ${iso}`}
        // Review 35.9 (I-19) — focusable, so the focus shows (a transparent outline stays for forced colours).
        sx={{ outline: '2px solid transparent', borderRadius: 'var(--radius-sm)', '&:focus-visible': { boxShadow: 'var(--ring)' } }}
      >
        {relativeTime(iso)}
      </Box>
    </Tooltip>
  );
}

/**
 * Story 35.9 (deferred from 35.7) — an open proposal someone edited before the
 * decision: who, in words ("you", a username, "an agent"), or null when it was
 * never edited (`updated` is still `proposed_at`).
 */
export function editedBy(detail: Pick<StagedWriteDetailDto, 'status' | 'proposed_at' | 'updated' | 'updated_by'>, me: string | null): string | null {
  if (detail.status !== 'proposed' || !detail.updated) return null;
  const at = new Date(detail.updated).getTime();
  const proposed = new Date(detail.proposed_at).getTime();
  if (Number.isNaN(at) || (!Number.isNaN(proposed) && at === proposed) || detail.updated === detail.proposed_at) return null;
  const by = detail.updated_by;
  // Review 35.9 — local mode (no signed-in user) has one person; signed in, an edit by nobody known is "someone".
  const local = me === null;
  const user = by?.user;
  if (by?.kind === 'agent') {
    // A token's edit: whose token, when the server says (a person's own token is not "an agent" of someone else).
    if (!user || local) return 'an agent';
    return user === me ? 'an agent with your token' : `an agent with ${user}’s token`;
  }
  if (!user) return local ? 'you' : 'someone';
  if (user === me || (local && user === 'owner')) return 'you';
  return user;
}

export function StagedWriteProvenancePanel({ detail }: StagedWriteProvenancePanelProps) {
  const isTerminal = detail.status !== 'proposed';
  const me = useSession((s) => s.user?.username ?? null);
  const edited = editedBy(detail, me);

  return (
    <Box>
      <Stack
        direction="row"
        spacing={2}
        useFlexGap
        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
      >
        <ProvenanceBadge by={detail.proposed_by} />
        <Chip
          component={RouterLink}
          to={`/review-queue?batch_id=${encodeURIComponent(detail.batch_id)}`}
          clickable
          label="Same batch"
          icon={<span className="material-symbols-rounded" aria-hidden="true" style={{ fontSize: 16 }}>stacks</span>}
          size="small"
          variant="outlined"
          aria-label={`open review queue filtered to batch ${detail.batch_id}`}
        />
        <IdCopy id={detail.batch_id} />
        <AccessibleTime iso={detail.proposed_at} />
        {/* The technical operation name stays here, in the provenance details (docs/ui/ui-rules.md §3.6). */}
        <Chip label={detail.operation} size="small" variant="outlined" sx={{ fontFamily: 'monospace', fontSize: 12 }} title={operationLabel(detail.operation)} />
        {detail.target_entity !== null ? (
          <EntityLink id={detail.target_entity} displayName={detail.target_name} showId />
        ) : (
          <Typography component="span" variant="caption" color="text.secondary">
            (new entity)
          </Typography>
        )}
        <Chip
          label={detail.status}
          color={STATUS_COLOR[detail.status]}
          size="small"
          variant={detail.status === 'proposed' ? 'filled' : 'outlined'}
        />
      </Stack>

      {edited !== null && (
        <Typography variant="body2" component="div" sx={{ mt: 1, color: 'var(--fg-2)', display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }} data-testid="staged-write-edited">
          <Icon name="edit" style={{ fontSize: 16 }} />
          Edited by {edited}, <AccessibleTime iso={detail.updated} label="edited at" />
        </Typography>
      )}

      {isTerminal && (
        <Alert
          severity={detail.status === 'approved' ? 'success' : 'warning'}
          data-severity={detail.status === 'approved' ? 'success' : 'warning'}
          sx={{ mt: 2 }}
        >
          <Typography variant="body2" component="div" gutterBottom>
            <strong>Human decision:</strong> {detail.human_decision ?? '(unknown)'}
          </Typography>
          {detail.human_reasoning !== null && detail.human_reasoning.length > 0 && (
            <Typography variant="body2" component="div" gutterBottom>
              <strong>Reasoning:</strong> {detail.human_reasoning}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary" component="div">
            Updated <AccessibleTime iso={detail.updated} label="updated at" />
          </Typography>
        </Alert>
      )}
    </Box>
  );
}
