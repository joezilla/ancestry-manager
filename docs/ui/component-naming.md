# Component Naming Reconciliation

The UX design specification (`_bmad-output/planning-artifacts/ux-design-specification.md` §10.2) proposes a set of aspirational component names. Stories 1.1–3.2 shipped before the UX spec was authored, so some shipped components use names that differ from the spec.

**Convention: shipped names win.** Where the UX spec proposes a name that differs from the shipped name, the spec aliases to the shipped name. New components (Epic 4 onwards) follow the UX-spec naming directly.

## Reconciliation table

| Shipped (file path) | UX spec equivalent | Notes |
|---|---|---|
| `<SuretyBadge>` (`packages/web/src/ui/SuretyBadge.tsx`) | `<SuretyBadge>` | Same. Story 2.4. |
| `<ProvenanceBadge>` (`packages/web/src/ui/ProvenanceBadge.tsx`) | `<ProvenanceBadge>` | Same. Story 2.4. |
| `<EntityLink>` (`packages/web/src/ui/EntityLink.tsx`) | `<EntityLink>` | Same. Story 2.4. |
| `<ProblemDetailsDisplay>` (`packages/web/src/ui/ProblemDetailsDisplay.tsx`) | `<ProblemDetailsDisplay>` | Same. Story 2.4. |
| `<ErrorBoundary>` (`packages/web/src/ui/ErrorBoundary.tsx`) | `<ErrorBoundary>` | Same. Story 2.4. |
| `<Icon>` (`packages/web/src/ui/Icon.tsx`) | (utility — UX spec inlines `<span class="material-symbols-rounded">`) | Story 3.5.3 added the wrapper to give icon usage a single grep target. |
| `useListKeyboard` (`packages/web/src/ui/useListKeyboard.ts`) | (foundational hook — not in UX §10.2 component table; consumed by Inbox + Review Queue) | Story 3.5.7. |
| `<EvidenceClaim>` (`packages/web/src/features/person/EvidenceClaim.tsx`) | `<EvidenceCard>` | Same intent, different name. The shipped `<EvidenceClaim>` renders a single Source → Evidence citation pair; the UX spec calls this `<EvidenceCard>`. |
| `<FactsPanel>` (`packages/web/src/features/person/FactsPanel.tsx`) | (composition — UX spec implies a `<FactsPanel>` composed of `<EvidenceCard>` + `<ConflictPair>`) | The shipped composition matches the spec's intent; the spec's table doesn't list this composition explicitly. |
| `<ConflictPair>` (`packages/web/src/features/person/ConflictPair.tsx`) | `<ConflictPair>` | Same. Story 3.5.4 extracted it from `<FactsPanel>` as a dedicated visual primitive. |
| `<ReasoningEditor>` (`packages/web/src/features/person/ReasoningEditor.tsx`) | (sub-component of `<ConflictPair>` for reasoning-note edits) | Shipped before `<ConflictPair>` existed; reused by it. |
| `<PendingReviewChip>` (`packages/web/src/features/person/PendingReviewChip.tsx`) | (transitional surface — Epic 7 Review Queue replaces it as the canonical pending-write surface) | Story 2.6 added it as a per-entity pending-write indicator while the full Review Queue is unbuilt. |
| `<BacklinksPanel>` (`packages/web/src/features/person/BacklinksPanel.tsx`) | `<BacklinksPanel>` | Same. |
| `<PersonView>` (`packages/web/src/features/person/PersonView.tsx`) | (route-form of `<PersonDrawer>`) | UX spec proposes `<PersonDrawer>` for the tree-canvas peek + `<PersonNode>` for tree-canvas nodes. The shipped `<PersonView>` is the canonical detail-route surface; `<PersonDrawer>` and `<PersonNode>` are not yet built (await tree-canvas story). |
| `<PeopleListView>` (`packages/web/src/features/person/PeopleListView.tsx`) | (no direct equivalent in UX §10.2 — list-view of Person entities) | Implicit in UX §8.4 IA. |
| `<SourceView>` (`packages/web/src/features/source/SourceView.tsx`) | (route-form of Source detail — composes `<SourceImageViewer>`, `<RegionList>`, etc. per UX §10.2) | The shipped `<SourceView>` is the route-detail composition. |
| `<SourcesListView>` (`packages/web/src/features/source/SourcesListView.tsx`) | (no direct equivalent — list-view of Source entities) | Implicit in UX §8.4 IA. |
| `<SourceMetadata>` (`packages/web/src/features/source/SourceMetadata.tsx`) | (sub-component of `<SourceView>`) | Story 3.1 sub-component. |
| `<RegionAnnotator>` (`packages/web/src/features/source/RegionAnnotator.tsx`) | `<SourceImageViewer>` | Same intent. The shipped `<RegionAnnotator>` wraps Annotorious + a read-only SVG overlay; the UX spec's `<SourceImageViewer>` is the same primitive. |
| `<RecentEdits>` (`packages/web/src/features/dashboard/RecentEdits.tsx`) | `<RecentEditsCard>` | Same. Story 2.7. |
| `<RootlineShell>` (`packages/web/src/shell/RootlineShell.tsx`) | (composition; UX spec §11.4 as rewritten for Rootline 2.0: one header, no app-wide left rail) | Replaced the old `<AppShell>` (Epic 18 shell, `docs/design/rootline-app/APP_SHELL.md`). |
| `<IdCopy>` (`packages/web/src/ui/IdCopy.tsx`) | `IdCopy` (UX spec §11.8) | Epic 32, planned (Story 32.4). Tag icon that shows and copies a record's ID. |
| `<BranchSwitcher>` (`packages/web/src/shell/BranchSwitcher.tsx`) | branch switcher (UX spec §11.4) | Epic 32, planned (Story 32.2). Replaces `<BranchBadge>` and the "Family research" stub. |
| `<HistoryPage>` (`packages/web/src/features/history/HistoryPage.tsx`) | `SnapshotList` (git-refs spec §7) | Story 29.2. Branches and snapshots at `/history` in the Library layout (side column, year list, reader detail); holds the snapshot list, the snapshot and branch detail views and the change lists. Replaced the Settings `<BranchPanel>`. |
| `<CompareDialog>` (`packages/web/src/features/history/CompareDialog.tsx`) | `SnapshotCompareDialog` | Story 29.2. One record at two points (a snapshot and main now, or main and a branch) with `<EntityDiff>`; full screen on phones. |
| `<NewSnapshotDialog>`, `<NewBranchDialog>` (`packages/web/src/features/history/HistoryDialogs.tsx`) | (snapshot and branch create dialogs) | Story 29.2. Title with the `snap/<name>` preview and a required "why". |
| `useUrlState` (`packages/web/src/ui/useUrlState.ts`) | (UX spec §11.9) | Epic 32, planned (Story 32.3). The only way to read and write URL state. |

## Components from UX §10.2 not yet built

These appear in the UX spec but do not yet exist as shipped components. They will land in their owning epic / story. Add a row to the table above when they ship.

| UX-spec name | Owning epic / story |
|---|---|
| `<TreeCanvas>`, `<PersonNode>`, `<PersonDrawer>` | future tree-canvas story (v0.5+); the route `/tree` is scaffolded as a placeholder in Story 3.5.5 |
| `<DateInput>`, `formatPreciseDate`, `validatePreciseDate` | Story 5.2 (in current sprint) |
| `<PlaceNameHistory>`, `<PlaceHierarchy>` | Story 5.1 |
| `<DisambiguationList>` | Story 5.3 |
| `<CustodyChainTimeline>`, `<AcquisitionRecordCard>` | Stories 4.1–4.3 |
| `<InboxDropZone>`, `<InboxGrid>`, `<BulkTagDialog>` | Stories 6.1–6.4 |
| `<EntityDiff>` (one record's changes, field by field; `ProposedDiff` renders through it) | Story 29.3 |
| `<ReviewQueueList>`, `<ReviewQueueFilters>`, `<BatchHeader>`, `<ProposedDiff>`, `<ApproveDialog>`, `<EditApproveDialog>`, `<RejectDialog>`, `<BulkActionBar>`, `<SpotCheckModal>` | Epic 7 (Stories 7.1–7.6) |
| `<TranscriptionEditor>`, `<RegionList>` | Stories 3.3, 3.4 |
| `<CommandPalette>`, `<GlobalSearchBar>`, `<SmartGroupSidebarItem>`, `<SmartGroupResultsView>`, `<EmbeddedQuery>` | Epic 8 (v1.0) |
| `<TriageQueueCard>`, `<DashboardLayout>`, `<TreeSnippet>`, `<LastPushBadge>` | Epic 9 (v1.0) |
| `<BackupStatusPanel>`, `<RestoreFromBackupDialog>`, `<MergeEntitiesDialog>` | Epic 10 (v1.0) |
| `<ImportWizard>`, `<FidelityReportView>` | Future v0.5 / v1.0 story tied to Story 7.7 GEDCOM 7 export |

## Adding a new component

When a new feature lands and introduces a custom component:

1. Add a row to the **Reconciliation table** above (left column = shipped name + path; right column = UX-spec name or "no spec equivalent").
2. If the new component fulfills a UX-spec entry from the **not yet built** table, move that row up and update the owning story.
3. Keep the shipped name unless the UX spec name is clearer AND the rename has zero call-site churn (rare).

## Sources

- UX design spec: `_bmad-output/planning-artifacts/ux-design-specification.md` §10.2
- Voice + iconography conventions: `docs/ui/voice-and-iconography.md`
- Keyboard conventions: `docs/ui/keyboard-conventions.md`
