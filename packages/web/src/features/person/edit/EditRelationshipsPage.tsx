import {
  Alert,
  Box,
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  Skeleton,
} from '@mui/material';
import { AppDialog } from '../../../ui/AppDialog';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useParams } from 'react-router';
import { useNavigate } from '../../../ui/useAppNavigate';
import { ApiError, ERROR_TYPES } from '../../../api';
import { ProblemDetailsDisplay, useNavigationGuard } from '../../../ui';
import type { RelationKind } from '../../../api/entities';
import { usePersonDetail } from '../use-person-detail';
import { EditHeader, type SaveStatus } from './EditHeader';
import { RelEditSection } from './RelEditSection';
import { SaveBar } from './SaveBar';
import type { RelationCardState } from './RelationEditCard';
import {
  summarizeRelationChanges,
  useEditRelationsState,
} from './use-edit-relations-state';

/**
 * Story 12.6 — `EditRelationshipsPage`: full edit-relationships experience.
 *
 * Page structure (top → bottom):
 *   1. Sticky EditHeader (breadcrumb back + "Edit relationships" label + dirty/saved pill)
 *   2. 5 RelEditSections: Parents, Spouses & partners, Children, Siblings, Extended
 *   3. Sticky SaveBar (Preview / Discard / Save)
 *
 * Edit semantics mirror Story 12.5's "preserve shape" convention. See
 * `use-edit-relations-state.ts` for the save/dirty/hydration logic and
 * `RelationEditCard.tsx` for per-card editing.
 */

interface SectionDef {
  icon: string;
  title: string;
  subtitle?: string;
  addCtaNoun: string;
  /** Kind whitelist — which relations land in this section. */
  matchKinds: ReadonlyArray<RelationKind>;
  /** Default kind for a new draft in this section. */
  defaultKind: RelationKind;
  /** Optional kindLockedTo for the per-card RelationKindPicker (omit for Extended). */
  kindLockedTo?: ReadonlyArray<RelationKind>;
}

const SECTIONS: ReadonlyArray<SectionDef> = [
  {
    icon: 'family_restroom',
    title: 'Parents',
    subtitle: "Mother, father, adoptive or step-parents.",
    addCtaNoun: 'parent',
    matchKinds: ['parent'],
    defaultKind: 'parent',
    kindLockedTo: ['parent'],
  },
  {
    icon: 'favorite',
    title: 'Spouses & partners',
    subtitle: 'Marriage, civil partnership, common-law.',
    addCtaNoun: 'spouse',
    matchKinds: ['spouse', 'partner'],
    defaultKind: 'spouse',
    kindLockedTo: ['spouse', 'partner'],
  },
  {
    icon: 'child_care',
    title: 'Children',
    subtitle: 'Biological, adopted, or step-children.',
    addCtaNoun: 'child',
    matchKinds: ['child'],
    defaultKind: 'child',
    kindLockedTo: ['child'],
  },
  {
    icon: 'groups',
    title: 'Siblings',
    addCtaNoun: 'sibling',
    matchKinds: ['sibling'],
    defaultKind: 'sibling',
    kindLockedTo: ['sibling'],
  },
  {
    icon: 'shield_person',
    title: 'Extended',
    subtitle: 'Guardian, ward, godparent, godchild.',
    addCtaNoun: 'relative',
    matchKinds: ['guardian', 'ward', 'godparent', 'godchild'],
    defaultKind: 'guardian',
    kindLockedTo: ['guardian', 'ward', 'godparent', 'godchild'],
  },
];

export default function EditRelationshipsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { entityQuery } = usePersonDetail(id);

  // Review patch (LOW-P24): module-stable detection function (was an
  // inline arrow recreated each render, churning the hook's useEffect
  // dep array). The actual `pageState === null` guard kept it safe but
  // the identity instability is a smell.
  const state = useEditRelationsState({
    personId: id,
    person: entityQuery.data?.data.frontmatter,
    queryClient,
    detectAiStaged: detectAiStagedFromRelation,
  });

  const [previewOpen, setPreviewOpen] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);

  // Review patch (MED-P13): also block navigation while saving. A back-
  // button click mid-save would otherwise unmount the page and lose any
  // partial-failure error pill the user needed to see.
  const navGuard = useNavigationGuard(state.dirty || state.saveStatus === 'saving');

  // Partition cards across sections (by the originalKind for existing,
  // current.kind for drafts).
  const sectionsCards = useMemo(() => {
    if (!state.pageState) return SECTIONS.map(() => [] as Array<{ card: RelationCardState; absIndex: number }>);
    return SECTIONS.map((sec) => {
      const out: Array<{ card: RelationCardState; absIndex: number }> = [];
      state.pageState!.cards.forEach((card, absIndex) => {
        const cardKind =
          card.kind === 'existing' ? card.originalKind : card.current.kind;
        if (sec.matchKinds.includes(cardKind)) {
          out.push({ card, absIndex });
        }
      });
      return out;
    });
  }, [state.pageState]);

  // Review patch (HIGH-P5): wrap the post-save state commit + navigate
  // in flushSync so react-router's blocker predicate sees the cleared
  // dirty flag BEFORE navigate is observed. Without flushSync, the
  // microtask boundary between `state.save()` resolve and `navigate()`
  // lets the blocker re-read dirty=true on the next render and pop the
  // discard dialog after a successful save (Story 12.5 H12 regression).
  const handleSaveAndNavigate = useCallback(async () => {
    const result = await state.save();
    if (result.ok) {
      // state.save() already pinned loadedSnapshot inside the hook; the
      // flushSync ensures React commits that state update synchronously
      // before useBlocker's predicate re-reads `dirty`.
      flushSync(() => {
        /* commit barrier */
      });
      navigate(`/people/${id}`);
    }
  }, [state, navigate, id]);

  if (entityQuery.isError) {
    const err = entityQuery.error;
    const apiErr = err instanceof ApiError ? err : null;
    if (apiErr && apiErr.problem.type === ERROR_TYPES.not_found) {
      return (
        <Box sx={{ p: 4 }}>
          <Alert severity="error">Person not found: {id ?? '(missing)'}</Alert>
        </Box>
      );
    }
    return <ProblemDetailsDisplay error={err} />;
  }

  if (!state.pageState || !entityQuery.data) {
    return (
      <Box>
        <Skeleton variant="rectangular" height={60} sx={{ mb: 2 }} />
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} variant="rectangular" height={180} sx={{ mb: 1.5 }} />
        ))}
      </Box>
    );
  }

  const person = entityQuery.data.data.frontmatter;
  const initials = computeInitials(person.display_name ?? id ?? '?');
  const headerSaveStatus: SaveStatus =
    state.saveStatus !== 'idle' ? state.saveStatus : state.dirty ? 'dirty' : 'idle';

  return (
    <Box data-testid="edit-relationships-page" sx={{ maxWidth: 920, mx: 'auto' }}>
      <EditHeader
        personId={id ?? ''}
        personName={person.display_name ?? null}
        initials={initials}
        saveStatus={headerSaveStatus}
        changeCount={state.changeCount}
        contextLabel="Edit relationships"
      />

      {state.saveStatus === 'error' && state.saveError !== null ? (
        <Box sx={{ p: 2 }}>
          <ProblemDetailsDisplay error={state.saveError} />
        </Box>
      ) : null}

      <Box sx={{ p: 2, pb: 12 }}>
        {SECTIONS.map((sec, sIdx) => {
          const entries = sectionsCards[sIdx]!;
          return (
            <RelEditSection
              key={sec.title}
              icon={sec.icon}
              title={sec.title}
              {...(sec.subtitle !== undefined ? { subtitle: sec.subtitle } : {})}
              cards={entries.map((e) => e.card)}
              focalPersonId={id ?? ''}
              {...(sec.kindLockedTo !== undefined ? { kindLockedTo: sec.kindLockedTo } : {})}
              addCtaNoun={sec.addCtaNoun}
              excludePersonIds={[id ?? '']}
              onAdd={() => state.addDraft(sec.defaultKind)}
              onUpdateCard={(localIdx, next) => {
                const absIndex = entries[localIdx]?.absIndex;
                if (absIndex !== undefined) state.updateCard(absIndex, next);
              }}
              onDeleteCard={(localIdx) => {
                const absIndex = entries[localIdx]?.absIndex;
                if (absIndex !== undefined) state.deleteCard(absIndex);
              }}
            />
          );
        })}
      </Box>

      <SaveBar
        changeCount={state.changeCount}
        saveStatus={headerSaveStatus}
        personName={person.display_name ?? null}
        onPreview={() => setPreviewOpen(true)}
        onDiscard={() => setDiscardConfirmOpen(true)}
        onSave={handleSaveAndNavigate}
        hidden={state.changeCount === 0 && state.saveStatus === 'idle'}
      />

      <AppDialog
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        fullWidth
        maxWidth="md"
        data-testid="preview-dialog"
      >
        <DialogTitle>Preview changes</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Box>
              {state.changeCount} pending change{state.changeCount === 1 ? '' : 's'} will stage:
            </Box>
            <Box
              component="pre"
              sx={{
                fontSize: 12,
                backgroundColor: 'var(--neutral-94)',
                p: 1.5,
                borderRadius: 'var(--radius-sm, 8px)',
                overflow: 'auto',
                maxHeight: 400,
              }}
            >
              {summarizeRelationChanges(state.pageState, state.loadedSnapshot)}
            </Box>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreviewOpen(false)}>Close</Button>
          <Button
            variant="contained"
            onClick={() => {
              if (state.saveStatus === 'saving') return;
              setPreviewOpen(false);
              void handleSaveAndNavigate();
            }}
            disabled={state.changeCount === 0 || state.saveStatus === 'saving'}
          >
            Save changes
          </Button>
        </DialogActions>
      </AppDialog>

      <AppDialog
        open={discardConfirmOpen}
        onClose={() => setDiscardConfirmOpen(false)}
        data-testid="discard-confirm-dialog"
      >
        <DialogTitle>
          Discard {state.changeCount} pending change{state.changeCount === 1 ? '' : 's'}?
        </DialogTitle>
        <DialogContent>
          This reverts every relation on this page to the last-saved state.
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDiscardConfirmOpen(false)}>Keep editing</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              state.discard();
              setDiscardConfirmOpen(false);
            }}
          >
            Discard changes
          </Button>
        </DialogActions>
      </AppDialog>

      {navGuard}
    </Box>
  );
}

/**
 * Module-level so the hook's useEffect dep array stays stable across
 * renders of EditRelationshipsPage. Exported only for testing.
 */
function detectAiStagedFromRelation(r: unknown): boolean {
  return (r as { created_by?: { kind?: string } } | null)?.created_by?.kind === 'agent';
}

function computeInitials(displayName: string): string {
  const trimmed = displayName.trim();
  if (trimmed.length === 0) return '?';
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx >= 0) {
    const last = trimmed.slice(0, commaIdx).trim();
    const firstPart = trimmed.slice(commaIdx + 1).trim().split(/\s+/)[0] ?? '';
    return `${firstPart[0] ?? ''}${last[0] ?? ''}`.toUpperCase();
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return parts[0]!.charAt(0).toUpperCase();
  return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase();
}
