import { Box, Skeleton, Tooltip, Typography } from '@mui/material';
import { EntityLink } from './EntityLink';
import { usePlaceHistoricalName } from '../features/person/use-place-historical-name';

/**
 * Story 12.1 — Small chip-style place reference that resolves to the
 * place's contemporaneous name for the given year (e.g., "Skibbereen,
 * Cork, UKGBI (1894)") with a tooltip showing the present-day name
 * when they differ.
 *
 * Renders nothing when `placeId` is undefined or the place fetch fails.
 * Renders a low-opacity skeleton while loading (Story 12.1 P-MED6 review)
 * to reserve layout space and avoid the vitals-strip flicker.
 *
 * Story 12.1 P-MED-AC8 (review): composes `<EntityLink>` for hover /
 * disambiguation parity with other entity-reference renderers.
 */

export interface PlacePillProps {
  placeId: string | undefined;
  /** 4-digit year (e.g., "1894") used to pick the historical name. */
  year?: string | undefined;
}

export function PlacePill({ placeId, year }: PlacePillProps) {
  const { name, displayName, isHistorical, isLoading } = usePlaceHistoricalName(
    placeId,
    year,
  );

  if (!placeId) return null;
  if (isLoading) {
    return (
      <Skeleton
        variant="rounded"
        width={120}
        height={20}
        data-testid="place-pill-skeleton"
        sx={{ display: 'inline-block', borderRadius: 999, opacity: 0.5 }}
      />
    );
  }
  if (name === null) return null;

  const ariaLabel = isHistorical && displayName ? `${name}, now ${displayName}` : name;

  const chip = (
    <Box
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.5,
        px: 1,
        py: 0.25,
        borderRadius: 999,
        backgroundColor: 'var(--neutral-94)',
        color: 'var(--fg-2)',
        fontSize: 'var(--text-body-sm)',
        '&:hover': {
          backgroundColor: 'var(--neutral-90)',
        },
      }}
    >
      <EntityLink id={placeId} displayName={name} tone="inherit" />
      {isHistorical && year && (
        <Typography
          component="span"
          variant="caption"
          sx={{ color: 'var(--fg-3)', fontFamily: 'var(--font-mono)' }}
        >
          ({year})
        </Typography>
      )}
    </Box>
  );

  // Story 12.1 P-LOW5 (review): only wrap with a Tooltip when there's
  // actually a "now <displayName>" hint to surface — avoids
  // duplicate-content tooltips that screen readers re-announce.
  if (isHistorical && displayName) {
    return (
      <Tooltip title={`Now ${displayName}`} describeChild placement="top" aria-label={ariaLabel}>
        {chip}
      </Tooltip>
    );
  }
  return chip;
}
