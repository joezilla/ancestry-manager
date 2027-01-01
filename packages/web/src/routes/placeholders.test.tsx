import { describe, expect, it } from 'vitest';
// Story 12.5 — PeopleDetailEdit no longer a placeholder; full editor at
// features/person/edit/EditCoreProfilePage.tsx.

/**
 * Story 3.5.5 — smoke tests for the routes that were once placeholders.
 * Story 35.10 — the Import, Backup and import-report placeholders were never
 * routed and are gone; what is left guards the re-exports below.
 */

describe('Story 3.5.5 placeholder routes', () => {
  // Epic 18 — /tree is no longer a placeholder: see features/tree/TreeExplorer.test.tsx.

  // /settings is no longer a placeholder: see features/settings/McpSettingsPanel.test.tsx.

  // Story 5.3 — `/disambiguation/:slug` is no longer a placeholder; full
  // <DisambiguationView> renders the route. Coverage lives in
  // `features/disambiguation/DisambiguationView.test.tsx`.

  // Story 12.5 — PeopleDetailEdit is no longer a placeholder; full
  // `<EditCoreProfilePage>` renders the route. Full integration coverage
  // lives in `features/person/edit/EditCoreProfilePage.test.tsx`. The
  // smoke assertion here guards against re-introducing the placeholder
  // (which is what happened during Story 12.5 implementation and was
  // caught only at code-review time).
  it('Story 12.5 — PeopleDetailEdit route re-exports EditCoreProfilePage (not the Story 12.1 placeholder)', async () => {
    const mod = await import('./people-detail-edit');
    expect(typeof mod.default).toBe('function');
    // The placeholder's function name was 'PersonEditPlaceholder'. If
    // the route ever reverts to it, this assertion fails loud.
    expect(mod.default.name).not.toBe('PersonEditPlaceholder');
    expect(mod.default.name).toBe('EditCoreProfilePage');
  });

  // Story 12.6 — PeopleDetailEditRelationships re-exports the full
  // edit-relationships page. The same regression risk as 12.5's H1
  // applies here: if a future story reverts the route to a placeholder
  // (or the file is accidentally removed from router.tsx), this
  // assertion fails loud at test time rather than at user-click time.
  it('Story 12.6 — PeopleDetailEditRelationships route re-exports EditRelationshipsPage', async () => {
    const mod = await import('./people-detail-edit-relationships');
    expect(typeof mod.default).toBe('function');
    expect(mod.default.name).toBe('EditRelationshipsPage');
  });
});
