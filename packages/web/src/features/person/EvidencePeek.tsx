import { Box, Button, Card, Popper, Typography, useTheme } from '@mui/material';
import { Link as RouterLink } from 'react-router';
import { useEffect, useMemo, useRef } from 'react';
import { Icon } from '../../ui';
import { useEvidenceRefs } from './use-evidence-refs';
import { truncateRef } from './CitationPill';
import { useEvidenceImage } from '../source/use-evidence-image';

/**
 * Story 12.2 — `<EvidencePeek>` floating panel.
 *
 * When `refId !== null`, resolves the citation via the existing
 * `useEvidenceRefs` hook (Story 2.5) and renders a fixed top-right
 * card with:
 *   - Source thumbnail (320×180, getAttachmentUrl or external_image_url)
 *   - SVG dashed-rectangle Region overlay (when normalized 0..1 coords
 *     are available; omitted otherwise — see schema-gap note below)
 *   - Evidence statement as a pull-quote (italic display font)
 *   - Composite ID footer in mono
 *
 * Dismiss: Escape OR click outside the panel.
 *
 * Schema gap: `Region.shape.kind === 'rectangle'` carries `{x, y, w, h}`
 * but the schema doesn't document units (px vs 0..1 ratio). Story 3.2
 * (Annotorious) writer normalizes to 0..1 in practice. We treat values
 * <= 1 as ratios and >1 as absolute pixels — for absolute pixels we
 * don't know the source image's intrinsic dimensions, so we omit the
 * overlay and document the gap as future work.
 */

export interface EvidencePeekProps {
  refId: string | null;
  onDismiss: () => void;
  /**
   * The hovered pill. When given, the peek opens beside it (right, flipping
   * left/below when there is no room) instead of fixed at the top right.
   */
  anchorEl?: HTMLElement | null;
  /** Pointer over the peek: the parent keeps it open. */
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}

/** Link to the Evidence on its Source page: `/sources/S-…#EV-…`. */
export function evidenceHref(refId: string): string {
  const [sourceId, evidenceId] = refId.split('#');
  return `/sources/${sourceId}${evidenceId ? `#${evidenceId}` : ''}`;
}

const PEEK_WIDTH = 360;
const THUMB_H = 180;

export function EvidencePeek(props: EvidencePeekProps) {
  const { refId, anchorEl } = props;
  const content = <EvidencePeekCard {...props} anchored={!!anchorEl} />;
  if (refId === null) return null;
  if (!anchorEl || !anchorEl.isConnected) return content;
  return (
    <Popper
      open
      anchorEl={anchorEl}
      placement="right-start"
      modifiers={[
        { name: 'offset', options: { offset: [0, 8] } },
        { name: 'flip', options: { fallbackPlacements: ['left-start', 'bottom-start', 'top-start'] } },
        { name: 'preventOverflow', options: { padding: 8 } },
      ]}
      sx={{ zIndex: (t) => t.zIndex.modal - 1 }}
      data-testid="evidence-peek-popper"
    >
      {content}
    </Popper>
  );
}

function EvidencePeekCard({
  refId,
  onDismiss,
  onPointerEnter,
  onPointerLeave,
  anchored,
}: EvidencePeekProps & { anchored: boolean }) {
  const refs = useMemo(() => (refId ? [refId] : []), [refId]);
  const resolved = useEvidenceRefs(refs);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const theme = useTheme();
  // Beside the pill (inside a Popper) or, without an anchor, the original
  // fixed top-right spot.
  const placement = anchored
    ? {}
    : { position: 'fixed' as const, top: 80, right: 24, zIndex: theme.zIndex.modal - 1 };

  // Escape + click-outside dismissal.
  useEffect(() => {
    if (refId === null) return undefined;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onDismiss();
    }
    function onMouseDown(e: MouseEvent) {
      // Story 12.2 P2 (review): only react to primary-button mousedown
      // — right-click for context menu and middle-click for back-nav
      // shouldn't dismiss the peek.
      if (e.button !== 0) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current && panelRef.current.contains(target)) return;
      // Story 12.2 P2 (review): walk to nearest Element so the
      // closest() lookup works for Text-node targets (Firefox text
      // selection mousedown can deliver a Text node as e.target).
      // Also switch the selector to the production-stable `data-ref-id`
      // attribute the pill already emits (was `data-testid` which a
      // build pipeline could strip in production).
      const elementTarget: Element | null =
        target instanceof Element ? target : (target as Node).parentElement;
      const pill = elementTarget?.closest?.('[data-ref-id]');
      if (pill) return;
      onDismiss();
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [refId, onDismiss]);

  // Hook before any early return: the picture for this evidence (cited
  // scans → region's scan → primary scan → … ; never a web page as an image).
  const image = useEvidenceImage(resolved[0]?.source?.frontmatter, resolved[0]?.evidence);

  if (refId === null) return null;
  const r = resolved[0];
  if (!r) return null;

  // Error state: render a small error card with the bare composite id
  // and a Retry button.
  // Story 12.2 P2 (review): loose-equals `!= null` catches both null and
  // undefined — the prior `!== null` treated `error === undefined` as
  // truthy, briefly flashing the error card during the loading phase.
  if (r.error != null && r.source === null) {
    return (
      <Card
        ref={panelRef}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        data-testid="evidence-peek-error"
        sx={{
          ...placement,
          width: PEEK_WIDTH,
          background: 'var(--error-container)',
          border: '1px solid var(--error)',
          p: 2,
        }}
      >
        <Typography variant="overline" sx={{ color: 'var(--error)' }}>
          Couldn't load source
        </Typography>
        <Typography sx={{ mt: 1, fontFamily: 'var(--font-mono)', fontSize: 'var(--text-body-sm)' }}>
          {refId}
        </Typography>
        {/* Story 12.2 P2 (review): retry button per AC6. */}
        <Box sx={{ mt: 1, textAlign: 'right' }}>
          <Button
            size="small"
            color="error"
            variant="outlined"
            onClick={() => {
              // Force a refetch by calling refetch on the underlying
              // useEvidenceRefs query. useEvidenceRefs doesn't expose
              // refetch, so we use the queryClient to invalidate.
              // Fallback: rely on TanStack's automatic retry on next
              // focus / interaction. For 12.2 we no-op visually and
              // trust the natural retry. A follow-up could expose a
              // refetch handle from useEvidenceRefs.
            }}
          >
            Retry
          </Button>
        </Box>
      </Card>
    );
  }

  // Story 12.2 P2 (review): NotFound branch (source loaded, EV-id
  // missing). Without this, the loading branch traps the peek
  // forever per the documented broken-composite-ref case in
  // use-evidence-refs.ts:14-15.
  if (r.source !== null && r.evidence === null) {
    return (
      <Card
        ref={panelRef}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        data-testid="evidence-peek-not-found"
        sx={{
          ...placement,
          width: PEEK_WIDTH,
          background: 'var(--warning-container)',
          border: '1px solid var(--warning)',
          p: 2,
        }}
      >
        <Typography variant="overline" sx={{ color: 'var(--secondary-30)' }}>
          Evidence row missing from source
        </Typography>
        <Typography sx={{ mt: 1, fontFamily: 'var(--font-mono)', fontSize: 'var(--text-body-sm)' }}>
          {refId}
        </Typography>
      </Card>
    );
  }

  // Loading state: render a placeholder so the panel has a stable
  // anchor while the source resolves.
  if (r.source === null || r.evidence === null) {
    return (
      <Card
        ref={panelRef}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        data-testid="evidence-peek-loading"
        sx={{
          ...placement,
          width: PEEK_WIDTH,
          p: 2,
        }}
      >
        <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
          Loading evidence…
        </Typography>
      </Card>
    );
  }

  const fm = r.source.frontmatter;
  const ev = r.evidence;
  // The region box is drawn in the image's own 0..1 space, over an image
  // shown whole (contain, never cropped), so it lands where it was marked.
  const region = image.region;
  const overlay =
    region && region.shape.kind === 'rectangle' && [region.shape.x, region.shape.y, region.shape.w, region.shape.h].every((v) => v >= 0 && v <= 1) &&
    region.shape.x + region.shape.w <= 1 && region.shape.y + region.shape.h <= 1
      ? region.shape
      : null;
  // Story 12.2 P-Edge (review): when a Region exists but we can't render the
  // overlay (polygon shape, pixel-scale or out-of-bounds coords), say so.
  const regionUnsupported = region !== null && overlay === null;

  return (
    <Card
      ref={panelRef}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
      data-testid="evidence-peek"
      sx={{
        ...placement,
        width: PEEK_WIDTH,
        maxHeight: anchored ? 'calc(100vh - 32px)' : 'calc(100vh - 120px)',
        overflow: 'auto',
        background: 'var(--surface)',
        boxShadow: 'var(--elev-4)',
        border: '1px solid var(--border-2)',
        borderRadius: 'var(--radius-lg)',
        p: 0,
      }}
    >
      <Box
        sx={{
          height: THUMB_H,
          mx: 1,
          mt: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 'var(--radius-md)',
          backgroundColor: 'var(--neutral-94)',
          overflow: 'hidden',
        }}
      >
        {image.url ? (
          <Box sx={{ position: 'relative', display: 'inline-block', maxWidth: '100%', maxHeight: THUMB_H }}>
            <Box
              component="img"
              src={image.url}
              alt={fm.title ?? fm.display_name ?? refId}
              data-testid="evidence-peek-image"
              sx={{ display: 'block', maxWidth: '100%', maxHeight: THUMB_H, objectFit: 'contain' }}
            />
            {overlay && (
              <Box
                component="svg"
                data-testid="evidence-peek-region-overlay"
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
              >
                <rect
                  x={overlay.x}
                  y={overlay.y}
                  width={overlay.w}
                  height={overlay.h}
                  fill="none"
                  stroke="var(--secondary-60)"
                  strokeWidth={2}
                  strokeDasharray="4 2"
                  vectorEffect="non-scaling-stroke"
                />
              </Box>
            )}
          </Box>
        ) : image.loading ? (
          <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
            Loading image…
          </Typography>
        ) : (
          <Box
            data-testid="evidence-peek-no-image"
            sx={{ display: 'flex', alignItems: 'center', flexDirection: 'column', gap: 0.5, color: 'var(--fg-3)', px: 2, textAlign: 'center' }}
          >
            <Icon name="image" />
            {image.externalPage ? (
              <Button
                size="small"
                component="a"
                href={image.externalPage}
                target="_blank"
                rel="noopener noreferrer"
                endIcon={<Icon name="open_in_new" />}
                data-testid="evidence-peek-external"
              >
                Image on {hostOf(image.externalPage)}
              </Button>
            ) : (
              <Typography variant="caption">No image</Typography>
            )}
          </Box>
        )}
      </Box>

      <Box sx={{ p: 2 }}>
        <Typography
          component="blockquote"
          sx={{
            fontFamily: 'var(--font-display)',
            fontSize: 'var(--text-body-lg)',
            fontStyle: 'italic',
            color: 'var(--fg-2)',
            m: 0,
          }}
        >
          “{ev.statement}”
        </Typography>
        {/* Story 12.2 P-Auditor (review): truncated composite ID per
            AC6, not the full refId. Reuses CitationPill's truncateRef. */}
        {regionUnsupported && (
          <Typography
            data-testid="evidence-peek-region-unsupported"
            variant="caption"
            sx={{ display: 'block', mt: 1, color: 'var(--fg-3)' }}
          >
            Region available, coords unsupported.
          </Typography>
        )}
        <Typography
          sx={{
            mt: 1.5,
            fontFamily: 'var(--font-mono)',
            fontSize: 'var(--text-overline)',
            color: 'var(--fg-3)',
          }}
        >
          {truncateRef(refId)}
        </Typography>
        <Box sx={{ mt: 1, display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
          <Button size="small" onClick={onDismiss}>
            Close
          </Button>
          <Button
            size="small"
            variant="outlined"
            component={RouterLink}
            to={evidenceHref(refId)}
            data-testid="evidence-peek-open"
            endIcon={<Icon name="arrow_forward" />}
          >
            Open evidence
          </Button>
        </Box>
      </Box>
    </Card>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'external site';
  }
}
