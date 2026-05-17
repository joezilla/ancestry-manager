import { Box, Checkbox, FormControlLabel, Typography } from '@mui/material';
import type { RelationKind } from '../../../api/entities';
import { RECIPROCAL_KIND } from '../reciprocal';
import { usePersonName } from '../../source/use-person-name';

/**
 * Story 12.6 AC7 — `<AutoMirrorCheckbox>`: default-checked toggle that maps
 * to the server's `auto_mirror` flag. Per the design package
 * (PersonRelationshipsEdit.jsx:240-254), the label is bold + dynamic:
 *
 *   ✓ Auto-create reverse link
 *     Also record this on **{OTHER}** as a "{REVERSE_KIND}" relationship.
 *     Each direction keeps its own surety + provenance.
 *
 * Where {OTHER} resolves to the other-person's display_name via
 * `usePersonName` and {REVERSE_KIND} comes from RECIPROCAL_KIND (Story 12.4
 * web mirror). When `otherPersonId` is null, the label falls back to
 * "Also create the reverse link" with no specific name.
 */

export interface AutoMirrorCheckboxProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  otherPersonId: string | null;
  kind: RelationKind;
  disabled?: boolean;
}

export function AutoMirrorCheckbox({
  checked,
  onChange,
  otherPersonId,
  kind,
  disabled = false,
}: AutoMirrorCheckboxProps) {
  const otherName = usePersonName(otherPersonId ?? undefined);
  const reverseKind = RECIPROCAL_KIND[kind];
  return (
    <Box
      data-testid="auto-mirror-checkbox"
      sx={{
        display: 'flex',
        gap: 1.25,
        px: 1.5,
        py: 1.25,
        backgroundColor: 'var(--neutral-99)',
        borderRadius: 'var(--radius-md, 10px)',
        border: '1px solid var(--border-1)',
        alignItems: 'flex-start',
      }}
    >
      <FormControlLabel
        sx={{ alignItems: 'flex-start', m: 0, gap: 1.25 }}
        control={
          <Checkbox
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
            disabled={disabled}
            data-testid="auto-mirror-input"
            sx={{ p: 0.5, color: 'var(--primary-40)', mt: '-2px' }}
          />
        }
        label={
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
            <Typography
              variant="body2"
              sx={{ color: 'var(--fg-1)', fontWeight: 600, fontSize: 13 }}
            >
              Auto-create reverse link
            </Typography>
            <Typography
              variant="caption"
              sx={{ color: 'var(--fg-2)', fontSize: 12, lineHeight: 1.5 }}
            >
              {otherPersonId !== null && reverseKind !== undefined ? (
                <>
                  Also record this on{' '}
                  <Box component="b" sx={{ color: 'var(--fg-1)', fontWeight: 600 }}>
                    {otherName ?? otherPersonId}
                  </Box>{' '}
                  as a{' '}
                  <Box
                    component="b"
                    sx={{
                      fontFamily: 'var(--font-mono, monospace)',
                      backgroundColor: 'var(--neutral-94)',
                      px: 0.75,
                      borderRadius: 0.5,
                      color: 'var(--fg-1)',
                      fontWeight: 600,
                    }}
                  >
                    {reverseKind}
                  </Box>{' '}
                  relationship. Each direction keeps its own surety + provenance.
                </>
              ) : (
                <>Also create the reverse link on the other person&apos;s record.</>
              )}
            </Typography>
          </Box>
        }
      />
    </Box>
  );
}
