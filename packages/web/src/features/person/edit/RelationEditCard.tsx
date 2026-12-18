import { useMemo } from 'react';
import {
  Box,
  IconButton,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import type { RelationKind, Surety } from '../../../api/entities';
import type { RelationPedigree } from '../types';
import {
  Icon,
  PersonPicker,
  QualifierEditor,
  RelationKindPicker,
  SuretyControl,
  type RelationQualifiersValue,
} from '../../../ui';
import { useAsymmetricCheck } from '../use-asymmetric-check';
import { AutoMirrorCheckbox } from './AutoMirrorCheckbox';
import { EvidenceChips } from './EvidenceChips';
import { ProvenanceFooter } from './ProvenanceFooter';

/**
 * Story 12.6 AC3 + AC9 — `<RelationEditCard>`: full edit-shape card for
 * one relation. Composes PersonPicker + RelationKindPicker +
 * QualifierEditor + Reasoning + SuretyControl + EvidenceChips +
 * AutoMirrorCheckbox + ProvenanceFooter.
 *
 * The card's left edge is surety-tinted (3px) per the design's
 * `.rec.fc-surety-*` rules. AI-staged relations render with a
 * tertiary-tinted gradient background + "AI-staged" pill in the header.
 *
 * **Editing semantics** (mirrors Story 12.5's "preserve shape" convention):
 *   - For EXISTING relations: PersonPicker is read-only (changing
 *     `other_id` is semantically a delete+add, not a patch). RelationKind
 *     is read-only when the card lives in a primary section (locked via
 *     `kindLockedTo`). Surety, qualifiers, reasoning, auto-mirror are
 *     editable in-place.
 *   - For DRAFT relations: all fields editable.
 *
 * The asymmetric warning chip (Story 12.3 pattern) renders in the footer
 * when `useAsymmetricCheck` returns 'asymmetric' or 'unverifiable'. Drafts
 * skip the check (no persisted other_id to look up).
 */

const SURETY_EDGE_COLOR: Record<Surety, string> = {
  certain: 'var(--primary-40)',
  high: 'var(--primary-60)',
  medium: 'var(--secondary-60)',
  low: 'var(--secondary-70)',
  negligible: 'var(--neutral-70)',
};

export interface RelationEditValues {
  kind: RelationKind;
  other_id: string | null;
  surety: Surety;
  qualifiers: RelationQualifiersValue;
  reasoning: string;
  /** Story 18.1 — meaningful for parent/child relations only. */
  pedigree: RelationPedigree;
  evidence_refs: string[];
  autoMirror: boolean;
}

export interface ExistingRelationProvenance {
  created: string;
  updated: string;
  createdByKind?: 'human' | 'agent';
  createdByAgent?: string | null;
}

export type RelationCardState =
  | {
      kind: 'existing';
      relationIndex: number;
      originalKind: RelationKind;
      originalOtherId: string;
      current: RelationEditValues;
      provenance?: ExistingRelationProvenance;
      isAiStaged?: boolean;
    }
  | { kind: 'draft'; draftId: string; current: RelationEditValues };

export interface RelationEditCardProps {
  state: RelationCardState;
  focalPersonId: string;
  /** When set, the RelationKindPicker locks to this subset (primary sections). */
  kindLockedTo?: ReadonlyArray<RelationKind>;
  excludePersonIds?: string[];
  onChange: (next: RelationCardState) => void;
  onDelete: () => void;
}

export function RelationEditCard({
  state,
  focalPersonId,
  kindLockedTo,
  excludePersonIds,
  onChange,
  onDelete,
}: RelationEditCardProps) {
  const v = state.current;
  const isDraft = state.kind === 'draft';
  const isExisting = state.kind === 'existing';
  const isAiStaged = isExisting && state.isAiStaged === true;
  const cardLabel = isDraft
    ? `draft-${state.draftId}`
    : `${state.originalKind}-${state.originalOtherId.slice(0, 12)}`;

  // Review patch (MED-P9): asymmetric chip uses ORIGINAL kind/other_id
  // for existing cards, not the (possibly-edited) current values. If the
  // curator changes an existing Extended-section relation `parent →
  // guardian`, the persisted mirror is still `child` (reciprocal of
  // parent); checking against the edited `guardian` would falsely show
  // "asymmetric" until save commits.
  const asymmetric = useAsymmetricCheck(
    isExisting ? focalPersonId : undefined,
    isExisting ? state.originalOtherId : undefined,
    isExisting ? state.originalKind : v.kind,
  );

  // Review patch (LOW-P28): memoize the exclude prop to keep PersonPicker's
  // effect deps stable (caller previously passed a fresh array literal).
  const personPickerExclude = useMemo(
    () => excludePersonIds ?? [focalPersonId],
    [excludePersonIds, focalPersonId],
  );

  function patch(p: Partial<RelationEditValues>) {
    const nextValues: RelationEditValues = { ...v, ...p };
    if (state.kind === 'existing') {
      onChange({ ...state, current: nextValues });
    } else {
      onChange({ ...state, current: nextValues });
    }
  }

  return (
    <Box
      data-testid={`relation-edit-card-${cardLabel}`}
      data-ai-staged={isAiStaged ? 'true' : undefined}
      data-draft={isDraft ? 'true' : undefined}
      sx={{
        position: 'relative',
        borderRadius: 'var(--radius-md, 14px)',
        backgroundColor: isAiStaged ? undefined : 'var(--neutral-99)',
        background: isAiStaged
          ? 'linear-gradient(180deg, var(--tertiary-90) 0%, var(--neutral-99) 30%)'
          : undefined,
        border: isAiStaged
          ? '1px solid var(--tertiary-70)'
          : '1px solid var(--border-1)',
        overflow: 'hidden',
        transition: 'box-shadow 120ms ease',
        '&:hover': { boxShadow: 'var(--elev-1, 0 1px 2px rgba(0,0,0,0.08))' },
      }}
    >
      {/* Header: short-id + AI-staged pill + delete */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          px: 2,
          py: 1.25,
          borderBottom: '1px solid var(--border-1)',
        }}
      >
        <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
          <Typography
            variant="caption"
            sx={{
              fontFamily: 'var(--font-mono, monospace)',
              fontSize: 10,
              color: 'var(--fg-3)',
            }}
          >
            {isDraft
              ? `draft·${state.draftId}`
              : `${state.originalKind}→${state.originalOtherId.slice(0, 16)}…`}
          </Typography>
          {isAiStaged && (
            <Box
              data-testid="relation-edit-card-ai-staged-pill"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.25,
                px: 1,
                py: 0.25,
                borderRadius: 999,
                backgroundColor: 'var(--tertiary-40)',
                color: '#fff',
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: '0.04em',
              }}
            >
              <Icon name="auto_awesome" />
              AI-staged
            </Box>
          )}
          {isDraft && (
            <Typography
              variant="caption"
              sx={{ color: 'var(--tertiary-50)', fontStyle: 'italic' }}
            >
              draft
            </Typography>
          )}
        </Box>
        <Tooltip title="Remove this relation">
          <IconButton
            size="small"
            onClick={onDelete}
            data-testid={`relation-edit-card-${cardLabel}-delete`}
            aria-label="delete relation"
            sx={{ color: 'var(--fg-3)', '&:hover': { color: 'var(--error)' } }}
          >
            <Icon name="delete" />
          </IconButton>
        </Tooltip>
      </Box>

      {/* Body: surety-tinted 3px left edge */}
      <Box
        sx={{
          p: 2.25,
          borderLeft: `3px solid ${SURETY_EDGE_COLOR[v.surety]}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
        }}
      >
        {/* PersonPicker block */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          <Typography
            variant="caption"
            sx={{ fontWeight: 600, color: 'var(--fg-2)', letterSpacing: '0.04em' }}
          >
            Linked person
          </Typography>
          <PersonPicker
            value={v.other_id}
            onChange={(nextId) => patch({ other_id: nextId })}
            exclude={personPickerExclude}
            disabled={isExisting}
          />
        </Box>

        {/* RelationKindPicker block */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          <Typography
            variant="caption"
            sx={{ fontWeight: 600, color: 'var(--fg-2)', letterSpacing: '0.04em' }}
          >
            Kind of relationship
          </Typography>
          <RelationKindPicker
            value={v.kind}
            onChange={(nextKind) => patch({ kind: nextKind })}
            {...(kindLockedTo !== undefined ? { lockedTo: kindLockedTo } : {})}
            disabled={
              // Review patch (MED-P14): also disable for DRAFTS in primary
              // sections (single-kind lock) so a draft can't be re-keyed
              // out of its section silently.
              (isExisting || isDraft) && kindLockedTo !== undefined && kindLockedTo.length === 1
            }
          />
        </Box>

        {/* Story 18.1 — pedigree of a parent/child link (drives the tree explorer's
            birth / adoptive / candidate line styles and parent-set picker). */}
        {(v.kind === 'parent' || v.kind === 'child') && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            <Typography
              variant="caption"
              id={`relation-edit-card-${cardLabel}-pedigree-label`}
              sx={{ fontWeight: 600, color: 'var(--fg-2)', letterSpacing: '0.04em' }}
            >
              Link type
            </Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={v.pedigree}
              onChange={(_e, next: RelationPedigree | null) => {
                if (next) patch({ pedigree: next });
              }}
              aria-labelledby={`relation-edit-card-${cardLabel}-pedigree-label`}
            >
              <ToggleButton value="birth">Birth</ToggleButton>
              <ToggleButton value="adoptive">Adoptive</ToggleButton>
              <ToggleButton value="candidate">Candidate</ToggleButton>
            </ToggleButtonGroup>
            {v.pedigree === 'candidate' && (
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                A hypothesis still being tested. Put the evidence for it in Reasoning; the tree shows it as
                this parent set's note.
              </Typography>
            )}
          </Box>
        )}

        {/* QualifierEditor block */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          <Typography
            variant="caption"
            sx={{ fontWeight: 600, color: 'var(--fg-2)', letterSpacing: '0.04em' }}
          >
            Active period{' '}
            <Box component="span" sx={{ fontWeight: 400, color: 'var(--fg-3)', fontSize: 11 }}>
              when the relationship held — optional
            </Box>
          </Typography>
          <QualifierEditor
            value={v.qualifiers}
            onChange={(q) => patch({ qualifiers: q })}
          />
        </Box>

        {/* Reasoning */}
        <TextField
          multiline
          minRows={2}
          label="Reasoning"
          placeholder="Why this link? (required when surety differs from cited evidence)"
          value={v.reasoning}
          onChange={(e) => patch({ reasoning: e.target.value })}
          size="small"
          fullWidth
          slotProps={{ htmlInput: { 'data-testid': `relation-edit-card-${cardLabel}-reasoning` } }}
        />
      </Box>

      {/* Footer */}
      <Box
        sx={{
          backgroundColor: 'var(--neutral-96)',
          borderTop: '1px solid var(--border-1)',
          p: 2,
          display: 'flex',
          flexDirection: 'column',
          gap: 1.5,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="caption" sx={{ color: 'var(--fg-2)', minWidth: 56 }}>
            Surety:
          </Typography>
          <SuretyControl surety={v.surety} onChange={(s) => patch({ surety: s })} />
          <Box sx={{ flex: 1, minWidth: 12 }} />
          <EvidenceChips evidenceRefs={v.evidence_refs} />
          {asymmetric === 'asymmetric' && (
            <Tooltip title="Reciprocal relation missing from the other person's record">
              <Box
                data-testid={`relation-edit-card-asymmetric-chip-${cardLabel}`}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.25,
                  px: 0.75,
                  py: 0.25,
                  borderRadius: 999,
                  backgroundColor: 'var(--warning-container)',
                  color: 'var(--secondary-30)',
                  fontSize: 'var(--text-label, 11px)',
                }}
              >
                <Icon name="warning" />
                asymmetric
              </Box>
            </Tooltip>
          )}
          {asymmetric === 'unverifiable' && (
            <Tooltip title="Could not verify reciprocal — the other person's record failed to load">
              <Box
                data-testid={`relation-edit-card-unverifiable-chip-${cardLabel}`}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.25,
                  px: 0.75,
                  py: 0.25,
                  borderRadius: 999,
                  backgroundColor: 'var(--neutral-94)',
                  color: 'var(--fg-3)',
                  fontSize: 'var(--text-label, 11px)',
                }}
              >
                <Icon name="help" />
                unverified
              </Box>
            </Tooltip>
          )}
        </Box>
        {/* Review patch (MED-P6 — resolution of the decision-needed item):
            hide AutoMirrorCheckbox on existing cards. The toggle only
            controls the `add` op's `auto_mirror` flag; the v0.5 server
            doesn't accept `patch.auto_mirror`. On existing cards it had
            no save effect and flipped dirty misleadingly. */}
        {isDraft && (
          <AutoMirrorCheckbox
            checked={v.autoMirror}
            onChange={(next) => patch({ autoMirror: next })}
            otherPersonId={v.other_id}
            kind={v.kind}
          />
        )}
        {isExisting && state.provenance !== undefined && (
          <ProvenanceFooter
            created={state.provenance.created}
            updated={state.provenance.updated}
            {...(state.provenance.createdByKind !== undefined
              ? { createdByKind: state.provenance.createdByKind }
              : {})}
            {...(state.provenance.createdByAgent !== undefined
              ? { createdByAgent: state.provenance.createdByAgent }
              : {})}
          />
        )}
      </Box>
    </Box>
  );
}
