import { Box } from '@mui/material';
import { useEffect, useMemo, useRef } from 'react';
import { Link as RouterLink } from '../../ui/Link';
import { Icon } from '../../ui';
import { useEvidenceRefs } from './use-evidence-refs';
import { evidenceHref } from './evidence-href';
import type React from 'react';

/**
 * Story 12.2 — `<CitationPill>`, redesigned as a source chip: a document
 * icon and the cited source's title (truncated, full title on hover), so it
 * reads as "this fact is backed by that record" rather than an opaque id.
 * Clicking opens the evidence on its source page; the hover peek is kept.
 * While the source loads it says so; if it can't load, the truncated id.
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
  // The source's title names the citation (the hover peek loads the same
  // query, so this costs nothing extra once either has fetched it).
  const refs = useMemo(() => [refId], [refId]);
  const resolved = useEvidenceRefs(refs)[0];
  const title =
    resolved?.source?.frontmatter.title?.trim() || resolved?.source?.frontmatter.display_name?.trim() || null;
  const loading = !title && resolved?.error == null && resolved?.source == null;
  const label = title ? chipTitle(title) : loading ? 'Loading source…' : truncateRef(refId);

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
      component={RouterLink}
      to={evidenceHref(refId)}
      data-testid={`citation-pill-${refId}`}
      data-ref-id={refId}
      aria-label={`Evidence from ${title ?? 'source'} (${refId}). Opens the evidence.`}
      title={title ?? refId}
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
        gap: 0.5,
        maxWidth: 340,
        pl: 0.75,
        pr: 1,
        py: 0.25,
        borderRadius: 999,
        backgroundColor: 'var(--neutral-94)',
        color: 'var(--fg-1)',
        fontFamily: 'var(--font-sans)',
        fontSize: 'var(--text-label)',
        lineHeight: 1.5,
        textDecoration: 'none',
        cursor: 'pointer',
        '& .material-symbols-rounded': { fontSize: 15, color: 'var(--accent)', flex: 'none' },
        '&:hover': { backgroundColor: 'var(--neutral-90)', color: 'var(--primary-30)' },
        '&:focus-visible': { outline: 'none', boxShadow: 'var(--ring)' },
      }}
    >
      <Icon name="description" aria-hidden />
      <Box
        component="span"
        sx={{
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          ...(title ? {} : { fontFamily: loading ? 'var(--font-sans)' : 'var(--font-mono)', color: 'var(--fg-3)' }),
        }}
      >
        {label}
      </Box>
    </Box>
  );
}

/**
 * A shorter label for a source chip: archive-code brackets with no digits,
 * like "(A, AB)" or "(L)", are dropped so the part that says what the record
 * is ("…, burials") survives the truncation. Dated brackets ("(1688–1778)")
 * stay. The full title is the tooltip.
 */
export function chipTitle(title: string): string {
  return title
    .replace(/\s*\([^()\d]*\)/g, '')
    .replace(/\s+,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

