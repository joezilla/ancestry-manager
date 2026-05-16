import { Box, Button, Card, CardContent, Typography } from '@mui/material';
import { extractYear } from './extract-year';
import type { Conclusion } from './types';

export interface MiniTimelineProps {
  conclusions: Conclusion[] | undefined;
  onJumpToFacts: () => void;
}

/**
 * Story 12.1 — Overview pillar. 30px-tall horizontal SVG sparkline
 * plotting one dot per dated Conclusion across the lifespan, plus a
 * "View all facts →" CTA jumping to the Facts tab.
 */
export function MiniTimeline({ conclusions, onJumpToFacts }: MiniTimelineProps) {
  const years = (conclusions ?? [])
    .map((c) => extractYear(c.value))
    .filter((y): y is string => y !== null)
    .map((y) => Number.parseInt(y, 10))
    .filter((y) => Number.isFinite(y));

  let svg = null as null | { min: number; max: number; dots: number[] };
  if (years.length >= 2) {
    const min = Math.min(...years);
    const max = Math.max(...years);
    svg = { min, max, dots: years };
  }

  return (
    <Card variant="outlined" data-testid="mini-timeline">
      <CardContent>
        <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
          Timeline preview
        </Typography>
        <Box sx={{ mt: 1, mb: 2 }}>
          {svg ? (
            <Box
              component="svg"
              data-testid="mini-timeline-svg"
              viewBox="0 0 100 12"
              preserveAspectRatio="none"
              sx={{ width: '100%', height: 30, display: 'block' }}
            >
              <line
                x1="0"
                y1="6"
                x2="100"
                y2="6"
                stroke="var(--neutral-90)"
                strokeWidth="0.5"
              />
              {svg.dots.map((y, i) => {
                const x =
                  svg!.max === svg!.min
                    ? 50
                    : ((y - svg!.min) / (svg!.max - svg!.min)) * 100;
                return (
                  <circle
                    key={`${y}-${i}`}
                    cx={x}
                    cy={6}
                    r={2}
                    fill="var(--primary-40)"
                  />
                );
              })}
            </Box>
          ) : (
            <Typography variant="body2" color="text.secondary">
              No dated facts yet.
            </Typography>
          )}
        </Box>
        <Button
          fullWidth
          variant="outlined"
          onClick={onJumpToFacts}
          data-testid="mini-timeline-cta"
          sx={{
            backgroundColor: 'var(--primary-95)',
            borderColor: 'var(--primary-90)',
            color: 'var(--primary-30)',
          }}
        >
          View all facts →
        </Button>
      </CardContent>
    </Card>
  );
}
