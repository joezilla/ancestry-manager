import { Box, ButtonBase, Tooltip, Typography } from '@mui/material';
import { useEffect, useRef } from 'react';
import type { Scan } from './source-scans';

/**
 * A Source's scans as a horizontal strip of numbered thumbnails under the
 * viewer. Replaces a row of caption-labelled buttons that, with long archive
 * captions and dozens of scans, grew into a wall of text wider than the page.
 * The full caption is the tooltip and the accessible name.
 */
export function ScanFilmstrip({
  scans,
  currentKey,
  onSelect,
}: {
  scans: readonly Scan[];
  currentKey: string | undefined;
  onSelect: (key: string) => void;
}) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const positionedRef = useRef<string | undefined>(undefined);

  // Centre the current thumbnail when the scan changes (prev/next, keys).
  // Scrolls only the strip: scrollIntoView would also move the window.
  useEffect(() => {
    const strip = stripRef.current;
    if (!currentKey || !strip) return;
    const el = strip.querySelector<HTMLElement>(`[data-scan-key="${CSS.escape(currentKey)}"]`);
    if (!el) return;
    const left = el.offsetLeft - (strip.clientWidth - el.offsetWidth) / 2; // offsetParent is the strip (position: relative)
    // Instant while the list is still filling in (scans arrive as their
    // attachments load) and on first show; smooth once the user pages.
    const behavior = positionedRef.current === currentKey ? 'auto' : positionedRef.current ? 'smooth' : 'auto';
    strip.scrollTo?.({ left: Math.max(0, left), behavior });
    positionedRef.current = currentKey;
  }, [currentKey, scans.length]);

  return (
    <Box
      ref={stripRef}
      role="group"
      aria-label="Scans"
      data-testid="scan-chooser"
      sx={{
        position: 'relative',
        display: 'flex',
        gap: 1,
        overflowX: 'auto',
        py: 1,
        px: 0.5,
        mt: 1,
        scrollbarWidth: 'thin',
      }}
    >
      {scans.map((s, i) => {
        const on = s.key === currentKey;
        return (
          <Tooltip key={s.key} title={s.caption ?? s.label} placement="top" describeChild>
            <ButtonBase
              data-scan-key={s.key}
              aria-label={`show ${s.label}`}
              aria-pressed={on}
              onClick={() => onSelect(s.key)}
              sx={{
                flex: 'none',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 0.5,
                p: 0.5,
                borderRadius: 'var(--radius-md)',
                border: '2px solid',
                borderColor: on ? 'var(--primary-60)' : 'transparent',
                backgroundColor: on ? 'var(--primary-95)' : 'transparent',
                '&:hover': { backgroundColor: on ? 'var(--primary-95)' : 'var(--neutral-94)' },
                '&:focus-visible': { outline: 'none', boxShadow: 'var(--ring)' },
              }}
            >
              <Box
                component="img"
                src={s.imageUrl}
                alt=""
                loading="lazy"
                sx={{
                  width: 72,
                  height: 96,
                  objectFit: 'cover',
                  borderRadius: 'var(--radius-sm, 4px)',
                  backgroundColor: 'var(--neutral-94)',
                  display: 'block',
                }}
              />
              <Typography
                variant="caption"
                sx={{ color: on ? 'var(--fg-1)' : 'var(--fg-3)', fontWeight: on ? 600 : 400, fontVariantNumeric: 'tabular-nums' }}
              >
                {i + 1}
              </Typography>
            </ButtonBase>
          </Tooltip>
        );
      })}
    </Box>
  );
}
