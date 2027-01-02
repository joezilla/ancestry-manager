import { Box, Skeleton } from '@mui/material';

/**
 * Story 35.14 — what the page area shows while a screen's code is still on its
 * way (a cold deep link or reload; navigations keep the old screen instead,
 * they are transitions). Skeletons shaped like a page, no spinner
 * (project-context: "Pages render MUI Skeleton during initial load"). It fades
 * in after a short delay so a fast load never flickers; with reduced motion it
 * simply appears after the delay.
 */
export function RouteFallback() {
  return (
    <Box
      role="status"
      aria-label="Loading…"
      data-testid="route-fallback"
      sx={{
        px: { xs: 2, sm: 3 },
        py: 2,
        opacity: 0,
        animation: 'rl-route-fallback-in 160ms ease-out 150ms forwards',
        '@keyframes rl-route-fallback-in': { from: { opacity: 0 }, to: { opacity: 1 } },
        '@media (prefers-reduced-motion: reduce)': { animationDuration: '1ms' },
      }}
    >
      {/* Sizes from the spacing tokens (ui-rules §5), no raw px. */}
      <Skeleton variant="text" width="min(calc(var(--space-12) * 2.5), 60%)" height="var(--space-8)" />
      <Skeleton variant="text" width="min(calc(var(--space-12) * 1.5), 40%)" sx={{ mb: 2 }} />
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} variant="rectangular" height="var(--space-9)" sx={{ mb: 1, borderRadius: 'var(--radius-md)' }} />
      ))}
    </Box>
  );
}
