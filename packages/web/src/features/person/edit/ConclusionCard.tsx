import { Box, IconButton, TextField, Tooltip, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { Icon, SuretyControl } from '../../../ui';
import type { Surety } from '../types';

/**
 * Story 12.5 — `<ConclusionCard>`: chrome for every per-Conclusion editor
 * (NameFormCard, VitalConclusionCard, etc.).
 *
 * Per the design package's PersonProfileEdit.jsx ConclusionCard
 * component (lines 200–253) and profile-edit.css (lines 168–241):
 * surety-tinted 3px left edge, header (mono CO-ID + label + preferred
 * toggle + delete), body with curator-provided children, footer
 * (SuretyControl + reasoning textarea).
 */

const SURETY_EDGE_COLOR: Record<Surety, string> = {
  certain: 'var(--primary-40)',
  high: 'var(--primary-60)',
  medium: 'var(--secondary-60)',
  low: 'var(--secondary-70)',
  negligible: 'var(--neutral-70)',
};

export interface ConclusionCardProps {
  conclusionId: string;
  /** Uppercase label rendered in the header (e.g., "BORN", "NAME", "DIED"). */
  label: string;
  surety: Surety;
  preferred: boolean;
  reasoning: string;
  /** True when this is the only conclusion for its fact — disables the delete button. */
  isOnlyForFact: boolean;
  /** Indicates this card is a new draft (not yet saved). */
  isDraft?: boolean;
  /** Disable in-place editing of value/place/etc. fields. The card still
   * accepts reasoning/preferred changes for existing conclusions. */
  fieldsReadOnly?: boolean;
  onSuretyChange: (next: Surety) => void;
  onPreferredChange: (next: boolean) => void;
  onReasoningChange: (next: string) => void;
  onDelete: () => void;
  /** Body content (value editor, place editor, etc.). */
  children: ReactNode;
}

export function ConclusionCard({
  conclusionId,
  label,
  surety,
  preferred,
  reasoning,
  isOnlyForFact,
  isDraft = false,
  fieldsReadOnly = false,
  onSuretyChange,
  onPreferredChange,
  onReasoningChange,
  onDelete,
  children,
}: ConclusionCardProps) {
  return (
    <Box
      data-testid={`conclusion-card-${conclusionId}`}
      data-conclusion-id={conclusionId}
      data-draft={isDraft ? 'true' : undefined}
      data-preferred={preferred ? 'true' : undefined}
      sx={{
        position: 'relative',
        borderRadius: 'var(--radius-sm, 8px)',
        backgroundColor: 'var(--neutral-99)',
        border: preferred
          ? '2px solid var(--primary-60)'
          : '1px solid var(--border-1)',
        boxShadow: preferred ? '0 0 0 2px var(--primary-90)' : 'none',
        overflow: 'hidden',
      }}
    >
      {/* Header: ID + label + preferred toggle + delete */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 1.5,
          py: 1,
          backgroundColor: 'var(--neutral-94)',
          borderBottom: '1px solid var(--border-1)',
        }}
      >
        <Typography
          variant="caption"
          sx={{
            fontFamily: 'var(--font-mono, "JetBrains Mono", monospace)',
            fontSize: 10,
            color: 'var(--fg-3)',
          }}
        >
          {conclusionId.slice(0, 16)}…
        </Typography>
        <Typography
          variant="overline"
          sx={{
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--fg-2)',
            letterSpacing: '0.06em',
          }}
        >
          {label}
        </Typography>
        {isDraft && (
          <Typography
            variant="caption"
            sx={{
              fontSize: 10,
              color: 'var(--tertiary-50, #5882ad)',
              fontStyle: 'italic',
            }}
          >
            draft
          </Typography>
        )}
        <Box sx={{ flex: 1 }} />
        {/* Review patch (H6) — disable the star-toggle when this is the
            only conclusion for its fact AND it's already preferred.
            Demoting would leave the fact with zero preferred, violating
            FR12 "exactly one preferred per fact". */}
        <Tooltip
          title={
            isOnlyForFact && preferred
              ? 'Cannot demote the only preferred conclusion. Add a competing interpretation first.'
              : preferred
                ? 'Preferred (one per fact)'
                : 'Mark as preferred'
          }
        >
          {/* span wrapper so Tooltip's listener binds when the IconButton
              is disabled (MUI quirk). */}
          <span>
            <IconButton
              size="small"
              onClick={() => onPreferredChange(!preferred)}
              disabled={isOnlyForFact && preferred}
              data-testid={`conclusion-card-${conclusionId}-preferred-toggle`}
              aria-label={preferred ? 'preferred' : 'mark as preferred'}
              sx={{ color: preferred ? 'var(--primary-40)' : 'var(--fg-3)' }}
            >
              <Icon name={preferred ? 'star' : 'star_border'} />
            </IconButton>
          </span>
        </Tooltip>
        {!isOnlyForFact && (
          <Tooltip title="Delete this conclusion">
            <IconButton
              size="small"
              onClick={onDelete}
              data-testid={`conclusion-card-${conclusionId}-delete`}
              aria-label="delete conclusion"
              sx={{ color: 'var(--fg-3)', '&:hover': { color: 'var(--error)' } }}
            >
              <Icon name="delete" />
            </IconButton>
          </Tooltip>
        )}
      </Box>

      {/* Body: surety-tinted 3px left edge + caller content */}
      <Box
        sx={{
          p: 2,
          borderLeft: `3px solid ${SURETY_EDGE_COLOR[surety]}`,
        }}
      >
        {fieldsReadOnly && !isDraft && (
          <Box
            sx={{
              mb: 1.5,
              p: 1,
              backgroundColor: 'var(--neutral-94)',
              borderRadius: 'var(--radius-xs, 4px)',
              fontSize: 12,
              color: 'var(--fg-2)',
              fontStyle: 'italic',
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
            }}
          >
            <Icon name="info" />
            To change date/place/surety, click &ldquo;Add competing interpretation&rdquo; below — it preserves the original.
          </Box>
        )}
        {children}
      </Box>

      {/* Footer: SuretyControl + reasoning textarea */}
      <Box
        sx={{
          p: 2,
          backgroundColor: 'var(--neutral-96)',
          borderTop: '1px solid var(--border-1)',
          display: 'flex',
          flexDirection: 'column',
          gap: 1.5,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="caption" sx={{ color: 'var(--fg-2)', minWidth: 60 }}>
            Surety:
          </Typography>
          <SuretyControl
            surety={surety}
            onChange={onSuretyChange}
            disabled={fieldsReadOnly && !isDraft}
          />
        </Box>
        <TextField
          label="Reasoning"
          placeholder="Why this surety? (required when surety is high/certain without evidence)"
          multiline
          minRows={2}
          value={reasoning}
          onChange={(e) => onReasoningChange(e.target.value)}
          size="small"
          fullWidth
          slotProps={{ htmlInput: { 'aria-label': `reasoning for ${conclusionId}` } }}
        />
      </Box>
    </Box>
  );
}
