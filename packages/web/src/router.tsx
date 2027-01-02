import { lazy } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { branchFromSearch, useBranchStore } from './branch/branch-store';
import { Navigate } from './ui/Link';
import { AuthGate } from './auth/AuthGate';
import { AuthOnly, RequireCap } from './auth/RequireCap';
import { LoginPage, PasswordPage, SetupPage } from './auth/AuthScreens';
import { ServerSetupPage } from './features/server/ServerSetupPage';

// Story 35.14 — every screen inside the shell loads on demand, so the first
// download carries the shell and the tree (the landing page) only. The shell
// wraps its <Outlet> in <Suspense> (ui/RouteFallback); navigations are
// transitions, so the old screen stays until the new one's code has arrived.
// The auth screens above stay eager: they are small and the first paint in
// auth mode.
const TokensPage = lazy(() => import('./features/account/TokensPage').then((m) => ({ default: m.TokensPage })));
const UsersPage = lazy(() => import('./features/account/UsersPage').then((m) => ({ default: m.UsersPage })));
const LaterPage = lazy(() => import('./shell/LaterPage').then((m) => ({ default: m.LaterPage })));
const PeopleList = lazy(() => import('./routes/people-list'));
const PeopleDetail = lazy(() => import('./routes/people-detail'));
const PeopleDetailEdit = lazy(() => import('./routes/people-detail-edit'));
const PeopleDetailEditRelationships = lazy(() => import('./routes/people-detail-edit-relationships'));
const SourcesList = lazy(() => import('./routes/sources-list'));
const SourcesDetail = lazy(() => import('./routes/sources-detail'));
const PlacesDetail = lazy(() => import('./routes/places-detail'));
const ArtifactsList = lazy(() => import('./routes/artifacts-list'));
const ArtifactsDetail = lazy(() => import('./routes/artifacts-detail'));
const ReviewQueue = lazy(() => import('./routes/review-queue'));
const TodosPage = lazy(() => import('./features/todos/TodosPage').then((m) => ({ default: m.TodosPage })));
const QualityPage = lazy(() => import('./features/quality/QualityPage').then((m) => ({ default: m.QualityPage })));
const AlbumsPage = lazy(() => import('./features/albums/AlbumsPage').then((m) => ({ default: m.AlbumsPage })));
const CollectionsPage = lazy(() => import('./features/collections/CollectionsPage').then((m) => ({ default: m.CollectionsPage })));
const HistoryPage = lazy(() => import('./features/history/HistoryPage').then((m) => ({ default: m.HistoryPage })));
const PhotoViewerPage = lazy(() => import('./features/photos/PhotoViewerPage').then((m) => ({ default: m.PhotoViewerPage })));
const ReviewQueueDetail = lazy(() => import('./routes/review-queue-detail'));
const ReviewQueueBranch = lazy(() => import('./routes/review-queue-branch'));
const Inbox = lazy(() => import('./routes/inbox'));
const Disambiguation = lazy(() => import('./routes/disambiguation'));
const Export = lazy(() => import('./routes/export'));
const Search = lazy(() => import('./routes/search'));
const SmartGroupsRoute = lazy(() => import('./routes/smart-groups'));
const SmartGroupsDetailRoute = lazy(() => import('./routes/smart-groups-detail'));
const CategoriesRoute = lazy(() => import('./routes/categories'));
const CategoriesBrowseRoute = lazy(() => import('./routes/categories-browse'));
const NotFound = lazy(() => import('./routes/not-found'));
const Settings = lazy(() => import('./routes/settings'));
const Maintenance = lazy(() => import('./routes/maintenance'));
const ServerSettingsPage = lazy(() => import('./features/server/ServerSettingsPage').then((m) => ({ default: m.ServerSettingsPage })));

/**
 * Single source of truth for the SPA's route tree.
 *
 * `router` (the prod export) and `buildRouteTree()` (the test export) both
 * derive from this constant — earlier impl had two hand-copied arrays that
 * would drift if a future story added a route to only one. Keep this the
 * only place route paths are listed.
 */
const ROUTES: RouteObject[] = [
  // Story 27.7 — auth mode's full-page screens (outside the shell). In local
  // mode they redirect to the tree.
  { path: 'login', element: <LoginPage /> },
  { path: 'setup', element: <SetupPage /> },
  { path: 'setup/server', element: <ServerSetupPage /> }, // Story 28.6 (owner, server mode)
  { path: 'account/password', element: <PasswordPage /> },
  {
    // The app shell (docs/design/rootline-app/APP_SHELL.md): one header with
    // section tabs. The Tree screen is rendered by the shell itself and kept
    // mounted across tabs, so its routes have no element of their own.
    // Story 27.7: <AuthGate> renders the shell unchanged in local mode.
    element: <AuthGate />,
    children: [
      { index: true, element: <Navigate to="/tree" replace /> },
      { path: 'tree', element: null },
      { path: 'tree/:personId', element: null },
      { path: 'tree/views/:viewId', element: null },
      { path: 'timeline', element: <LaterPage section="timeline" /> },
      { path: 'places', element: <LaterPage section="places" /> },
      { path: 'collaborators', element: <LaterPage section="collaborators" /> },
      { path: 'settings', element: <Settings /> }, // Story 27.7: everyone; the MCP panel is owner-only
      { path: 'settings/users', element: <AuthOnly what="Users and activity"><UsersPage /></AuthOnly> }, // Story 27.7 (owner)
      { path: 'settings/tokens', element: <AuthOnly what="Personal tokens"><TokensPage /></AuthOnly> }, // Story 27.7
      { path: 'settings/server', element: <AuthOnly what="Server settings"><RequireCap cap="settings" what="server settings"><ServerSettingsPage /></RequireCap></AuthOnly> }, // Story 28.6 (owner, server mode)
      { path: 'maintenance', element: <RequireCap cap="maintenance" what="storage maintenance"><Maintenance /></RequireCap> },
      { path: 'people', element: <PeopleList /> },
      { path: 'people/:id', element: <PeopleDetail /> },
      // Story 12.1 placeholder — Story 12.5 wires the real edit page.
      { path: 'people/:id/edit', element: <RequireCap cap="write" what="editing"><PeopleDetailEdit /></RequireCap> },
      // Story 12.6 — full edit-relationships page.
      { path: 'people/:id/edit-relationships', element: <RequireCap cap="write" what="editing"><PeopleDetailEditRelationships /></RequireCap> },
      { path: 'sources', element: <SourcesList /> },
      { path: 'sources/:id', element: <SourcesDetail /> },
      { path: 'places/:id', element: <PlacesDetail /> },
      { path: 'artifacts', element: <ArtifactsList /> },
      { path: 'artifacts/:id', element: <ArtifactsDetail /> },
      { path: 'review-queue', element: <ReviewQueue /> },
      { path: 'todos', element: <TodosPage /> }, // Story 22.1
      { path: 'quality', element: <QualityPage /> }, // Epic 23
      // Epic 24 — photo albums.
      { path: 'albums', element: <AlbumsPage /> },
      { path: 'albums/:albumId', element: <AlbumsPage /> },
      { path: 'albums/:albumId/photos/:photoId', element: <PhotoViewerPage /> },
      { path: 'photos/:photoId', element: <PhotoViewerPage /> },
      // Collections of sources.
      { path: 'history', element: <HistoryPage /> }, // Story 29.2: branches and snapshots
      { path: 'collections', element: <CollectionsPage /> },
      { path: 'collections/:collectionId', element: <CollectionsPage /> },
      { path: 'review-queue/branch', element: <ReviewQueueBranch /> }, // Story 29.7
      { path: 'review-queue/:id', element: <ReviewQueueDetail /> },
      { path: 'inbox', element: <RequireCap cap="write" what="the inbox"><Inbox /></RequireCap> },
      { path: 'disambiguation/:slug', element: <Disambiguation /> },
      { path: 'export', element: <RequireCap cap="export" what="GEDCOM export"><Export /></RequireCap> },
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

// Story 29.4 — the URL's ?branch= is the viewed branch: keep the store in step
// on every navigation (before React renders the new location).
router.subscribe((state) => useBranchStore.getState().setViewed(branchFromSearch(state.location.search)));

/**
 * Re-exported builder so tests can spin up an in-memory variant of the same
 * route tree via `createMemoryRouter(buildRouteTree(), { initialEntries: [...] })`.
 */
export function buildRouteTree(): RouteObject[] {
  return ROUTES;
}
