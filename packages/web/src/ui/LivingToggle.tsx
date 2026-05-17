import { Box, FormControlLabel, Switch, Typography } from '@mui/material';

/**
 * Story 12.5 AC9 — `<LivingToggle>`: a switch above the "Died" section
 * that gates whether death conclusions are surfaced on the edit page.
 *
 * Persists via `update_person_metadata({frontmatter: {living: <bool>}})`.
 * `undefined` (the schema default for legacy persons) treats as `false`
 * visually but does NOT auto-persist on first render — only when the
 * curator explicitly toggles (mirrors Story 12.4 Pitfall 10).
 *
 * When `true`, the parent edit page hides the Died section's
 * VitalConclusionCard list and replaces it with a "Marked as still
 * living" pill. Existing death conclusions remain in
 * `Person.conclusions[]` (UI-only gate).
 */

export interface LivingToggleProps {
  living: boolean | undefined;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}

export function LivingToggle({ living, onChange, disabled = false }: LivingToggleProps) {
  const checked = living === true;
  return (
    <Box
      data-testid="living-toggle"
      data-living={checked ? 'true' : 'false'}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 0.5,
        p: 1.5,
        borderRadius: 'var(--radius-md, 12px)',
        backgroundColor: checked ? 'var(--success-container)' : 'var(--neutral-94)',
        border: '1px solid var(--border-1)',
        transition: 'background-color 160ms ease',
      }}
    >
      <FormControlLabel
        control={
          <Switch
            checked={checked}
            onChange={(_e, next) => onChange(next)}
            disabled={disabled}
            slotProps={{
              input: { 'aria-label': checked ? 'Currently living' : 'Mark as still living' },
            }}
          />
        }
        label={
          <Typography variant="body2" sx={{ fontWeight: 500 }}>
            {checked ? 'Currently living' : 'Mark as still living'}
          </Typography>
        }
      />
      <Typography
        variant="caption"
        sx={{ color: 'var(--fg-2)', fontSize: 'var(--text-label, 12px)' }}
      >
        Death details hidden &middot; profile shown as &lsquo;living&rsquo; on public-tree exports
      </Typography>
    </Box>
  );
}
