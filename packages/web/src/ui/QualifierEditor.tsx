import { Box, TextField, Typography } from '@mui/material';
import { Icon } from './Icon';

/**
 * Story 12.6 AC6 — `<QualifierEditor>`: edits a Relation.qualifiers shape
 * `{start_time?, end_time?, end_reason?}`.
 *
 * Per design's PersonRelationshipsEdit.jsx:109-146 + profile-rel-edit.css's
 * `.qe-fields` 4-column grid: start_time TextField + arrow icon +
 * end_time TextField (placeholder "YYYY or 'ongoing'") + end_reason
 * free-text TextField (placeholder e.g. "his death", "divorced").
 *
 * All three fields are free-text strings — no DateValue parsing in v0.5
 * because the schema's qualifiers shape is strings only. Server enforces
 * start_time <= end_time when both are present.
 */

export interface RelationQualifiersValue {
  start_time?: string;
  end_time?: string;
  end_reason?: string;
}

export interface QualifierEditorProps {
  value: RelationQualifiersValue;
  onChange: (next: RelationQualifiersValue) => void;
  disabled?: boolean;
}

export function QualifierEditor({ value, onChange, disabled = false }: QualifierEditorProps) {
  function patch(p: Partial<RelationQualifiersValue>) {
    const next: RelationQualifiersValue = { ...value, ...p };
    // Drop empty-string keys so the object stays minimal.
    if (next.start_time !== undefined && next.start_time.length === 0) delete next.start_time;
    if (next.end_time !== undefined && next.end_time.length === 0) delete next.end_time;
    if (next.end_reason !== undefined && next.end_reason.length === 0) delete next.end_reason;
    onChange(next);
  }

  return (
    <Box
      data-testid="qualifier-editor"
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', sm: '1fr auto 1fr 1.5fr' },
        gap: 1.25,
        alignItems: { sm: 'flex-end' },
      }}
    >
      <TextField
        label="Started"
        placeholder="YYYY or YYYY-MM-DD"
        value={value.start_time ?? ''}
        onChange={(e) => patch({ start_time: e.target.value })}
        disabled={disabled}
        size="small"
        slotProps={{ htmlInput: { 'aria-label': 'relation start time', 'data-testid': 'qualifier-start-time' } }}
      />
      <Box
        sx={{
          display: { xs: 'none', sm: 'inline-flex' },
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--fg-4, var(--fg-3))',
          pb: 1,
        }}
      >
        <Icon name="east" />
      </Box>
      <TextField
        label="Ended"
        placeholder="YYYY or 'ongoing'"
        value={value.end_time ?? ''}
        onChange={(e) => patch({ end_time: e.target.value })}
        disabled={disabled}
        size="small"
        slotProps={{ htmlInput: { 'aria-label': 'relation end time', 'data-testid': 'qualifier-end-time' } }}
      />
      <Box>
        <TextField
          fullWidth
          label={
            <Box component="span">
              Reason ended{' '}
              <Typography component="span" variant="caption" sx={{ color: 'var(--fg-3)' }}>
                optional
              </Typography>
            </Box>
          }
          placeholder='e.g. "his death", "divorced"'
          value={value.end_reason ?? ''}
          onChange={(e) => patch({ end_reason: e.target.value })}
          disabled={disabled}
          size="small"
          slotProps={{ htmlInput: { 'aria-label': 'reason the relation ended', 'data-testid': 'qualifier-end-reason' } }}
        />
      </Box>
    </Box>
  );
}
