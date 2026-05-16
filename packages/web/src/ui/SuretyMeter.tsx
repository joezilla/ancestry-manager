import { Box } from '@mui/material';
import type { Surety } from '../features/person/types';

/**
 * Story 12.3 — 5-bar variant of `<SuretyBadge>`.
 *
 * The badge form (Story 2.4) is a text-labeled chip — great when the
 * surety is the focal signal of a row. The meter form is denser: 5
 * small horizontal bars where the leftmost N are tinted by the surety
 * level (per the SURETY_EDGE_COLOR map from FactCard). Used by
 * `<FamilyCard>` and `<StagedWriteCard>` where the surety is one of
 * several columns and a text chip would crowd the layout.
 *
 * Accessibility: surface the level as `aria-label` ("surety: medium")
 * so screen readers get the same affordance as the badge form.
 */

const SURETY_LEVEL: Record<Surety, number> = {
  certain: 5,
  high: 4,
  medium: 3,
  low: 2,
  negligible: 1,
};

const SURETY_FILL: Record<Surety, string> = {
  certain: 'var(--primary-40)',
  high: 'var(--primary-60)',
  medium: 'var(--secondary-60)',
  low: 'var(--secondary-70)',
  negligible: 'var(--neutral-70)',
};

export interface SuretyMeterProps {
  surety: Surety;
  /** Bar width in px. Default 4. */
  barWidth?: number;
  /** Bar height in px. Default 12. */
  barHeight?: number;
}

export function SuretyMeter({ surety, barWidth = 4, barHeight = 12 }: SuretyMeterProps) {
  const level = SURETY_LEVEL[surety];
  const fill = SURETY_FILL[surety];
  return (
    <Box
      data-testid={`surety-meter-${surety}`}
      data-surety={surety}
      role="img"
      aria-label={`surety: ${surety}`}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.5,
      }}
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <Box
          key={i}
          sx={{
            width: barWidth,
            height: barHeight,
            borderRadius: 1,
            backgroundColor: i <= level ? fill : 'var(--neutral-90)',
          }}
        />
      ))}
    </Box>
  );
}
