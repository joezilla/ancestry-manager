import { Box, MenuItem, TextField, Tooltip, Typography } from '@mui/material';
import { DateValueEditor } from '../../../ui';
import { ConclusionCard } from './ConclusionCard';
import type { Conclusion, DateValue, Surety } from '../types';

/**
 * Story 12.5 AC2 — `<NameFormCard>`: per-name-Conclusion editor.
 *
 * For EXISTING name conclusions: name + form picker + "when in use"
 * date editor render read-only; only reasoning + preferred are
 * in-place editable (server's update_conclusion supports only those).
 * To change other fields, the curator clicks "Add name form" which
 * opens a fresh draft NameFormCard.
 *
 * For DRAFT name conclusions: all fields are editable; saving stages
 * `create_conclusion({fact:'name', value: <name>, ...})`.
 */

const FORM_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'maiden', label: 'Maiden' },
  { value: 'married', label: 'Married' },
  { value: 'anglicized', label: 'Anglicized' },
  { value: 'diminutive', label: 'Diminutive' },
  { value: 'religious', label: 'Religious' },
  { value: 'other', label: 'Other' },
];

export interface NameFormDraft {
  /** Local draft id (for keying). Real CO-id minted server-side. */
  draftId: string;
  value: string;
  form: string;
  qualifiers?: { start_time?: string; end_time?: string };
  surety: Surety;
  preferred: boolean;
  reasoning: string;
}

export type NameFormState =
  | { kind: 'existing'; conclusion: Conclusion; preferred: boolean; reasoning: string; surety: Surety }
  | { kind: 'draft'; draft: NameFormDraft };

export interface NameFormCardProps {
  state: NameFormState;
  isOnlyForFact: boolean;
  onChange: (next: NameFormState) => void;
  onDelete: () => void;
}

export function NameFormCard({ state, isOnlyForFact, onChange, onDelete }: NameFormCardProps) {
  const isDraft = state.kind === 'draft';
  const conclusionId = isDraft ? `draft-${state.draft.draftId}` : state.conclusion.id;
  const surety = isDraft ? state.draft.surety : state.surety;
  const preferred = isDraft ? state.draft.preferred : state.preferred;
  const reasoning = isDraft ? state.draft.reasoning : state.reasoning;

  // Display values for read-only existing conclusions.
  const displayName = isDraft
    ? state.draft.value
    : typeof state.conclusion.value === 'string'
      ? state.conclusion.value
      : '(complex value)';
  const displayForm = isDraft
    ? state.draft.form
    : ((state.conclusion.qualifiers as Record<string, unknown> | undefined)?.form as
        | string
        | undefined) ?? 'other';
  const displayQualifiers = isDraft
    ? state.draft.qualifiers
    : ((state.conclusion.qualifiers as { start_time?: string; end_time?: string } | undefined) ??
      undefined);

  function patchDraft(patch: Partial<NameFormDraft>) {
    if (!isDraft) return;
    onChange({ kind: 'draft', draft: { ...state.draft, ...patch } });
  }

  function patchExisting(patch: { preferred?: boolean; reasoning?: string; surety?: Surety }) {
    if (state.kind !== 'existing') return;
    onChange({
      kind: 'existing',
      conclusion: state.conclusion,
      preferred: patch.preferred ?? state.preferred,
      reasoning: patch.reasoning ?? state.reasoning,
      surety: patch.surety ?? state.surety,
    });
  }

  function handleSuretyChange(next: Surety) {
    if (isDraft) patchDraft({ surety: next });
    else patchExisting({ surety: next });
  }
  function handlePreferredChange(next: boolean) {
    if (isDraft) patchDraft({ preferred: next });
    else patchExisting({ preferred: next });
  }
  function handleReasoningChange(next: string) {
    if (isDraft) patchDraft({ reasoning: next });
    else patchExisting({ reasoning: next });
  }

  // Build the DateValue passthrough for the "when in use" qualifier.
  // Currently, qualifiers store start_time / end_time as ISO strings;
  // the design's "when in use" maps to a date range. For simplicity in
  // 12.5 we render start_time only as a single date.
  const qualifierDateValue: DateValue | null =
    displayQualifiers?.start_time
      ? { precision: 'exact', value: displayQualifiers.start_time, surety: 'medium' }
      : null;

  function handleQualifierDateChange(next: DateValue | null) {
    if (!isDraft) return;
    if (next === null) {
      patchDraft({ qualifiers: {} });
    } else if (next.precision === 'exact' || next.precision === 'circa' || next.precision === 'before' || next.precision === 'after') {
      patchDraft({ qualifiers: { start_time: next.value } });
    } else if (next.precision === 'between') {
      patchDraft({ qualifiers: { start_time: next.from, end_time: next.to } });
    }
  }

  return (
    <ConclusionCard
      conclusionId={conclusionId}
      label="NAME"
      surety={surety}
      preferred={preferred}
      reasoning={reasoning}
      isOnlyForFact={isOnlyForFact}
      isDraft={isDraft}
      fieldsReadOnly={!isDraft}
      onSuretyChange={handleSuretyChange}
      onPreferredChange={handlePreferredChange}
      onReasoningChange={handleReasoningChange}
      onDelete={onDelete}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 200px' }, gap: 1.5 }}>
        <TextField
          label="Name"
          value={displayName}
          onChange={(e) => isDraft && patchDraft({ value: e.target.value })}
          disabled={!isDraft}
          size="small"
          fullWidth
          slotProps={{ htmlInput: { 'aria-label': `name for ${conclusionId}` } }}
        />
        {/* Review patch (H4) — form picker is rendered for design
            fidelity but DISABLED in v0.5. The conclusion schema's
            qualifiers allowlist permits only start_time/end_time, so
            persisting `form` requires either a schema extension OR
            encoding the form into the conclusion's value/reasoning. To
            avoid silently losing data, the picker is disabled with a
            tooltip; the curator can still see the design but knows the
            field isn't persisted yet. Tracked as Story 12.6/12.7 follow-up. */}
        <Tooltip title="Form selection arrives in a future story (requires conclusion-qualifier schema extension)">
          <span>
            <TextField
              select
              label="Form (preview only)"
              value={displayForm}
              disabled
              size="small"
              slotProps={{ htmlInput: { 'aria-label': `form for ${conclusionId}` } }}
            >
              {FORM_OPTIONS.map((opt) => (
                <MenuItem key={opt.value} value={opt.value}>
                  {opt.label}
                </MenuItem>
              ))}
            </TextField>
          </span>
        </Tooltip>
      </Box>
      <Box sx={{ mt: 1.5 }}>
        <Typography variant="caption" sx={{ display: 'block', color: 'var(--fg-2)', mb: 0.5 }}>
          When in use (optional)
        </Typography>
        <DateValueEditor
          value={qualifierDateValue}
          onChange={handleQualifierDateChange}
          disabled={!isDraft}
        />
      </Box>
    </ConclusionCard>
  );
}
