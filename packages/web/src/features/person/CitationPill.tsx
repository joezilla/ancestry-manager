import { Box } from '@mui/material';
import { useEffect, useRef } from 'react';
import type React from 'react';

/**
 * Story 12.2 — `<CitationPill>`.
 *
 * Hoverable mono chip rendering a truncated `S-…#EV-…[#REG-…]` ref.
 * On mouseenter / focus: calls `onHover(refId)`.
 * On mouseleave / blur: schedules a 200ms grace timeout, then calls
 * `onHover(null)`. The grace lets users move the cursor from a pill
 * to the floating EvidencePeek panel without losing the peek.
 *
 * Re-entering the pill within the grace window cancels the pending
 * hide, so a quick hover-out / hover-in doesn't flicker.
 *
 * Keyboard-focusable (`tabIndex={0}`); the full ref is announced via
 * `aria-label`.
 */

export interface CitationPillProps {
  refId: string;
  /** `anchor` is the pill element, so the peek can open next to it. */
  onHover: (refId: string | null, anchor?: HTMLElement) => void;
}

const HOVER_GRACE_MS = 200;

// Story 12.2 P-Blind+Edge (review): exported so EvidencePeek's footer
// reuses the same abbreviation. Story 12.2 P-Edge-MED9 (review): append
// '…' for long refs that lack '#' so they don't look like complete IDs.
export function truncateRef(refId: string): string {
  // S-01HX5K3J9P0E2VKQ8M2NWNZA0X#EV-01HY... → S-…01HX…#EV-…01HY…
  const hashIdx = refId.indexOf('#');
  if (hashIdx === -1) {
    return refId.length > 18 ? `${refId.slice(0, 18)}…` : refId;
  }
  const sourcePart = refId.slice(0, hashIdx);
  const rest = refId.slice(hashIdx + 1);
  // Show first 2 chars + ellipsis + last 4 chars per id segment.
  function abbreviate(seg: string): string {
    if (seg.length <= 8) return seg;
    return `${seg.slice(0, 2)}…${seg.slice(-4)}`;
  }
  const restParts = rest.split('#');
  return `${abbreviate(sourcePart)}#${restParts.map(abbreviate).join('#')}`;
}

export function CitationPill({ refId, onHover }: CitationPillProps) {
  const hideTimeoutRef = useRef<number | null>(null);

  // Clear any pending timeout on unmount so we don't fire onHover(null)
  // on a parent that's already torn down.
  useEffect(() => {
    return () => {
      if (hideTimeoutRef.current !== null) {
        window.clearTimeout(hideTimeoutRef.current);
        hideTimeoutRef.current = null;
      }
    };
  }, []);

  const cancelPendingHide = () => {
    if (hideTimeoutRef.current !== null) {
      window.clearTimeout(hideTimeoutRef.current);
      hideTimeoutRef.current = null;
    }
  };

  const scheduleHide = () => {
    cancelPendingHide();
    hideTimeoutRef.current = window.setTimeout(() => {
      onHover(null);
      hideTimeoutRef.current = null;
    }, HOVER_GRACE_MS);
  };

  return (
    <Box
      component="button"
      type="button"
      data-testid={`citation-pill-${refId}`}
      data-ref-id={refId}
      tabIndex={0}
      aria-label={`Citation: ${refId}`}
      onMouseEnter={(e: React.MouseEvent<HTMLElement>) => {
        cancelPendingHide();
        onHover(refId, e.currentTarget);
      }}
      onFocus={(e: React.FocusEvent<HTMLElement>) => {
        cancelPendingHide();
        onHover(refId, e.currentTarget);
      }}
      onMouseLeave={scheduleHide}
      onBlur={scheduleHide}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        px: 1,
        py: 0.25,
        borderRadius: 999,
        backgroundColor: 'var(--neutral-94)',
        color: 'var(--fg-2)',
        fontFamily: 'var(--font-mono)',
        fontSize: 'var(--text-overline)',
        border: 'none',
        cursor: 'pointer',
        '&:hover': {
          backgroundColor: 'var(--neutral-90)',
        },
        '&:focus-visible': {
          outline: 'none',
          boxShadow: 'var(--ring)',
        },
      }}
    >
      {truncateRef(refId)}
    </Box>
  );
}
