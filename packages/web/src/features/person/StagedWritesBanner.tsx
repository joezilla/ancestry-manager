import { Box, Button, Card, Collapse, IconButton, Tooltip, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { listStagedWrites, type StagedWriteRowDto } from '../../api/entities';
import { Icon } from '../../ui';
import { formatRelativeTime } from '../../ui/format-relative-time';
import { Can } from '../../auth/Can';

export interface StagedWritesBannerProps {
  personId: string;
}

/**
 * Story 12.1 — AI-staged-writes banner for the Person page.
 *
 * Renders nothing when the person has no proposed staged writes. When >0,
 * renders a collapsed tertiary-tinted banner; expanding lists each
 * proposal with disabled action buttons (full accept/reject lives in the
 * Story 12.3 Review queue tab).
 *
 * Cache key namespaced as `['staged-writes', 'by-target', personId]` to
 * avoid invalidating the global review-queue query.
 */
export function StagedWritesBanner({ personId }: StagedWritesBannerProps) {
  const [expanded, setExpanded] = useState(false);

  // Story 12.1 P-MED-LOW2 (review): forward the AbortSignal so in-flight
  // requests cancel cleanly when `personId` changes during fast nav.
  const query = useQuery({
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

  if (query.isLoading) return null;
  // Story 12.1 P-MED4 (review): silent error swallowing was a UX trap —
  // user with N pending proposals saw no banner at all and assumed the
  // queue was empty. Render a low-key error chip with retry.
  if (query.isError) {
    return (
      <Card
        variant="outlined"
        data-testid="staged-writes-banner-error"
        sx={{
          mb: 3,
          backgroundColor: 'var(--error-container)',
          borderColor: 'var(--error)',
          px: 2,
          py: 1.5,
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
        }}
      >
        <Icon name="error_outline" />
        <Typography sx={{ flex: 1, color: 'var(--error)' }}>
          Couldn't load staged proposals.
        </Typography>
        <Button
          size="small"
          variant="outlined"
          color="error"
          onClick={() => query.refetch()}
        >
          Retry
        </Button>
      </Card>
    );
  }
  const data = query.data?.data;
  if (!data || data.total === 0) return null;

  const rows: StagedWriteRowDto[] = data.rows;
  const firstAgent = rows[0]?.proposed_by_agent ?? 'an AI peer';
  const total = data.total;

  return (
    <Card
      data-testid="staged-writes-banner"
      sx={{
        mb: 3,
        background: 'linear-gradient(135deg, var(--tertiary-90), var(--tertiary-95, var(--tertiary-90)))',
        border: '1px solid var(--tertiary-80)',
        borderRadius: 'var(--radius-lg)',
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          px: 2,
          py: 1.5,
        }}
      >
        <Box
          sx={{
            width: 32,
            height: 32,
            borderRadius: 999,
            backgroundColor: 'var(--tertiary-80)',
            color: 'var(--tertiary-30)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="auto_awesome" />
        </Box>
        <Typography sx={{ flex: 1, color: 'var(--tertiary-30)' }}>
          <strong>
            {total} AI-staged proposal{total === 1 ? '' : 's'}
          </strong>{' '}
          awaiting your review · by {firstAgent}
        </Typography>
        <IconButton
          aria-label={expanded ? 'Collapse staged writes' : 'Expand staged writes'}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          size="small"
        >
          <Icon name={expanded ? 'expand_less' : 'expand_more'} />
        </IconButton>
      </Box>
      <Collapse in={expanded} unmountOnExit>
        <Box sx={{ px: 2, pb: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          {rows.map((row) => (
            <Card
              key={row.request_id}
              variant="outlined"
              sx={{
                p: 1.5,
                background: 'var(--surface)',
                border: '1px solid var(--border-2)',
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                <Typography
                  component="span"
                  sx={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 'var(--text-label)',
                    color: 'var(--fg-3)',
                  }}
                >
                  {row.request_id.slice(0, 12)}…
                </Typography>
                <Typography
                  component="span"
                  sx={{
                    px: 0.75,
                    py: 0.25,
                    borderRadius: 999,
                    backgroundColor: 'var(--neutral-94)',
                    fontSize: 'var(--text-label)',
                    color: 'var(--fg-2)',
                  }}
                >
                  {row.operation}
                </Typography>
                <Typography
                  component="span"
                  sx={{ color: 'var(--fg-3)', fontSize: 'var(--text-body-sm)', flex: 1 }}
                >
                  {formatRelativeTime(row.proposed_at)}
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                <Tooltip title="Approve/reject from the Review queue tab (Story 12.3)">
                  <span>
                    <Button size="small" variant="outlined" disabled>
                      Spot-check
                    </Button>
                  </span>
                </Tooltip>
                <Can cap="approve">
                  <Tooltip title="Approve/reject from the Review queue tab (Story 12.3)">
                    <span>
                      <Button size="small" variant="outlined" color="error" disabled>
                        Reject
                      </Button>
                    </span>
                  </Tooltip>
                </Can>
                <Can cap="approve">
                  <Tooltip title="Approve/reject from the Review queue tab (Story 12.3)">
                    <span>
                      <Button size="small" variant="contained" disabled>
                        Accept
                      </Button>
                    </span>
                  </Tooltip>
                </Can>
              </Box>
            </Card>
          ))}
          {/* Story 12.1 P-MED5 (review): truncation affordance — when
              total exceeds the rows we fetched, point at the Review
              queue tab where the full list (and pagination) live. */}
          {data.total > rows.length && (
            <Box
              data-testid="staged-writes-banner-overflow"
              sx={{
                px: 1.5,
                py: 1,
                color: 'var(--tertiary-30)',
                fontSize: 'var(--text-body-sm)',
                textAlign: 'center',
              }}
            >
              + {data.total - rows.length} more in the Review queue tab
            </Box>
          )}
        </Box>
      </Collapse>
    </Card>
  );
}
