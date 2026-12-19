import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';

/**
 * One section heading style for detail pages (16 px semibold, `h6`), with an
 * optional count and an action on the right. Keeps "Details", "Evidence",
 * "Linked from"… the same size and spacing on every page.
 */
export function SectionHeading({
  children,
  count,
  meta,
  action,
  id,
  component = 'h2',
  flush = false,
}: {
  children: ReactNode;
  count?: number;
  /** Text after the heading, e.g. "18 facts" (used instead of a bare count). */
  meta?: ReactNode;
  action?: ReactNode;
  id?: string;
  component?: 'h2' | 'h3';
  /** No bottom margin: the heading sits in a header row that spaces itself. */
  flush?: boolean;
}) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 1, mb: flush ? 0 : 1.25 }}>
      <Typography variant="h6" component={component} {...(id ? { id } : {})} sx={{ m: 0 }}>
        {children}
      </Typography>
      {count !== undefined && (
        <Typography variant="caption" sx={{ color: 'var(--fg-3)', fontVariantNumeric: 'tabular-nums' }}>
          {count}
        </Typography>
      )}
      {meta !== undefined && meta !== null && (
        <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
          {meta}
        </Typography>
      )}
      {action && <Box sx={{ ml: 'auto', alignSelf: 'center' }}>{action}</Box>}
    </Box>
  );
}
