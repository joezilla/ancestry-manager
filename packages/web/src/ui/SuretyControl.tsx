import { Box } from '@mui/material';
import type { KeyboardEvent } from 'react';
import type { Surety } from '../features/person/types';

/**
 * Story 12.5 AC8 — `<SuretyControl>`: clickable 5-bar variant of
 * `<SuretyMeter>` (Story 12.3). Curators click any of the 5 bars to set
 * the surety level for the parent Conclusion (or other surety-bearing
 * entity). Keyboard accessible: Tab to focus, Arrow Left/Right to
 * decrement/increment, Home/End to jump to min/max.
 *
 * Renders the same bar visuals as SuretyMeter (surety-tinted leftmost N
 * bars) so the read-side and edit-side stay visually consistent. The
 * onChange callback fires synchronously on every level change.
 */

const SURETY_LEVELS: ReadonlyArray<Surety> = [
  'negligible',
  'low',
  'medium',
  'high',
  'certain',
];

const SURETY_LEVEL_NUM: Record<Surety, number> = {
  negligible: 1,
  low: 2,
  medium: 3,
  high: 4,
  certain: 5,
};

const SURETY_FILL: Record<Surety, string> = {
  certain: 'var(--primary-40)',
  high: 'var(--primary-60)',
  medium: 'var(--secondary-60)',
  low: 'var(--secondary-70)',
  negligible: 'var(--neutral-70)',
};

export interface SuretyControlProps {
  surety: Surety;
  onChange: (next: Surety) => void;
  disabled?: boolean;
  /** Bar width in px. Default 6 (slightly larger than the read-side SuretyMeter for click target). */
  barWidth?: number;
  /** Bar height in px. Default 16. */
  barHeight?: number;
}

export function SuretyControl({
  surety,
  onChange,
  disabled = false,
  barWidth = 6,
  barHeight = 16,
}: SuretyControlProps) {
  const level = SURETY_LEVEL_NUM[surety];
  const fill = SURETY_FILL[surety];

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    let nextLevel: number | null = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      nextLevel = Math.max(1, level - 1);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      nextLevel = Math.min(5, level + 1);
    } else if (e.key === 'Home') {
      nextLevel = 1;
    } else if (e.key === 'End') {
      nextLevel = 5;
    }
    if (nextLevel !== null && nextLevel !== level) {
      e.preventDefault();
      onChange(SURETY_LEVELS[nextLevel - 1]!);
    }
  }

  return (
    <Box
      role="slider"
      aria-label={`surety: ${surety}; click bars or use arrow keys to change`}
      aria-valuemin={1}
      aria-valuemax={5}
      aria-valuenow={level}
      aria-valuetext={surety}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={handleKeyDown}
      data-testid={`surety-control-${surety}`}
      data-surety={surety}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.5,
        cursor: disabled ? 'not-allowed' : 'pointer',
        outline: 'none',
        padding: '4px',
        borderRadius: '4px',
        '&:focus-visible': {
          outline: '2px solid var(--primary-40)',
          outlineOffset: '2px',
        },
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <Box
          key={i}
          role="button"
          aria-label={`set surety to ${SURETY_LEVELS[i - 1]}`}
          tabIndex={-1}
          onClick={(e) => {
            if (disabled) return;
            e.stopPropagation();
            onChange(SURETY_LEVELS[i - 1]!);
          }}
          sx={{
            width: barWidth,
            height: barHeight,
            borderRadius: 1,
            backgroundColor: i <= level ? fill : 'var(--neutral-90)',
            cursor: disabled ? 'not-allowed' : 'pointer',
            transition: 'background-color 120ms ease',
            '&:hover': {
              backgroundColor: disabled
                ? undefined
                : i <= level
                  ? fill
                  : 'var(--neutral-80)',
            },
          }}
        />
      ))}
    </Box>
  );
}
