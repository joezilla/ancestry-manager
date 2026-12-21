import { Box, ButtonBase, Typography } from '@mui/material';
import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Story 21.5 — long fact text (a description), clamped to a few lines with
 * "Show more" when it overflows. Paragraph breaks are kept.
 */
export function ClampedText({ text, lines = 3 }: { text: string; lines?: number }) {
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    // jsdom has no layout: fall back to a length/paragraph heuristic.
    const measured = el.scrollHeight > el.clientHeight + 1;
    setOverflows(measured || text.length > 280 || text.split('\n').filter(Boolean).length > lines);
  }, [text, lines, open]);

  return (
    <Box sx={{ mt: 0.75 }}>
      <Typography
        ref={ref}
        variant="body2"
        component="div"
        data-testid="fact-description"
        sx={{
          color: 'var(--fg-2)',
          lineHeight: 1.6,
          whiteSpace: 'pre-line',
          ...(open
            ? {}
            : { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }),
        }}
      >
        {text}
      </Typography>
      {overflows && (
        <ButtonBase
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          sx={{ mt: 0.25, fontSize: 'var(--text-label)', color: 'var(--accent)', fontFamily: 'var(--font-sans)' }}
        >
          {open ? 'Show less' : 'Show more'}
        </ButtonBase>
      )}
    </Box>
  );
}
