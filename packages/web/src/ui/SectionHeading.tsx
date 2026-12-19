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
  action,
  id,
  component = 'h2',
}: {
  children: ReactNode;
  count?: number;
  action?: ReactNode;
  id?: string;
  component?: 'h2' | 'h3';
}) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mb: 1.25 }}>
      <Typography variant="h6" component={component} {...(id ? { id } : {})} sx={{ m: 0 }}>
        {children}
      </Typography>
      {count !== undefined && (
        <Typography variant="caption" sx={{ color: 'var(--fg-3)', fontVariantNumeric: 'tabular-nums' }}>
          {count}
        </Typography>
      )}
      {action && <Box sx={{ ml: 'auto' }}>{action}</Box>}
    </Box>
  );
}
