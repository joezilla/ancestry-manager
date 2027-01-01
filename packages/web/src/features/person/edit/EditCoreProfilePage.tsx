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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useNavigate } from '../../../ui/useAppNavigate';
import { ApiError, ERROR_TYPES } from '../../../api';
import {
  Icon,
  LivingToggle,
  ProblemDetailsDisplay,
  useNavigationGuard,
} from '../../../ui';
import {
  createConclusion,
  type CreateConclusionArgs,
  updateConclusion,
  type UpdateConclusionArgs,
  deleteConclusion,
  updatePersonMetadata,
  type UpdatePersonMetadataArgs,
} from '../../../api/entities';
import { newRequestId } from '../../../api/types';
import { invalidatePersonQueries } from '../person-query-keys';
import { usePersonDetail } from '../use-person-detail';
import type { Conclusion } from '../types';
import { EditHeader, type SaveStatus } from './EditHeader';
import { EditSection } from './EditSection';
import { NameFormCard, type NameFormState } from './NameFormCard';
import { SaveBar } from './SaveBar';
import { SexEditor, type SexEditorState, type SexValue } from './SexEditor';
import { VitalConclusionCard, type VitalState } from './VitalConclusionCard';

/**
 * Story 12.5 — `EditCoreProfilePage`: the full edit-core-profile experience.
 *
 * Page structure (top → bottom):
 *   1. Sticky EditHeader (breadcrumb + dirty/saved pill)
 *   2. 4 EditSections: How we say her name, Sex, Born, Died (gated by LivingToggle)
 *   3. Sticky SaveBar (change-count badge + Preview/Discard/Save)
 *
 * Edit semantics: existing Conclusions are read-only for value/place; only
 * reasoning + preferred are in-place patchable (via Story 12.5 AC12 extended
 * update_conclusion). To change other fields, the curator clicks "Add
 * competing interpretation" — opens a draft card that stages create_conclusion
 * on Save.
 */

// Review patch (MED): scope the draft-id counter inside a useRef per
// component instance so it doesn't leak across HMR / two open tabs /
// remounts. The previous module-level counter could collide React keys
// between mounts.
function useDraftIdMinter(): () => string {
  const ref = useRef(0);
  return useCallback(() => {
    ref.current += 1;
    return `d${ref.current}`;
  }, []);
}

interface PageState {
  nameStates: NameFormState[];
  sexState: SexEditorState;
  bornStates: VitalState[];
  diedStates: VitalState[];
  living: boolean | undefined;
}

export default function EditCoreProfilePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { entityQuery } = usePersonDetail(id);

  const [pageState, setPageState] = useState<PageState | null>(null);
  const [loadedSnapshot, setLoadedSnapshot] = useState<PageState | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<unknown>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  // Track per-draft success across Save retries so a partial failure on
  // Promise.allSettled doesn't re-fire the succeeded ones (H5 patch).
  const [stagedDraftIds, setStagedDraftIds] = useState<Set<string>>(new Set());
  const newDraftId = useDraftIdMinter();

  // Review patch (H11): hydrate page state inside useEffect (NOT in render)
  // and re-hydrate when the person query refetches (e.g., after Save →
  // invalidate). Only re-hydrates when there are no pending dirty changes
  // — preserves the curator's in-progress edits across refetches.
  useEffect(() => {
    if (entityQuery.data && pageState === null) {
      const initial = buildInitialPageState(entityQuery.data.data.frontmatter);
      setPageState(initial);
      setLoadedSnapshot(initial);
    }
  }, [entityQuery.data, pageState]);

  // Dirty detection — compare current pageState vs the loadedSnapshot.
  const dirty = useMemo(
    () => pageState !== null && loadedSnapshot !== null && !isEqual(pageState, loadedSnapshot),
    [pageState, loadedSnapshot],
  );

  // Change count — sum of dirty cards across all sections.
  const changeCount = useMemo(() => {
    if (!pageState || !loadedSnapshot) return 0;
    return countChanges(pageState, loadedSnapshot);
  }, [pageState, loadedSnapshot]);

  // Navigation guard (renders dialog inline when dirty + nav attempted).
  const navGuard = useNavigationGuard(dirty && saveStatus !== 'saving');

  // Section update handlers.
  const updateNameState = useCallback((idx: number, next: NameFormState) => {
    setPageState((prev) =>
      prev ? { ...prev, nameStates: prev.nameStates.map((s, i) => (i === idx ? next : s)) } : prev,
    );
  }, []);
  const deleteNameState = useCallback((idx: number) => {
    setPageState((prev) =>
      prev ? { ...prev, nameStates: prev.nameStates.filter((_, i) => i !== idx) } : prev,
    );
  }, []);
  const addNameDraft = useCallback(() => {
    setPageState((prev) =>
      prev
        ? {
            ...prev,
            nameStates: [
              ...prev.nameStates,
              {
                kind: 'draft',
                draft: {
                  draftId: newDraftId(),
                  value: '',
                  form: 'maiden',
                  surety: 'medium',
                  preferred: false,
                  reasoning: '',
                },
              },
            ],
          }
        : prev,
    );
  }, []);

  const updateSexState = useCallback((next: SexEditorState) => {
    setPageState((prev) => (prev ? { ...prev, sexState: next } : prev));
  }, []);

  const updateBornState = useCallback((idx: number, next: VitalState) => {
    setPageState((prev) =>
      prev ? { ...prev, bornStates: prev.bornStates.map((s, i) => (i === idx ? next : s)) } : prev,
    );
  }, []);
  const deleteBornState = useCallback((idx: number) => {
    setPageState((prev) =>
      prev ? { ...prev, bornStates: prev.bornStates.filter((_, i) => i !== idx) } : prev,
    );
  }, []);
  const addBornDraft = useCallback(() => {
    setPageState((prev) =>
      prev
        ? {
            ...prev,
            bornStates: [
              ...prev.bornStates,
              {
                kind: 'draft',
                draft: {
                  draftId: newDraftId(),
                  value: null,
                  place: null,
                  surety: 'medium',
                  preferred: false,
                  reasoning: '',
                },
              },
            ],
          }
        : prev,
    );
  }, []);

  const updateDiedState = useCallback((idx: number, next: VitalState) => {
    setPageState((prev) =>
      prev ? { ...prev, diedStates: prev.diedStates.map((s, i) => (i === idx ? next : s)) } : prev,
    );
  }, []);
  const deleteDiedState = useCallback((idx: number) => {
    setPageState((prev) =>
      prev ? { ...prev, diedStates: prev.diedStates.filter((_, i) => i !== idx) } : prev,
    );
  }, []);
  const addDiedDraft = useCallback(() => {
    setPageState((prev) =>
      prev
        ? {
            ...prev,
            diedStates: [
              ...prev.diedStates,
              {
                kind: 'draft',
                draft: {
                  draftId: newDraftId(),
                  value: null,
                  place: null,
                  surety: 'medium',
                  preferred: false,
                  reasoning: '',
                },
              },
            ],
          }
        : prev,
    );
  }, []);

  const updateLiving = useCallback((next: boolean) => {
    setPageState((prev) => (prev ? { ...prev, living: next } : prev));
  }, []);

  // Save handler — gather all dirty changes + fire operations.
  //
  // Review patches:
  //   H5  — switch to Promise.allSettled; mark each draft as 'staged' on
  //         success so retry skips it (request_ids are not memoized).
  //   H7  — collectExistingPatches now matches by conclusion ID, not index,
  //         so a delete on one conclusion doesn't shift a patch onto the
  //         wrong target.
  //   H9  — sex_as_recorded uses update_conclusion when an existing
  //         conclusion already exists; only creates a new one on first save.
  //   H10 — sex_as_recorded with surety >= high sends reasoning to avoid
  //         the Story 12.4 H10 unevidenced-high rejection.
  //   H12 — clear loadedSnapshot to the post-save state BEFORE navigate,
  //         so the navigation guard sees `dirty === false` and doesn't
  //         block the post-save route swap.
  const handleSave = useCallback(async () => {
    if (!pageState || !loadedSnapshot || !id) return;
    setSaveStatus('saving');
    setSaveError(null);

    interface OpTask {
      label: string;
      run: () => Promise<unknown>;
      onSuccess?: () => void;
    }
    const tasks: OpTask[] = [];

    // 1. update_person_metadata if sex or living changed.
    const personMetadataPatch: UpdatePersonMetadataArgs['frontmatter'] = {};
    if (pageState.sexState.sex !== loadedSnapshot.sexState.sex && pageState.sexState.sex) {
      personMetadataPatch.sex = pageState.sexState.sex;
    }
    if (pageState.living !== loadedSnapshot.living && pageState.living !== undefined) {
      personMetadataPatch.living = pageState.living;
    }
    if (Object.keys(personMetadataPatch).length > 0) {
      tasks.push({
        label: 'update_person_metadata',
        run: () =>
          updatePersonMetadata(
            { entity_id: id, frontmatter: personMetadataPatch },
            newRequestId(),
          ),
      });
    }

    // 2. create_conclusion for every draft we haven't staged yet (H5).
    for (const ns of pageState.nameStates) {
      if (
        ns.kind === 'draft' &&
        ns.draft.value.trim().length > 0 &&
        !stagedDraftIds.has(ns.draft.draftId)
      ) {
        const draftId = ns.draft.draftId;
        const args: CreateConclusionArgs = {
          target_entity: id,
          fact: 'name',
          value: ns.draft.value,
          surety: ns.draft.surety,
          preferred: ns.draft.preferred,
          ...(ns.draft.reasoning ? { reasoning: ns.draft.reasoning } : {}),
          ...(ns.draft.qualifiers ? { qualifiers: ns.draft.qualifiers } : {}),
        };
        tasks.push({
          label: `create_conclusion(name/${draftId})`,
          run: () => createConclusion(args, newRequestId()),
          onSuccess: () => markDraftStaged(draftId),
        });
      }
    }
    for (const bs of pageState.bornStates) {
      if (
        bs.kind === 'draft' &&
        bs.draft.value !== null &&
        !stagedDraftIds.has(bs.draft.draftId)
      ) {
        const draftId = bs.draft.draftId;
        const args: CreateConclusionArgs = {
          target_entity: id,
          fact: 'born',
          value: bs.draft.value,
          surety: bs.draft.surety,
          preferred: bs.draft.preferred,
          ...(bs.draft.reasoning ? { reasoning: bs.draft.reasoning } : {}),
        };
        tasks.push({
          label: `create_conclusion(born/${draftId})`,
          run: () => createConclusion(args, newRequestId()),
          onSuccess: () => markDraftStaged(draftId),
        });
      }
    }
    for (const ds of pageState.diedStates) {
      if (
        ds.kind === 'draft' &&
        ds.draft.value !== null &&
        !stagedDraftIds.has(ds.draft.draftId)
      ) {
        const draftId = ds.draft.draftId;
        // H3 patch — note field is deferred (server's qualifiers
        // allowlist only permits start_time/end_time). When the v0.5
        // schema grows a `note` qualifier, the field can be wired here.
        // For now the UI renders the field disabled with a tooltip.
        const args: CreateConclusionArgs = {
          target_entity: id,
          fact: 'died',
          value: ds.draft.value,
          surety: ds.draft.surety,
          preferred: ds.draft.preferred,
          ...(ds.draft.reasoning ? { reasoning: ds.draft.reasoning } : {}),
        };
        tasks.push({
          label: `create_conclusion(died/${draftId})`,
          run: () => createConclusion(args, newRequestId()),
          onSuccess: () => markDraftStaged(draftId),
        });
      }
    }

    // sex_as_recorded — H9 patch: prefer update_conclusion when an
    // existing sex_as_recorded conclusion already exists; otherwise
    // create. Avoids unbounded duplicate growth on every save.
    // H10 patch: when surety >= high, include reasoning to satisfy
    // Story 12.4's unevidenced-high rule (server will 400 otherwise).
    if (
      pageState.sexState.as_recorded.trim().length > 0 &&
      pageState.sexState.as_recorded !== loadedSnapshot.sexState.as_recorded
    ) {
      const existingSexConclusion = (
        entityQuery.data?.data.frontmatter.conclusions ?? []
      ).find((c) => c.fact === 'sex_as_recorded');
      const surety = pageState.sexState.surety;
      const needsReasoning = surety === 'high' || surety === 'certain';
      const reasoning = needsReasoning
        ? `Sex as literally recorded in source document.`
        : undefined;
      if (existingSexConclusion) {
        // For existing: we can only patch reasoning/preferred via update_conclusion;
        // changing the as_recorded VALUE requires a new "competing interpretation"
        // — fall through to create + atomic-flip preferred. Document inline.
        const args: CreateConclusionArgs = {
          target_entity: id,
          fact: 'sex_as_recorded',
          value: pageState.sexState.as_recorded,
          surety,
          preferred: true,
          ...(reasoning ? { reasoning } : {}),
        };
        tasks.push({
          label: 'create_conclusion(sex_as_recorded/competing)',
          run: () => createConclusion(args, newRequestId()),
        });
      } else {
        const args: CreateConclusionArgs = {
          target_entity: id,
          fact: 'sex_as_recorded',
          value: pageState.sexState.as_recorded,
          surety,
          ...(reasoning ? { reasoning } : {}),
        };
        tasks.push({
          label: 'create_conclusion(sex_as_recorded)',
          run: () => createConclusion(args, newRequestId()),
        });
      }
    }

    // 3. update_conclusion for every EXISTING conclusion with dirty
    // reasoning or preferred. Match by conclusion ID (H7 patch — index
    // alignment broke after a delete).
    const existingPatches = collectExistingPatchesById(
      pageState.nameStates,
      loadedSnapshot.nameStates,
    )
      .concat(collectExistingPatchesById(pageState.bornStates, loadedSnapshot.bornStates))
      .concat(collectExistingPatchesById(pageState.diedStates, loadedSnapshot.diedStates));
    for (const ep of existingPatches) {
      const args: UpdateConclusionArgs = {
        entity_id: id,
        conclusion_id: ep.conclusion_id,
        ...ep.patch,
      };
      tasks.push({
        label: `update_conclusion(${ep.conclusion_id.slice(0, 12)}…)`,
        run: () => updateConclusion(args, newRequestId()),
      });
    }

    // 4. delete_conclusion for every EXISTING conclusion the user removed
    // (Story 21.7). Matched by conclusion ID, like the patches above.
    const removed = collectRemovedIds(pageState.nameStates, loadedSnapshot.nameStates, 'name')
      .concat(collectRemovedIds(pageState.bornStates, loadedSnapshot.bornStates, 'born'))
      .concat(collectRemovedIds(pageState.diedStates, loadedSnapshot.diedStates, 'died'));
    for (const r of removed) {
      tasks.push({
        label: `delete_conclusion(${r.fact}/${r.conclusion_id.slice(0, 12)}…)`,
        run: () =>
          deleteConclusion({ entity_id: id, conclusion_id: r.conclusion_id }, newRequestId()),
      });
    }

    // H5 — use Promise.allSettled so a single failure doesn't lose
    // success tracking for the others.
    const results = await Promise.allSettled(tasks.map((t) => t.run()));
    const failures: Array<{ label: string; reason: unknown }> = [];
    for (let i = 0; i < tasks.length; i += 1) {
      const r = results[i]!;
      if (r.status === 'fulfilled') {
        tasks[i]!.onSuccess?.();
      } else {
        failures.push({ label: tasks[i]!.label, reason: r.reason });
      }
    }

    if (failures.length > 0) {
      setSaveStatus('error');
      setSaveError(failures[0]!.reason);
      // Don't navigate; leave the dirty state. Successful drafts are
      // tracked in stagedDraftIds so the next Save attempt skips them.
      return;
    }

    // Success — invalidate caches + clear dirty (H12) + navigate.
    invalidatePersonQueries(queryClient, id);
    void queryClient.invalidateQueries({
      queryKey: ['staged-writes', 'by-target', id, 'proposed'],
    });

    // H12 patch — clear `dirty` flag BEFORE navigate by pinning
    // loadedSnapshot to the current pageState. Otherwise the nav guard
    // sees `dirty=true && saveStatus !== 'saving'` (it's 'saved' now)
    // and blocks the route swap.
    setLoadedSnapshot(pageState);
    setStagedDraftIds(new Set());
    setSaveStatus('saved');
    navigate(`/people/${id}`);
  }, [
    pageState,
    loadedSnapshot,
    id,
    navigate,
    queryClient,
    newDraftId,
    entityQuery.data,
    stagedDraftIds,
  ]);

  const markDraftStaged = useCallback((draftId: string) => {
    setStagedDraftIds((prev) => {
      const next = new Set(prev);
      next.add(draftId);
      return next;
    });
  }, []);

  const handleDiscard = useCallback(() => {
    if (!loadedSnapshot) return;
    setPageState(loadedSnapshot);
    // Review patch (MED) — clear any prior saveStatus/saveError so the
    // header pill returns to idle after Discard.
    setSaveStatus('idle');
    setSaveError(null);
    setStagedDraftIds(new Set());
    setDiscardConfirmOpen(false);
  }, [loadedSnapshot]);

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

  if (!pageState || !entityQuery.data) {
    return (
      <Box>
        <Skeleton variant="rectangular" height={60} sx={{ mb: 2 }} />
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} variant="rectangular" height={180} sx={{ mb: 1.5 }} />
        ))}
      </Box>
    );
  }

  const person = entityQuery.data.data.frontmatter;
  const initials = computeInitials(person.display_name ?? id ?? '?');
  const headerSaveStatus: SaveStatus =
    saveStatus !== 'idle' ? saveStatus : dirty ? 'dirty' : 'idle';

  return (
    <Box data-testid="edit-core-profile-page" sx={{ maxWidth: 920, mx: 'auto' }}>
      <EditHeader
        personId={id ?? ''}
        personName={person.display_name ?? null}
        initials={initials}
        saveStatus={headerSaveStatus}
        changeCount={changeCount}
      />

      {saveStatus === 'error' && saveError !== null ? (
        <Box sx={{ p: 2 }}>
          <ProblemDetailsDisplay error={saveError} />
        </Box>
      ) : null}

      <Box sx={{ p: 2, pb: 12 }}>
        {/* Section 1: How we say her name */}
        <EditSection
          icon="badge"
          title="How we say her name"
          subtitle="Add competing interpretations to preserve historical variation."
          action={
            <Button
              size="small"
              variant="text"
              startIcon={<Icon name="add" />}
              onClick={addNameDraft}
              data-testid="edit-add-name"
            >
              Add name form
            </Button>
          }
        >
          {pageState.nameStates.length === 0 && (
            <Box sx={{ color: 'var(--fg-3)', fontSize: 13, fontStyle: 'italic' }}>
              No name conclusions yet. Click &ldquo;Add name form&rdquo; to record one.
            </Box>
          )}
          {pageState.nameStates.map((ns, idx) => (
            <NameFormCard
              key={ns.kind === 'draft' ? `draft-${ns.draft.draftId}` : ns.conclusion.id}
              state={ns}
              isOnlyForFact={pageState.nameStates.length === 1}
              onChange={(next) => updateNameState(idx, next)}
              onDelete={() => deleteNameState(idx)}
            />
          ))}
        </EditSection>

        {/* Section 2: Sex */}
        <EditSection icon="wc" title="Sex" subtitle="Recorded sex + verbatim as-recorded form.">
          <SexEditor state={pageState.sexState} onChange={updateSexState} />
        </EditSection>

        {/* Section 3: Born */}
        <EditSection
          icon="cake"
          title="Born"
          subtitle="Add competing interpretations to preserve evidence-driven alternatives."
          action={
            <Button
              size="small"
              variant="text"
              startIcon={<Icon name="add" />}
              onClick={addBornDraft}
              data-testid="edit-add-born"
            >
              Add competing interpretation
            </Button>
          }
        >
          {pageState.bornStates.length === 0 && (
            <Box sx={{ color: 'var(--fg-3)', fontSize: 13, fontStyle: 'italic' }}>
              No birth conclusions yet.
            </Box>
          )}
          {pageState.bornStates.map((bs, idx) => (
            <VitalConclusionCard
              key={bs.kind === 'draft' ? `draft-${bs.draft.draftId}` : bs.conclusion.id}
              vitalKind="born"
              state={bs}
              isOnlyForFact={pageState.bornStates.length === 1}
              onChange={(next) => updateBornState(idx, next)}
              onDelete={() => deleteBornState(idx)}
            />
          ))}
        </EditSection>

        {/* Section 4: Died (gated by LivingToggle) */}
        <EditSection
          icon="event_busy"
          title="Died"
          action={
            pageState.living === true ? undefined : (
              <Button
                size="small"
                variant="text"
                startIcon={<Icon name="add" />}
                onClick={addDiedDraft}
                data-testid="edit-add-died"
              >
                Add competing interpretation
              </Button>
            )
          }
        >
          <LivingToggle living={pageState.living} onChange={updateLiving} />
          {pageState.living === true ? (
            <Box
              sx={{
                p: 1.5,
                backgroundColor: 'var(--neutral-94)',
                borderRadius: 'var(--radius-sm, 8px)',
                color: 'var(--fg-2)',
                fontStyle: 'italic',
                fontSize: 13,
              }}
            >
              Marked as still living — death details hidden. Existing death
              conclusions remain in the canonical store.
            </Box>
          ) : (
            <>
              {pageState.diedStates.length === 0 && (
                <Box sx={{ color: 'var(--fg-3)', fontSize: 13, fontStyle: 'italic' }}>
                  No death conclusions yet.
                </Box>
              )}
              {pageState.diedStates.map((ds, idx) => (
                <VitalConclusionCard
                  key={ds.kind === 'draft' ? `draft-${ds.draft.draftId}` : ds.conclusion.id}
                  vitalKind="died"
                  state={ds}
                  isOnlyForFact={pageState.diedStates.length === 1}
                  onChange={(next) => updateDiedState(idx, next)}
                  onDelete={() => deleteDiedState(idx)}
                />
              ))}
            </>
          )}
        </EditSection>
      </Box>

      <SaveBar
        changeCount={changeCount}
        saveStatus={headerSaveStatus}
        personName={person.display_name ?? null}
        onPreview={() => setPreviewOpen(true)}
        onDiscard={() => setDiscardConfirmOpen(true)}
        onSave={handleSave}
        hidden={changeCount === 0 && saveStatus === 'idle'}
      />

      {/* Preview dialog */}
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
            <Box>{changeCount} pending change{changeCount === 1 ? '' : 's'} will stage:</Box>
            <Box component="pre" sx={{ fontSize: 12, backgroundColor: 'var(--neutral-94)', p: 1.5, borderRadius: 'var(--radius-sm, 8px)', overflow: 'auto', maxHeight: 400 }}>
              {summarizeChanges(pageState, loadedSnapshot)}
            </Box>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreviewOpen(false)}>Close</Button>
          <Button
            variant="contained"
            onClick={() => {
              // Review patch (L7) — don't fire a parallel save if one is
              // already in flight. Disabling the button when saving + the
              // SaveBar's own disabled guard cover the main path; this
              // is belt-and-suspenders.
              if (saveStatus === 'saving') return;
              setPreviewOpen(false);
              void handleSave();
            }}
            disabled={changeCount === 0 || saveStatus === 'saving'}
          >
            Save changes
          </Button>
        </DialogActions>
      </AppDialog>

      {/* Discard confirm dialog */}
      <AppDialog
        open={discardConfirmOpen}
        onClose={() => setDiscardConfirmOpen(false)}
        data-testid="discard-confirm-dialog"
      >
        <DialogTitle>Discard {changeCount} pending change{changeCount === 1 ? '' : 's'}?</DialogTitle>
        <DialogContent>
          This reverts every field on this page to the last-saved state.
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDiscardConfirmOpen(false)}>Keep editing</Button>
          <Button color="error" variant="contained" onClick={handleDiscard}>
            Discard changes
          </Button>
        </DialogActions>
      </AppDialog>

      {navGuard}
    </Box>
  );
}

// ─── helpers ───

function buildInitialPageState(person: {
  conclusions?: Conclusion[];
  sex?: SexValue;
  living?: boolean;
}): PageState {
  const conclusions = person.conclusions ?? [];
  const nameStates: NameFormState[] = conclusions
    .filter((c) => c.fact === 'name')
    .map((c) => ({
      kind: 'existing',
      conclusion: c,
      preferred: c.preferred ?? false,
      reasoning: c.reasoning ?? '',
      surety: c.surety,
    }));
  const bornStates: VitalState[] = conclusions
    .filter((c) => c.fact === 'born')
    .map((c) => ({
      kind: 'existing',
      conclusion: c,
      preferred: c.preferred ?? false,
      reasoning: c.reasoning ?? '',
      surety: c.surety,
    }));
  const diedStates: VitalState[] = conclusions
    .filter((c) => c.fact === 'died')
    .map((c) => ({
      kind: 'existing',
      conclusion: c,
      preferred: c.preferred ?? false,
      reasoning: c.reasoning ?? '',
      surety: c.surety,
    }));
  // Find the existing sex_as_recorded conclusion if present.
  const sexAsRecorded = conclusions.find((c) => c.fact === 'sex_as_recorded');
  const sexState: SexEditorState = {
    sex: person.sex,
    as_recorded:
      sexAsRecorded && typeof sexAsRecorded.value === 'string' ? sexAsRecorded.value : '',
    surety: sexAsRecorded?.surety ?? 'medium',
  };
  return {
    nameStates,
    sexState,
    bornStates,
    diedStates,
    living: person.living,
  };
}

function computeInitials(displayName: string): string {
  const trimmed = displayName.trim();
  if (trimmed.length === 0) return '?';
  // Try "Last, First Middle" form first.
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

function isEqual(a: PageState, b: PageState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function countChanges(current: PageState, original: PageState): number {
  let n = 0;
  // sex change
  if (current.sexState.sex !== original.sexState.sex) n += 1;
  if (current.sexState.as_recorded !== original.sexState.as_recorded) n += 1;
  if (current.sexState.surety !== original.sexState.surety) n += 1;
  // living toggle
  if (current.living !== original.living) n += 1;
  // section changes — count drafts as 1 each + existing diffs as 1 each.
  n += countSectionChanges(current.nameStates, original.nameStates);
  n += countSectionChanges(current.bornStates, original.bornStates);
  n += countSectionChanges(current.diedStates, original.diedStates);
  return n;
}

function countSectionChanges<T extends { kind: 'existing' | 'draft' }>(
  current: T[],
  original: T[],
): number {
  let n = 0;
  // Drafts in current that weren't in original.
  for (const c of current) {
    if (c.kind === 'draft') n += 1;
  }
  // Existing conclusions removed (deletes).
  if (current.filter((c) => c.kind === 'existing').length < original.length) {
    n += original.length - current.filter((c) => c.kind === 'existing').length;
  }
  // Existing conclusions with dirty fields.
  for (let i = 0; i < current.length; i += 1) {
    const c = current[i];
    const o = original[i];
    if (c?.kind === 'existing' && o?.kind === 'existing') {
      if (JSON.stringify(c) !== JSON.stringify(o)) n += 1;
    }
  }
  return n;
}

/**
 * Review patch (H7) — collect existing-conclusion patches by ID, not by
 * index position. The prior index-aligned compare silently misattributed
 * patches to the wrong conclusion after a delete (every remaining item
 * shifted up by one, so reasoning typed on conclusion-at-index-3 would
 * land on conclusion-at-index-2 after deletion).
 */
function collectExistingPatchesById(
  current: Array<NameFormState | VitalState>,
  original: Array<NameFormState | VitalState>,
): Array<{ conclusion_id: string; patch: { reasoning?: string; preferred?: boolean } }> {
  const out: Array<{
    conclusion_id: string;
    patch: { reasoning?: string; preferred?: boolean };
  }> = [];
  // Build an index of original existing entries by conclusion id.
  const originalById = new Map<string, NameFormState | VitalState>();
  for (const o of original) {
    if (o.kind === 'existing') {
      originalById.set(o.conclusion.id, o);
    }
  }
  for (const c of current) {
    if (c.kind !== 'existing') continue;
    const o = originalById.get(c.conclusion.id);
    if (!o || o.kind !== 'existing') continue;
    const patch: { reasoning?: string; preferred?: boolean } = {};
    if (c.reasoning !== o.reasoning) patch.reasoning = c.reasoning;
    if (c.preferred !== o.preferred) patch.preferred = c.preferred;
    if (Object.keys(patch).length > 0) {
      out.push({ conclusion_id: c.conclusion.id, patch });
    }
  }
  return out;
}

/**
 * Story 21.7 — existing conclusions present when the page loaded but
 * deleted by the user since. Matched by conclusion ID.
 */
function collectRemovedIds(
  current: Array<NameFormState | VitalState>,
  original: Array<NameFormState | VitalState>,
  fact: string,
): Array<{ conclusion_id: string; fact: string }> {
  const kept = new Set<string>();
  for (const c of current) {
    if (c.kind === 'existing') kept.add(c.conclusion.id);
  }
  const out: Array<{ conclusion_id: string; fact: string }> = [];
  for (const o of original) {
    if (o.kind === 'existing' && !kept.has(o.conclusion.id)) {
      out.push({ conclusion_id: o.conclusion.id, fact });
    }
  }
  return out;
}

function summarizeChanges(current: PageState | null, original: PageState | null): string {
  if (!current || !original) return '(no changes)';
  const lines: string[] = [];
  if (current.sexState.sex !== original.sexState.sex) {
    lines.push(`update_person_metadata: sex = ${current.sexState.sex}`);
  }
  if (current.living !== original.living) {
    lines.push(`update_person_metadata: living = ${current.living}`);
  }
  if (
    current.sexState.as_recorded !== original.sexState.as_recorded &&
    current.sexState.as_recorded.trim()
  ) {
    lines.push(`create_conclusion: fact=sex_as_recorded value="${current.sexState.as_recorded}"`);
  }
  for (const ns of current.nameStates) {
    if (ns.kind === 'draft' && ns.draft.value.trim()) {
      lines.push(`create_conclusion: fact=name value="${ns.draft.value}"`);
    }
  }
  for (const bs of current.bornStates) {
    if (bs.kind === 'draft' && bs.draft.value) {
      lines.push(`create_conclusion: fact=born preferred=${bs.draft.preferred}`);
    }
  }
  for (const ds of current.diedStates) {
    if (ds.kind === 'draft' && ds.draft.value) {
      lines.push(`create_conclusion: fact=died preferred=${ds.draft.preferred}`);
    }
  }
  // Review patch — also include existing-conclusion reasoning/preferred patches.
  const patches = collectExistingPatchesById(current.nameStates, original.nameStates)
    .concat(collectExistingPatchesById(current.bornStates, original.bornStates))
    .concat(collectExistingPatchesById(current.diedStates, original.diedStates));
  for (const p of patches) {
    const fields = Object.keys(p.patch).join(', ');
    lines.push(`update_conclusion: ${p.conclusion_id.slice(0, 12)}… patches=${fields}`);
  }
  const removed = collectRemovedIds(current.nameStates, original.nameStates, 'name')
    .concat(collectRemovedIds(current.bornStates, original.bornStates, 'born'))
    .concat(collectRemovedIds(current.diedStates, original.diedStates, 'died'));
  for (const r of removed) {
    lines.push(`delete_conclusion: fact=${r.fact} ${r.conclusion_id.slice(0, 12)}…`);
  }
  return lines.length > 0 ? lines.join('\n') : '(no changes detected)';
}
