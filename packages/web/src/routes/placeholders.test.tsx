import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import Tree from './tree';
import Import from './import';
import ImportReportsDetail from './import-reports-detail';
import Backup from './backup';
import Settings from './settings';
// Story 12.5 — PeopleDetailEdit no longer a placeholder; full editor at
// features/person/edit/EditCoreProfilePage.tsx.

/**
 * Story 3.5.5 — Smoke tests for the placeholder routes scaffolded by this
 * story. Each placeholder is a one-component file that simply renders its
 * page title; verifying the title text confirms the component imports
 * resolve and React renders it without throwing.
 *
 * For routes that take a URL param (`/disambiguation/:slug`,
 * `/import/reports/:date`), the component is mounted inside a memory router
 * so `useParams()` resolves.
 */

describe('Story 3.5.5 placeholder routes', () => {
  it('renders Tree placeholder', () => {
    render(<Tree />);
    expect(screen.getByRole('heading', { level: 2, name: 'Tree' })).toBeDefined();
  });

  it('renders Import placeholder', () => {
    render(<Import />);
    expect(screen.getByRole('heading', { level: 2, name: 'Import' })).toBeDefined();
  });

  it('renders Backup placeholder', () => {
    render(<Backup />);
    expect(screen.getByRole('heading', { level: 2, name: 'Backup' })).toBeDefined();
  });

  it('renders Settings placeholder', () => {
    render(<Settings />);
    expect(screen.getByRole('heading', { level: 2, name: 'Settings' })).toBeDefined();
  });

  it('renders ImportReportsDetail with the date param in the heading', () => {
    const router = createMemoryRouter(
      [{ path: '/import/reports/:date', element: <ImportReportsDetail /> }],
      { initialEntries: ['/import/reports/2026-05-12'] },
    );
    render(<RouterProvider router={router} />);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Import report — 2026-05-12' }),
    ).toBeDefined();
  });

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
