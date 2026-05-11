import { Chip } from '@mui/material';
import type { Surety } from '../features/person/types';

/**
 * Color + display config per surety level. Uses MUI's semantic palette so the
 * theme can override globally. Don't rely on red-vs-green alone: each level
 * has a distinct hue AND its own text label, so the message reads correctly
 * for deuteranopic / protanopic viewers.
 */
const SURETY_CONFIG: Record<
  Surety,
  { color: 'default' | 'warning' | 'info' | 'success' | 'primary'; label: string }
> = {
  negligible: { color: 'default', label: 'negligible' },
  low: { color: 'warning', label: 'low' },
  medium: { color: 'info', label: 'medium' },
  high: { color: 'success', label: 'high' },
  certain: { color: 'primary', label: 'certain' },
};

export interface SuretyBadgeProps {
  surety: Surety;
  size?: 'small' | 'medium';
}

/**
 * Color-coded badge for a Surety level. Text label remains the authoritative
 * cue (color is a hint). Sized as a small MUI Chip by default.
 */
export function SuretyBadge({ surety, size = 'small' }: SuretyBadgeProps) {
  const config = SURETY_CONFIG[surety];
  return (
    <Chip
      label={config.label}
      color={config.color}
      size={size}
      variant="outlined"
      // role="status" is implicit via Chip; explicit aria-label for screen
      // readers makes the semantic clear: "surety: medium" rather than just
      // "medium" out of context.
      aria-label={`surety: ${config.label}`}
    />
  );
}
