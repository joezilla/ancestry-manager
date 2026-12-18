import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import {
  updatePersonRelations,
  type RelationKind,
  type Surety,
  type UpdatePersonRelationsAddArgs,
  type UpdatePersonRelationsUpdateArgs,
  type UpdatePersonRelationsDeleteArgs,
} from '../../../api/entities';
import { newRequestId } from '../../../api/types';
import type { PersonFrontmatter } from '../types';
import { invalidatePersonQueries } from '../person-query-keys';
import type {
  ExistingRelationProvenance,
  RelationCardState,
  RelationEditValues,
} from './RelationEditCard';
import type { SaveStatus } from './EditHeader';

/**
 * Story 12.6 — page-state hook for the Edit Relationships page.
 *
 * Mirrors Story 12.5's `useDraftIdMinter` + page-state pattern. Responsibilities:
 *
 *   1. **Hydrate** the initial page state from the canonical Person's
 *      `relations[]` (run inside useEffect, NOT in render — Story 12.5 H11).
 *   2. **Detect dirty** via `JSON.stringify` equality against the
 *      `loadedSnapshot` (matches Story 12.5's `isEqual`).
 *   3. **Mint draftIds** via a per-instance useRef counter (prevents HMR
 *      collisions; Story 12.5 review patch).
 *   4. **Save** all dirty cards via `Promise.allSettled` (Story 12.5 H5),
 *      tracking per-draft success in a `stagedDraftIds: Set<string>` so a
 *      retry after partial failure doesn't re-fire succeeded drafts.
 *   5. **Composite-locator** for `update`/`delete` (Story 12.5 H7 + Story
 *      12.4 Pitfall 2 — never `relation_index`).
 *   6. **Clear dirty BEFORE navigate** by pinning `loadedSnapshot` to the
 *      post-save `pageState` (Story 12.5 H12).
 *   7. **Cache invalidation** of both `['person', id]` and the
 *      `['staged-writes', 'by-target', id, 'proposed']` key so the FamilyTab +
 *      StagedWritesBanner on the read view immediately refresh.
 */

export interface PageState {
  cards: RelationCardState[];
}

export interface UseEditRelationsStateResult {
  pageState: PageState | null;
  loadedSnapshot: PageState | null;
  saveStatus: SaveStatus;
  saveError: unknown;
  dirty: boolean;
  changeCount: number;
  addDraft: (kind: RelationKind) => void;
  updateCard: (cardIndex: number, next: RelationCardState) => void;
  deleteCard: (cardIndex: number) => void;
  discard: () => void;
  save: () => Promise<{ ok: boolean }>;
  /** Pin loadedSnapshot = pageState; call BEFORE navigate to disarm the nav guard. */
  acceptCurrentAsSaved: () => void;
}

const DEFAULT_DRAFT_SURETY: Surety = 'medium';
/** Story 18.1 — the relation kinds a pedigree (birth/adoptive/candidate) applies to. */
const PEDIGREE_KINDS: ReadonlySet<string> = new Set(['parent', 'child']);

function useDraftIdMinter(): () => string {
  const ref = useRef(0);
  return useCallback(() => {
    ref.current += 1;
    return `d${ref.current}`;
  }, []);
}

export interface UseEditRelationsStateOptions {
  /** The focal person id (loaded from URL). */
  personId: string | undefined;
  /** The Person's frontmatter, undefined until the query resolves. */
  person: PersonFrontmatter | undefined;
  queryClient: QueryClient;
  /** Detection of agent-staged relations (defaults to a structural check). */
  detectAiStaged?: (relation: unknown) => boolean;
}

export function useEditRelationsState(
  opts: UseEditRelationsStateOptions,
): UseEditRelationsStateResult {
  const { personId, person, queryClient } = opts;

  const [pageState, setPageState] = useState<PageState | null>(null);
  const [loadedSnapshot, setLoadedSnapshot] = useState<PageState | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<unknown>(null);
  // Review patch (HIGH-P3 / MED-P8): Track per-op success across Save
  // retries via a ref instead of a state Set. The ref is read inline by
  // save() so a retry that fires before React commits the next render
  // still sees previously-staged ops and skips them. Op keys are
  // composite-format strings: `add:<draftId>`, `update:<kind>|<otherId>`,
  // `delete:<kind>|<otherId>` — covers all 3 op types, not just drafts.
  const stagedOpsRef = useRef<Set<string>>(new Set());
  const newDraftId = useDraftIdMinter();

  // H11 — Hydrate in useEffect, NEVER in render.
  useEffect(() => {
    if (person !== undefined && pageState === null) {
      const initial = buildInitialPageState(person, opts.detectAiStaged);
      setPageState(initial);
      setLoadedSnapshot(initial);
    }
  }, [person, pageState, opts.detectAiStaged]);

  const dirty = useMemo(
    () =>
      pageState !== null &&
      loadedSnapshot !== null &&
      !isEqual(pageState, loadedSnapshot),
    [pageState, loadedSnapshot],
  );

  const changeCount = useMemo(() => {
    if (!pageState || !loadedSnapshot) return 0;
    return countChanges(pageState, loadedSnapshot);
  }, [pageState, loadedSnapshot]);

  const addDraft = useCallback(
    (kind: RelationKind) => {
      setPageState((prev) => {
        if (prev === null) return prev;
        const draft: RelationCardState = {
          kind: 'draft',
          draftId: newDraftId(),
          current: {
            kind,
            other_id: null,
            surety: DEFAULT_DRAFT_SURETY,
            qualifiers: {},
            reasoning: '',
            pedigree: 'birth',
            evidence_refs: [],
            autoMirror: true,
          },
        };
        return { cards: [...prev.cards, draft] };
      });
    },
    [newDraftId],
  );

  const updateCard = useCallback((cardIndex: number, next: RelationCardState) => {
    setPageState((prev) => {
      if (prev === null) return prev;
      return {
        cards: prev.cards.map((c, i) => (i === cardIndex ? next : c)),
      };
    });
  }, []);

  const deleteCard = useCallback((cardIndex: number) => {
    setPageState((prev) => {
      if (prev === null) return prev;
      return { cards: prev.cards.filter((_, i) => i !== cardIndex) };
    });
  }, []);

  const discard = useCallback(() => {
    if (loadedSnapshot === null) return;
    setPageState(loadedSnapshot);
    setSaveStatus('idle');
    setSaveError(null);
    stagedOpsRef.current = new Set();
  }, [loadedSnapshot]);

  const acceptCurrentAsSaved = useCallback(() => {
    setLoadedSnapshot(pageState);
  }, [pageState]);

  const save = useCallback(async (): Promise<{ ok: boolean }> => {
    if (!pageState || !loadedSnapshot || !personId) return { ok: false };
    setSaveStatus('saving');
    setSaveError(null);

    interface OpTask {
      label: string;
      opKey: string;
      run: () => Promise<unknown>;
      onSuccess?: () => void;
    }
    // Review patch (HIGH-P2): two-phase save. Phase 1 fires deletes,
    // phase 2 fires adds+updates. Sequencing prevents a server-side
    // composite-locator collision when a curator deletes-then-re-adds
    // the same (kind, other_id) pair within one Save.
    const deleteTasks: OpTask[] = [];
    const writeTasks: OpTask[] = [];

    // 1. DRAFT → add. Skip drafts we already staged on a prior retry.
    const addedDraftIds: Array<{ draftId: string; kind: RelationKind; otherId: string }> = [];
    for (const card of pageState.cards) {
      if (card.kind !== 'draft') continue;
      const v = card.current;
      if (v.other_id === null) continue; // skip drafts with no person selected
      const opKey = `add:${card.draftId}`;
      if (stagedOpsRef.current.has(opKey)) continue;
      const otherId = v.other_id;
      const addArgs: UpdatePersonRelationsAddArgs = {
        entity_id: personId,
        action: 'add',
        kind: v.kind,
        other_id: otherId,
        surety: v.surety,
        auto_mirror: v.autoMirror,
        ...(Object.keys(v.qualifiers).length > 0 ? { qualifiers: v.qualifiers } : {}),
        ...(v.reasoning.trim().length > 0 ? { reasoning: v.reasoning } : {}),
        // Story 18.1 — only parent/child links carry a pedigree; birth is the default.
        ...(PEDIGREE_KINDS.has(v.kind) && v.pedigree !== 'birth' ? { pedigree: v.pedigree } : {}),
      };
      const draftId = card.draftId;
      const cardKind = v.kind;
      writeTasks.push({
        label: `add(${cardKind}/${otherId.slice(0, 12)}…)`,
        opKey,
        run: () => updatePersonRelations(addArgs, newRequestId()),
        onSuccess: () => {
          stagedOpsRef.current.add(opKey);
          addedDraftIds.push({ draftId, kind: cardKind, otherId });
        },
      });
    }

    // 2. EXISTING with diff → update via composite-locator (kind+other_id).
    //    H7 patch — match by composite key on the ORIGINAL relation (NEVER
    //    by array index, which shifts after a sibling delete).
    //    HIGH-P1 — include `kind` and `other_id` in the diff so Extended-
    //    section kind changes actually persist.
    const originalByKey = mapOriginalsByKey(loadedSnapshot);
    for (const card of pageState.cards) {
      if (card.kind !== 'existing') continue;
      const key = `${card.originalKind}|${card.originalOtherId}`;
      const original = originalByKey.get(key);
      if (!original) continue; // shouldn't happen
      const patch = diffRelationValues(original.current, card.current);
      if (patch === null) continue; // no change
      const opKey = `update:${card.originalKind}|${card.originalOtherId}`;
      if (stagedOpsRef.current.has(opKey)) continue;
      const updateArgs: UpdatePersonRelationsUpdateArgs = {
        entity_id: personId,
        action: 'update',
        kind: card.originalKind,
        other_id: card.originalOtherId,
        patch,
        auto_mirror: card.current.autoMirror,
      };
      writeTasks.push({
        label: `update(${card.originalKind}/${card.originalOtherId.slice(0, 12)}…)`,
        opKey,
        run: () => updatePersonRelations(updateArgs, newRequestId()),
        onSuccess: () => {
          stagedOpsRef.current.add(opKey);
        },
      });
    }

    // 3. ORIGINAL existing relations removed → delete via composite-locator.
    const currentExistingKeys = new Set<string>();
    for (const c of pageState.cards) {
      if (c.kind === 'existing') {
        currentExistingKeys.add(`${c.originalKind}|${c.originalOtherId}`);
      }
    }
    for (const [key, original] of originalByKey.entries()) {
      if (currentExistingKeys.has(key)) continue;
      const opKey = `delete:${original.originalKind}|${original.originalOtherId}`;
      if (stagedOpsRef.current.has(opKey)) continue;
      const deleteArgs: UpdatePersonRelationsDeleteArgs = {
        entity_id: personId,
        action: 'delete',
        kind: original.originalKind,
        other_id: original.originalOtherId,
        auto_mirror: true,
      };
      deleteTasks.push({
        label: `delete(${original.originalKind}/${original.originalOtherId.slice(0, 12)}…)`,
        opKey,
        run: () => updatePersonRelations(deleteArgs, newRequestId()),
        onSuccess: () => {
          stagedOpsRef.current.add(opKey);
        },
      });
    }

    if (deleteTasks.length === 0 && writeTasks.length === 0) {
      // Nothing to do — pretend success. Clear saveError so a stale prior
      // failure doesn't linger past a no-op save (Review LOW-P29).
      setSaveError(null);
      setSaveStatus('saved');
      return { ok: true };
    }

    const failures: Array<{ label: string; reason: unknown }> = [];
    async function runPhase(phaseTasks: OpTask[]) {
      if (phaseTasks.length === 0) return;
      const results = await Promise.allSettled(phaseTasks.map((t) => t.run()));
      for (let i = 0; i < phaseTasks.length; i += 1) {
        const r = results[i]!;
        if (r.status === 'fulfilled') {
          phaseTasks[i]!.onSuccess?.();
        } else {
          failures.push({ label: phaseTasks[i]!.label, reason: r.reason });
        }
      }
    }

    // Phase 1: deletes first so a re-add against the same composite
    // key in phase 2 doesn't collide with the still-present original.
    await runPhase(deleteTasks);
    // Phase 2: adds + updates. Even if phase 1 had failures, phase 2
    // still runs — the per-op opKey tracking prevents duplicates on a
    // subsequent retry.
    await runPhase(writeTasks);

    if (failures.length > 0) {
      setSaveStatus('error');
      setSaveError(failures[0]!.reason);
      return { ok: false };
    }

    invalidatePersonQueries(queryClient, personId);
    void queryClient.invalidateQueries({
      queryKey: ['staged-writes', 'by-target', personId, 'proposed'],
    });
    // Review patch (HIGH-P4): convert succeeded drafts → existing cards
    // so a second save (after further edits) doesn't re-fire them as
    // fresh adds. The composite (kind, other_id) becomes the new
    // originalKind/originalOtherId; relationIndex is appended past the
    // current loadedSnapshot range to avoid colliding with reloads.
    const addedSet = new Set(addedDraftIds.map((d) => d.draftId));
    const baseIndex = pageState.cards.filter((c) => c.kind === 'existing').length;
    let nextIndex = baseIndex;
    const transformedCards: RelationCardState[] = pageState.cards.map((c) => {
      if (c.kind !== 'draft' || !addedSet.has(c.draftId)) return c;
      const meta = addedDraftIds.find((d) => d.draftId === c.draftId)!;
      const idx = nextIndex;
      nextIndex += 1;
      const existing: RelationCardState = {
        kind: 'existing',
        relationIndex: idx,
        originalKind: meta.kind,
        originalOtherId: meta.otherId,
        current: { ...c.current },
        isAiStaged: false,
      };
      return existing;
    });
    const transformedState: PageState = { cards: transformedCards };
    setPageState(transformedState);
    // H12 — pin snapshot BEFORE the caller navigates.
    setLoadedSnapshot(transformedState);
    stagedOpsRef.current = new Set();
    setSaveStatus('saved');
    return { ok: true };
  }, [pageState, loadedSnapshot, personId, queryClient]);

  return {
    pageState,
    loadedSnapshot,
    saveStatus,
    saveError,
    dirty,
    changeCount,
    addDraft,
    updateCard,
    deleteCard,
    discard,
    save,
    acceptCurrentAsSaved,
  };
}

// ─── helpers ───────────────────────────────────────────────────────────

function buildInitialPageState(
  person: PersonFrontmatter,
  detectAiStaged?: (relation: unknown) => boolean,
): PageState {
  const relations = person.relations ?? [];
  const cards: RelationCardState[] = relations.map((rel, idx) => {
    const values: RelationEditValues = {
      kind: rel.kind as RelationKind,
      other_id: rel.other_id,
      surety: rel.surety as Surety,
      qualifiers: { ...(rel.qualifiers ?? {}) },
      reasoning: rel.reasoning ?? '',
      pedigree: rel.pedigree ?? 'birth',
      evidence_refs: rel.evidence_refs ? [...rel.evidence_refs] : [],
      autoMirror: true,
    };
    // Review patch (MED-P10): thread per-relation provenance from the
    // server's stored `created_by` + `created_at` (Story 12.6 review
    // P7 enabled persistence). Fallback to Person-level timestamps
    // only when the relation lacks its own (legacy data pre-P7).
    const relCreatedBy = rel.created_by;
    const relCreatedAt = rel.created_at;
    const provenance: ExistingRelationProvenance = {
      created: relCreatedAt ?? person.created,
      updated: relCreatedAt ?? person.updated,
      ...(relCreatedBy?.kind !== undefined ? { createdByKind: relCreatedBy.kind } : {}),
      ...(relCreatedBy?.model !== undefined ? { createdByAgent: relCreatedBy.model } : {}),
    };
    return {
      kind: 'existing',
      relationIndex: idx,
      originalKind: rel.kind as RelationKind,
      originalOtherId: rel.other_id,
      current: values,
      isAiStaged: detectAiStaged ? detectAiStaged(rel) : false,
      provenance,
    };
  });
  return { cards };
}

function isEqual(a: PageState, b: PageState): boolean {
  return JSON.stringify(stripForCompare(a)) === JSON.stringify(stripForCompare(b));
}

function stripForCompare(s: PageState): unknown {
  // Drop autoMirror from the comparison — it doesn't represent a persisted
  // change to the existing relation, just the next save's flag.
  return s.cards.map((c) => {
    const { autoMirror: _autoMirror, ...rest } = c.current;
    return c.kind === 'existing'
      ? {
          kind: 'existing',
          originalKind: c.originalKind,
          originalOtherId: c.originalOtherId,
          current: rest,
        }
      : { kind: 'draft', draftId: c.draftId, current: rest };
  });
}

function countChanges(current: PageState, original: PageState): number {
  let n = 0;
  // Drafts.
  for (const c of current.cards) {
    if (c.kind === 'draft' && c.current.other_id !== null) n += 1;
  }
  // Deletes.
  const originalKeys = new Set<string>();
  for (const c of original.cards) {
    if (c.kind === 'existing') originalKeys.add(`${c.originalKind}|${c.originalOtherId}`);
  }
  const currentExistingKeys = new Set<string>();
  for (const c of current.cards) {
    if (c.kind === 'existing') currentExistingKeys.add(`${c.originalKind}|${c.originalOtherId}`);
  }
  for (const key of originalKeys) {
    if (!currentExistingKeys.has(key)) n += 1;
  }
  // Existing updates.
  const originalByKey = mapOriginalsByKey(original);
  for (const c of current.cards) {
    if (c.kind !== 'existing') continue;
    const orig = originalByKey.get(`${c.originalKind}|${c.originalOtherId}`);
    if (!orig) continue;
    if (diffRelationValues(orig.current, c.current) !== null) n += 1;
  }
  return n;
}

function mapOriginalsByKey(snapshot: PageState): Map<
  string,
  Extract<RelationCardState, { kind: 'existing' }>
> {
  const m = new Map<string, Extract<RelationCardState, { kind: 'existing' }>>();
  for (const c of snapshot.cards) {
    if (c.kind === 'existing') {
      m.set(`${c.originalKind}|${c.originalOtherId}`, c);
    }
  }
  return m;
}

/** Exported for tests. */
export function diffRelationValues(
  original: RelationEditValues,
  current: RelationEditValues,
): UpdatePersonRelationsUpdateArgs['patch'] | null {
  const patch: UpdatePersonRelationsUpdateArgs['patch'] = {};
  // Review patch (HIGH-P1): include `kind` so Extended-section kind edits
  // actually persist. The server's update branch handles patch.kind via
  // delete-old/add-new on the mirror (Story 12.4 H2+H3 review patches).
  if (original.kind !== current.kind) patch.kind = current.kind;
  if (original.surety !== current.surety) patch.surety = current.surety;
  if (original.reasoning !== current.reasoning) patch.reasoning = current.reasoning;
  // Story 18.1 — pedigree applies to parent/child links only.
  if (original.pedigree !== current.pedigree && PEDIGREE_KINDS.has(current.kind)) patch.pedigree = current.pedigree;
  if (JSON.stringify(original.qualifiers) !== JSON.stringify(current.qualifiers)) {
    patch.qualifiers = current.qualifiers;
  }
  // evidence_refs is read-only in v0.5; don't include in patch.
  // other_id changes are forbidden by the "preserve shape" convention
  // (PersonPicker is disabled for existing cards) — don't include.
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * For Preview dialog: human-readable summary of pending operations.
 */
export function summarizeRelationChanges(
  current: PageState | null,
  original: PageState | null,
): string {
  if (!current || !original) return '(no changes)';
  const lines: string[] = [];
  for (const c of current.cards) {
    if (c.kind === 'draft' && c.current.other_id !== null) {
      lines.push(
        `add: kind=${c.current.kind} other=${c.current.other_id.slice(0, 16)}… auto_mirror=${c.current.autoMirror}`,
      );
    }
  }
  const originalByKey = mapOriginalsByKey(original);
  for (const c of current.cards) {
    if (c.kind !== 'existing') continue;
    const orig = originalByKey.get(`${c.originalKind}|${c.originalOtherId}`);
    if (!orig) continue;
    const patch = diffRelationValues(orig.current, c.current);
    if (patch === null) continue;
    const fields = Object.keys(patch).join(', ');
    // Review patch (LOW-P17): include auto_mirror on update lines too.
    lines.push(
      `update: kind=${c.originalKind} other=${c.originalOtherId.slice(0, 16)}… fields=${fields} auto_mirror=${c.current.autoMirror}`,
    );
  }
  const currentKeys = new Set<string>();
  for (const c of current.cards) {
    if (c.kind === 'existing') currentKeys.add(`${c.originalKind}|${c.originalOtherId}`);
  }
  for (const [key, orig] of originalByKey.entries()) {
    if (currentKeys.has(key)) continue;
    // Review patch (LOW-P17): auto_mirror is always true on delete (the
    // server attempts the mirror-side delete best-effort).
    lines.push(
      `delete: kind=${orig.originalKind} other=${orig.originalOtherId.slice(0, 16)}… auto_mirror=true`,
    );
  }
  return lines.length > 0 ? lines.join('\n') : '(no changes detected)';
}
