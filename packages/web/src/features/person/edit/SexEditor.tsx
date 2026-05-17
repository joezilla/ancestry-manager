import { Box, TextField, Typography } from '@mui/material';
import { Icon, SuretyControl } from '../../../ui';
import type { Surety } from '../types';

/**
 * Story 12.5 AC3 — `<SexEditor>`: 4-tile sex chooser + as-recorded
 * TextField + SuretyControl.
 *
 * Per the design package's PersonProfileEdit.jsx SexEditor (lines
 * 341–384) and profile-edit.css (lines 443–470).
 *
 * Save semantics:
 *   - `sex` change fires `update_person_metadata({frontmatter: {sex}})`.
 *   - non-empty `as_recorded` fires `create_conclusion({fact:'sex_as_recorded', value, ...})`
 *     (NEW fact-name convention introduced in Story 12.5).
 *
 * Renders directly without the ConclusionCard wrapper (Sex is a
 * frontmatter field, not a Conclusion).
 */

export type SexValue = 'female' | 'male' | 'other' | 'unknown';

const SEX_OPTIONS: ReadonlyArray<{
  value: SexValue;
  label: string;
  icon: string;
}> = [
  { value: 'female', label: 'Female', icon: 'female' },
  { value: 'male', label: 'Male', icon: 'male' },
  { value: 'other', label: 'Other', icon: 'transgender' },
  { value: 'unknown', label: 'Unknown', icon: 'help_outline' },
];

export interface SexEditorState {
  sex: SexValue | undefined;
  as_recorded: string;
  surety: Surety;
}

export interface SexEditorProps {
  state: SexEditorState;
  onChange: (next: SexEditorState) => void;
  disabled?: boolean;
}

export function SexEditor({ state, onChange, disabled = false }: SexEditorProps) {
  function patch(p: Partial<SexEditorState>) {
    onChange({ ...state, ...p });
  }

  return (
    <Box data-testid="sex-editor" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: 1,
        }}
      >
        {SEX_OPTIONS.map((opt) => {
          const isActive = state.sex === opt.value;
          return (
            <Box
              key={opt.value}
              role="button"
              data-testid={`sex-tile-${opt.value}`}
              data-active={isActive ? 'true' : undefined}
              aria-pressed={isActive}
              aria-label={`set sex to ${opt.value}`}
              tabIndex={disabled ? -1 : 0}
              onClick={() => !disabled && patch({ sex: opt.value })}
              onKeyDown={(e) => {
                if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  patch({ sex: opt.value });
                }
              }}
              sx={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 0.5,
                py: 1.5,
                px: 1,
                borderRadius: 'var(--radius-sm, 8px)',
                border: isActive ? '2px solid var(--primary-40)' : '1px solid var(--border-1)',
                backgroundColor: isActive ? 'var(--primary-95)' : 'var(--neutral-99)',
                color: isActive ? 'var(--primary-40)' : 'var(--fg-3)',
                cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.5 : 1,
                transition: 'all 120ms ease',
                '&:hover': {
                  borderColor: disabled ? undefined : 'var(--primary-60)',
                },
              }}
            >
              <Icon name={opt.icon} />
              <Typography variant="body2" sx={{ fontSize: 13, fontWeight: 500 }}>
                {opt.label}
              </Typography>
            </Box>
          );
        })}
      </Box>

      <TextField
        label="As literally recorded (optional)"
        placeholder="Preserve the verbatim transcription, e.g. 'femme' or 'M'"
        value={state.as_recorded}
        onChange={(e) => patch({ as_recorded: e.target.value })}
        disabled={disabled}
        size="small"
        fullWidth
        slotProps={{ htmlInput: { 'aria-label': 'sex as literally recorded' } }}
      />

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
        <Typography variant="caption" sx={{ color: 'var(--fg-2)', minWidth: 60 }}>
          Surety:
        </Typography>
        {/* Review patch (H8) — surety applies to the as_recorded
            Conclusion specifically. When the as_recorded field is empty,
            there's no target Conclusion to attach the surety to, so the
            control is disabled with a hint. */}
        <SuretyControl
          surety={state.surety}
          onChange={(next) => patch({ surety: next })}
          disabled={disabled || state.as_recorded.trim().length === 0}
        />
        {state.as_recorded.trim().length === 0 && (
          <Typography variant="caption" sx={{ color: 'var(--fg-3)', fontStyle: 'italic' }}>
            (enabled once &ldquo;as recorded&rdquo; has a value)
          </Typography>
        )}
      </Box>
    </Box>
  );
}
