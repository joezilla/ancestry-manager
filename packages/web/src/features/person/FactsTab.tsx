import { Box, Button, IconButton, Skeleton, Tooltip, Typography } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../../ui';
import { LifeArcV2 } from './LifeArcV2';
import { TimelineV2 } from './TimelineV2';
import { EvidencePeek } from './EvidencePeek';
import type { PersonFrontmatter } from './types';

/**
 * Story 12.2 — `<FactsTab>`.
 *
 * Replaces the Story 12.1 `<FactsTabPlaceholder>` with the real surface:
 *   - Section header: "Life arc · facts" + count + Filter (no-op) +
 *     disabled "Add fact" button (Story 12.5 unblocks).
 *   - LifeArcV2 gradient lifeline.
 *   - TimelineV2 vertical fact rail with FactCards.
 *   - EvidencePeek floating panel — owned by this component so the
 *     hover state stays scoped to the tab and doesn't leak to a global
 *     store that would survive page navigation.
 */

export interface FactsTabProps {
  person: PersonFrontmatter | undefined;
  isLoading: boolean;
}

export function FactsTab({ person, isLoading }: FactsTabProps) {
  const [peek, setPeek] = useState<{ refId: string; anchor: HTMLElement | null } | null>(null);
  // Story 12.2 P-Blind (review): useCallback so EvidencePeek's effect
  // doesn't re-register window listeners on every FactsTab render.
  const handlePeekDismiss = useCallback(() => setPeek(null), []);

  // The peek opens next to the hovered pill and stays open while the pointer
  // is over it, so its link can be clicked. The pill's own 200 ms grace
  // covers the move from pill to peek; leaving the peek gets the same grace.
  const overPeekRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);
  const cancelHide = () => {
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = null;
  };
  useEffect(() => cancelHide, []);
  const handleHoverCitation = useCallback((refId: string | null, anchor?: HTMLElement) => {
    if (refId === null) {
      if (!overPeekRef.current) setPeek(null);
      return;
    }
    cancelHide();
    setPeek({ refId, anchor: anchor ?? null });
  }, []);
  const handlePeekPointerEnter = useCallback(() => {
    overPeekRef.current = true;
    cancelHide();
  }, []);
  const handlePeekPointerLeave = useCallback(() => {
    overPeekRef.current = false;
    cancelHide();
    hideTimerRef.current = window.setTimeout(() => setPeek(null), 200);
  }, []);

  if (isLoading || !person) {
    return (
      <Box data-testid="tab-content-facts">
        <Skeleton variant="rectangular" height={60} sx={{ mb: 2 }} />
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} variant="rectangular" height={80} sx={{ mb: 1 }} />
        ))}
      </Box>
    );
  }

  const factCount = person.conclusions?.length ?? 0;

  return (
    <Box data-testid="tab-content-facts">
      {/* Header */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          mb: 2,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5 }}>
          <Typography variant="h5" component="h2" sx={{ fontFamily: 'var(--font-display)' }}>
            Life arc · facts
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
            {factCount} fact{factCount === 1 ? '' : 's'}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Tooltip title="Filtering arrives in a future story">
            <span>
              <IconButton aria-label="Filter facts" disabled>
                <Icon name="filter_list" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Editing facts arrives in Story 12.5">
            <span>
              <Button
                data-testid="facts-tab-add-button"
                variant="contained"
                color="primary"
                disabled
                startIcon={<Icon name="add" />}
                sx={{
                  backgroundColor: 'var(--primary-95)',
                  color: 'var(--primary-30)',
                  boxShadow: 'none',
                  '&:hover': { backgroundColor: 'var(--primary-90)', boxShadow: 'none' },
                }}
              >
                Add fact
              </Button>
            </span>
          </Tooltip>
        </Box>
      </Box>

      {/* LifeArc */}
      <LifeArcV2 conclusions={person.conclusions} />

      {/* Timeline */}
      <TimelineV2
        conclusions={person.conclusions}
        onHoverCitation={handleHoverCitation}
      />

      {/* Floating peek (rendered at the tab level so it sits above all FactCards) */}
      <EvidencePeek
        refId={peek?.refId ?? null}
        anchorEl={peek?.anchor ?? null}
        onDismiss={handlePeekDismiss}
        onPointerEnter={handlePeekPointerEnter}
        onPointerLeave={handlePeekPointerLeave}
      />
    </Box>
  );
}
