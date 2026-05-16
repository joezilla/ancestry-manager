import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import Tree from './tree';
import Import from './import';
import ImportReportsDetail from './import-reports-detail';
import Backup from './backup';
import Settings from './settings';
import PeopleDetailEdit from './people-detail-edit';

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

  it('renders PeopleDetailEdit placeholder with the id param in the heading (Story 12.1)', () => {
    const router = createMemoryRouter(
      [{ path: '/people/:id/edit', element: <PeopleDetailEdit /> }],
      { initialEntries: ['/people/P-FAKEID/edit'] },
    );
    render(<RouterProvider router={router} />);
    expect(
      screen.getByRole('heading', { level: 2, name: /Edit profile — P-FAKEID/ }),
    ).toBeDefined();
    expect(screen.getByText(/Story 12\.5/)).toBeDefined();
  });
});
