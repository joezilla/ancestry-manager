import { Box, Tooltip, Typography } from '@mui/material';
import { Icon } from '../../../ui';

/**
 * Story 12.6 — `<EvidenceChips>`: read-only display of a relation's
 * `evidence_refs[]`. Each ref is a composite `S-<ULID>#EV-<ULID>` string.
 *
 * Adding/removing citations on a relation is out of scope for v0.5 (no
 * EvidencePicker exists yet). Matches Story 12.5's read-only-evidence-on-
 * edit-page convention. When the v0.6 EvidencePicker arrives, this
 * component grows an `onRemove` prop without breaking callers.
 */

export interface EvidenceChipsProps {
  evidenceRefs: string[];
}

export function EvidenceChips({ evidenceRefs }: EvidenceChipsProps) {
  if (evidenceRefs.length === 0) {
    return (
      <Box
        data-testid="evidence-chips-empty"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.5,
          color: 'var(--fg-3)',
          fontSize: 12,
          fontStyle: 'italic',
        }}
      >
        <Icon name="info" />
        No evidence cited
      </Box>
    );
  }
  return (
    <Box
      data-testid="evidence-chips"
      sx={{ display: 'inline-flex', flexWrap: 'wrap', gap: 0.5, alignItems: 'center' }}
    >
      {evidenceRefs.map((ref) => {
        // Split S-<ULID>#EV-<ULID> for compact display.
        const [sourceId, evId] = ref.split('#');
        const shortSource = sourceId?.slice(0, 6) ?? ref;
        const shortEv = evId?.slice(0, 6) ?? '';
        return (
          <Tooltip title={ref} key={ref}>
            <Box
              data-testid="evidence-chip"
              data-ref={ref}
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.25,
                px: 0.75,
                py: 0.25,
                borderRadius: 999,
                backgroundColor: 'var(--neutral-94)',
                fontSize: 'var(--text-label, 11px)',
                color: 'var(--fg-2)',
                fontFamily: 'var(--font-mono, monospace)',
              }}
            >
              <Icon name="attachment" />
              <Typography component="span" variant="caption" sx={{ fontFamily: 'inherit' }}>
                {shortSource}…/{shortEv}…
              </Typography>
            </Box>
          </Tooltip>
        );
      })}
    </Box>
  );
}
