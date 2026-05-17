import { Box, TextField, Tooltip, Typography } from '@mui/material';
import { DateValueEditor, PlaceEditor, type PlaceRef } from '../../../ui';
import { ConclusionCard } from './ConclusionCard';
import type { Conclusion, DateValue, Surety } from '../types';

/**
 * Story 12.5 AC4/AC5 — `<VitalConclusionCard>`: per-Conclusion editor
 * for `born` / `died` facts.
 *
 * Per the design package's PersonProfileEdit.jsx VitalConclusionCard
 * (lines 389–427) — DateValueEditor + PlaceEditor + (Died-only)
 * cause/note free-text field.
 *
 * Existing conclusions: value/place are read-only (per Story 12.5
 * "preserve Conclusion shape" intent). Only reasoning + preferred
 * in-place patchable.
 *
 * Drafts: all fields editable; saving stages create_conclusion.
 */

export type VitalKind = 'born' | 'died';

export interface VitalDraft {
  draftId: string;
  value: DateValue | null;
  place: PlaceRef | null;
  note?: string; // died only
  surety: Surety;
  preferred: boolean;
  reasoning: string;
}

export type VitalState =
  | { kind: 'existing'; conclusion: Conclusion; preferred: boolean; reasoning: string; surety: Surety }
  | { kind: 'draft'; draft: VitalDraft };

export interface VitalConclusionCardProps {
  vitalKind: VitalKind;
  state: VitalState;
  isOnlyForFact: boolean;
  onChange: (next: VitalState) => void;
  onDelete: () => void;
}

export function VitalConclusionCard({
  vitalKind,
  state,
  isOnlyForFact,
  onChange,
  onDelete,
}: VitalConclusionCardProps) {
  const isDraft = state.kind === 'draft';
  const conclusionId = isDraft ? `draft-${state.draft.draftId}` : state.conclusion.id;
  const surety = isDraft ? state.draft.surety : state.surety;
  const preferred = isDraft ? state.draft.preferred : state.preferred;
  const reasoning = isDraft ? state.draft.reasoning : state.reasoning;

  // Display values for read-only existing conclusions.
  const displayDateValue: DateValue | null = isDraft
    ? state.draft.value
    : isDateValue(state.conclusion.value)
      ? state.conclusion.value
      : null;
  const displayPlace: PlaceRef | null = isDraft
    ? state.draft.place
    : extractPlaceFromConclusion(state.conclusion);
  const displayNote = isDraft
    ? state.draft.note ?? ''
    : ((state.conclusion.qualifiers as Record<string, unknown> | undefined)?.note as
        | string
        | undefined) ?? '';

  function patchDraft(patch: Partial<VitalDraft>) {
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

  return (
    <ConclusionCard
      conclusionId={conclusionId}
      label={vitalKind.toUpperCase()}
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
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box>
          <Typography variant="caption" sx={{ display: 'block', color: 'var(--fg-2)', mb: 0.5 }}>
            Date
          </Typography>
          <DateValueEditor
            value={displayDateValue}
            onChange={(next) => isDraft && patchDraft({ value: next })}
            disabled={!isDraft}
          />
        </Box>
        {/* Review patch (H2) — place picker is rendered for design
            fidelity but DISABLED in v0.5. Server's create_conclusion
            for vital facts requires a strict DateValue per Story 12.4
            H9; place doesn't fit there, and qualifiers allowlist
            permits only start_time/end_time. Deferred to future story. */}
        <Box>
          <Typography variant="caption" sx={{ display: 'block', color: 'var(--fg-2)', mb: 0.5 }}>
            Place {isDraft && '(preview only — not persisted in v0.5)'}
          </Typography>
          <Tooltip title="Place persistence on vital conclusions arrives in a future story (requires conclusion schema extension)">
            <span>
              <PlaceEditor
                place={displayPlace}
                onChange={() => {
                  /* H2 — picker is preview-only in v0.5; ignore changes. */
                }}
                disabled
              />
            </span>
          </Tooltip>
        </Box>
        {vitalKind === 'died' && (
          // Review patch (H3) — cause/note field rendered for design
          // fidelity but DISABLED in v0.5. Server's qualifiers allowlist
          // permits only start_time/end_time. The Reasoning textarea
          // below (in ConclusionCard footer) is the curator's free-text
          // outlet for any equivalent narrative until a future story
          // expands the schema.
          <Tooltip title="Cause / note persistence arrives in a future story. Use the Reasoning field below for free-form notes.">
            <span>
              <TextField
                label="Cause / note (preview only — not persisted in v0.5)"
                placeholder="e.g. Carney Hospital · age 78"
                value={displayNote}
                disabled
                size="small"
                fullWidth
                slotProps={{ htmlInput: { 'aria-label': `death note for ${conclusionId}` } }}
              />
            </span>
          </Tooltip>
        )}
      </Box>
    </ConclusionCard>
  );
}

function isDateValue(v: unknown): v is DateValue {
  return (
    typeof v === 'object' &&
    v !== null &&
    'precision' in v &&
    typeof (v as { precision: unknown }).precision === 'string'
  );
}

function extractPlaceFromConclusion(c: Conclusion): PlaceRef | null {
  if (typeof c.value === 'object' && c.value !== null && !('precision' in c.value)) {
    const v = c.value as Record<string, unknown>;
    if (typeof v.place_ref === 'string') return { place_ref: v.place_ref };
    if (typeof v.place_text === 'string') return { place_text: v.place_text };
  }
  // Place may also live in qualifiers — fall back.
  const q = c.qualifiers as Record<string, unknown> | undefined;
  if (q?.place_ref && typeof q.place_ref === 'string') return { place_ref: q.place_ref };
  if (q?.place_text && typeof q.place_text === 'string') return { place_text: q.place_text };
  return null;
}
