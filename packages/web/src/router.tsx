import { createBrowserRouter, type RouteObject } from 'react-router';
import { AppShell } from './AppShell';
import Dashboard from './routes/dashboard';
import PeopleList from './routes/people-list';
import PeopleDetail from './routes/people-detail';
import PeopleDetailEdit from './routes/people-detail-edit';
import PeopleDetailEditRelationships from './routes/people-detail-edit-relationships';
import SourcesList from './routes/sources-list';
import SourcesDetail from './routes/sources-detail';
import PlacesDetail from './routes/places-detail';
import ArtifactsList from './routes/artifacts-list';
import ArtifactsDetail from './routes/artifacts-detail';
import ReviewQueue from './routes/review-queue';
import ReviewQueueDetail from './routes/review-queue-detail';
import Inbox from './routes/inbox';
import Disambiguation from './routes/disambiguation';
import Export from './routes/export';
import Search from './routes/search';
import SmartGroupsRoute from './routes/smart-groups';
import SmartGroupsDetailRoute from './routes/smart-groups-detail';
import CategoriesRoute from './routes/categories';
import CategoriesBrowseRoute from './routes/categories-browse';
import NotFound from './routes/not-found';
import Tree from './routes/tree';

/**
 * Single source of truth for the SPA's route tree.
 *
 * `router` (the prod export) and `buildRouteTree()` (the test export) both
 * derive from this constant — earlier impl had two hand-copied arrays that
 * would drift if a future story added a route to only one. Keep this the
 * only place route paths are listed.
 */
const ROUTES: RouteObject[] = [
  // Epic 18 — the tree explorer is a full-window page with its own top bar and
  // side panel, so it sits outside AppShell (see routes/tree.tsx).
  { path: 'tree', element: <Tree /> },
  {
    element: <AppShell />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'people', element: <PeopleList /> },
      { path: 'people/:id', element: <PeopleDetail /> },
      // Story 12.1 placeholder — Story 12.5 wires the real edit page.
      { path: 'people/:id/edit', element: <PeopleDetailEdit /> },
      // Story 12.6 — full edit-relationships page.
      { path: 'people/:id/edit-relationships', element: <PeopleDetailEditRelationships /> },
      { path: 'sources', element: <SourcesList /> },
      { path: 'sources/:id', element: <SourcesDetail /> },
      { path: 'places/:id', element: <PlacesDetail /> },
      { path: 'artifacts', element: <ArtifactsList /> },
      { path: 'artifacts/:id', element: <ArtifactsDetail /> },
      { path: 'review-queue', element: <ReviewQueue /> },
      { path: 'review-queue/:id', element: <ReviewQueueDetail /> },
      { path: 'inbox', element: <Inbox /> },
      { path: 'disambiguation/:slug', element: <Disambiguation /> },
      { path: 'export', element: <Export /> },
      { path: 'search', element: <Search /> },
      { path: 'smart-groups', element: <SmartGroupsRoute /> },
      { path: 'smart-groups/:id', element: <SmartGroupsDetailRoute /> },
      { path: 'categories', element: <CategoriesRoute /> },
      { path: 'categories/:tag', element: <CategoriesBrowseRoute /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];

/**
 * Router configuration for the v0.5 SPA. Uses React Router v7's data-API
 * (`createBrowserRouter`), NOT the declarative `<BrowserRouter><Routes>` form.
 *
 * AppShell wraps every child route via its `<Outlet />` so AppBar + Drawer
 * chrome renders once and persists across navigations.
 */
export const router = createBrowserRouter(ROUTES);

/**
 * Re-exported builder so tests can spin up an in-memory variant of the same
 * route tree via `createMemoryRouter(buildRouteTree(), { initialEntries: [...] })`.
 */
export function buildRouteTree(): RouteObject[] {
  return ROUTES;
}
