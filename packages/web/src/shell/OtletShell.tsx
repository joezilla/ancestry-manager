/**
 * Otlet · App shell (docs/design/otlet-app/APP_SHELL.md, PLAN.md §1).
 *
 * One 60 px header for the whole app: logo, the branch switcher, the section
 * tabs, global search, and inbox / review queue / user. No app-wide sidebar:
 * the left column belongs to each screen. Below `md` the tabs and the actions
 * that no longer fit move into a menu drawer (Otlet 2.0;
 * docs/ui/ui-rules.md §1). Every destination appears in exactly one place.
 *
 * Routing: real routes, not the spec's hash routes (the user's brief wins).
 * Tree is a persistent screen: mounted the first time /tree is visited and
 * then only hidden, so switching tabs keeps its view, scroll and open dialogs.
 * Every other route renders in the body through <Outlet>.
 */
import { LiveChangeNotice } from '../live/LiveChangeNotice';
import { UploadQueueChip } from './UploadQueueChip';
import '@otlet-design/shell-css';
import '../ui-kit/kit.css';
import './shell-app.css';
import logoUrl from '@otlet-design/assets/logo-mark.svg';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { Link, NavLink } from '../ui/Link';
import { useNavigate } from '../ui/useAppNavigate';
import {
  Button,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  ListSubheader,
  Menu,
  MenuItem,
  Snackbar,
} from '@mui/material';
import { AppDialog } from '../ui/AppDialog';
import { AboutDialog } from '../features/about/AboutDialog';
import { useColorMode } from '../theme/color-mode';
import { usePreferences } from '../preferences/preferences-store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { logout, logoutAll } from '../api/auth';
import { ApiError } from '../api/types';
import { initials, useSession } from '../auth/session-store';
import { useSyncCue } from './useSyncCue';
import { canOnBranch, type Capability } from '../auth/use-can';
import { listStagedWrites } from '../api/entities';
import { ErrorBoundary } from '../ui';
import { useToastStore } from '../features/smart-groups';
import { TreeExplorer } from '../features/tree/TreeExplorer';
import { IconButton } from '../ui-kit/primitives';
import { SECTIONS, SUBNAV, sectionForPath, type SectionId } from './sections';
import { ShellSearch } from './ShellSearch';
import { SyncBanner } from '../features/server/SyncBanner';
import { BranchBanner } from '../features/settings/BranchBanner';
import { BranchSwitcher, useSwitcherShown } from './BranchSwitcher';
import { branchesKey, getBranches } from '../api/branches';
import { useViewedBranch } from '../branch/branch-store';
import { NavDrawer } from './NavDrawer';
import { MAIN_BRANCH } from '../api/branches';
import { MenuSwitchItem } from '../ui/MenuSwitchItem';
import { RouteFallback } from '../ui/RouteFallback';

/**
 * The user menu holds only what has no other home (docs/ui/ui-rules.md §1.3):
 * the account, data tools and app settings. Everything else lives in exactly
 * one other place: People in Tree's sub-navigation; Sources, Collections and
 * Artifacts in Sources'; To-dos in Quality's; Inbox and the review queue in
 * the header; saved searches, categories and full search in the search box.
 */
export const MENU_GROUPS: Array<{
  label: string;
  pages: Array<{ label: string; to: string; icon: string; cap?: Capability; whenNoSwitcher?: boolean }>;
}> = [
  {
    label: 'Data',
    pages: [
      { label: 'Export GEDCOM', to: '/export', icon: 'download', cap: 'export' },
      {
        label: 'Storage maintenance',
        to: '/maintenance',
        icon: 'cleaning_services',
        cap: 'maintenance',
      },
    ],
  },
  {
    label: 'App',
    pages: [
      // Listed only while the switcher (whose last item opens it) is hidden.
      { label: 'Branches and snapshots', to: '/history', icon: 'history', whenNoSwitcher: true },
      { label: 'Settings', to: '/settings', icon: 'settings' },
    ],
  },
];

/**
 * Items waiting in the review queue (the bell's badge). Live updates refresh
 * it as proposals arrive; the 5-minute poll is only a fallback.
 */
function useReviewCount(): number | null {
  const q = useQuery({
    queryKey: ['review-queue', 'proposed-count'],
    queryFn: async () => (await listStagedWrites({ status: ['proposed'], limit: 1 })).data.total,
    refetchInterval: 5 * 60_000,
    staleTime: 30_000,
  });
  // Branches waiting for review are in the same queue, so in the same count. The
  // shared branches query polls here as the proposals do (review requests come with no live event).
  const branchesQ = useQuery({ queryKey: branchesKey, queryFn: ({ signal }) => getBranches({ signal }), retry: false, staleTime: 30_000, refetchInterval: 5 * 60_000 });
  const branches = branchesQ.isError || !Array.isArray(branchesQ.data?.data?.branches) ? null : branchesQ.data.data;
  const waiting = branches ? branches.branches.filter((b) => b.review?.requested === true).length : 0;
  if (typeof q.data !== 'number') return waiting > 0 ? waiting : null;
  return q.data + waiting;
}

const isTreePath = (p: string) => /^\/tree(\/|$)/.test(p);
/** Screens that lay out and scroll their own columns, edge to edge (the Albums panel). */
const isFlushPath = (p: string) => /^\/(albums|collections)(\/[^/]+)?\/?$/.test(p) || /^\/history\/?$/.test(p);

/** Auth mode only: the owner's extra page. */
const OWNER_PAGES = [
  { label: 'Users and activity', to: '/settings/users', icon: 'manage_accounts' },
];

export function OtletShell() {
  const location = useLocation();
  const navigate = useNavigate();
  // Auth mode: the account group and role-filtered pages. In local
  // mode `account` is null and everything below renders exactly as before.
  const mode = useSession((s) => s.mode);
  const sessionUser = useSession((s) => s.user);
  const account = mode === 'auth' ? sessionUser : null;
  const viewed = useViewedBranch();
  const can = (cap?: Capability) => !cap || canOnBranch(account?.role, mode, cap, viewed);
  const switcherShown = useSwitcherShown();
  // Local mode: a cue when GitHub has changes this copy hasn't got.
  const behind = useSyncCue(mode !== 'auth' && can('settings'));
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const colorMode = useColorMode((s) => s.mode);
  const toggleColorMode = useColorMode((s) => s.toggle);
  const showMarkers = usePreferences((s) => s.showBranchMarkers);
  const setShowMarkers = usePreferences((s) => s.setShowBranchMarkers);
  const qc = useQueryClient();
  const doLogout = async (all: boolean) => {
    // If the server didn't end the session(s), say so and stay
    // signed in, rather than pretending (the cookie would still work).
    try {
      await (all ? logoutAll() : logout());
    } catch (err) {
      // Already logged out on the server (401): that is the goal reached.
      const gone = err instanceof ApiError && err.problem.status === 401;
      if (!gone) {
        const detail =
          err instanceof ApiError && err.problem.status === 0
            ? 'the server can’t be reached'
            : 'the server refused';
        useToastStore
          .getState()
          .push(`Couldn’t log out${all ? ' everywhere' : ''}: ${detail}. Try again.`);
        return;
      }
    }
    qc.clear();
    useSession.getState().signedOut(true); // the gate then sends the browser to /login
  };
  const section = sectionForPath(location.pathname);
  const onTree = isTreePath(location.pathname);
  const [treeVisited, setTreeVisited] = useState(onTree);
  const [menuEl, setMenuEl] = useState<HTMLElement | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const offMain = viewed !== MAIN_BRANCH;
  const tabsRef = useRef<HTMLElement>(null);
  // Where each section was left, so its tab returns there (screens keep their place).
  const lastPath = useRef<Partial<Record<SectionId, string>>>({});
  const toastMessage = useToastStore((s) => s.message);
  const dismissToast = useToastStore((s) => s.dismiss);
  const reviewCount = useReviewCount();
  const subnav = section ? SUBNAV[section] : undefined;

  useEffect(() => {
    if (onTree) setTreeVisited(true);
    // Remember where each section was left. The Tree tab always returns to the
    // explorer (its persistent screen), not to a People page visited since.
    const s = sectionForPath(location.pathname);
    if (s && (s !== 'tree' || onTree)) lastPath.current[s] = location.pathname + location.search;
  }, [location.pathname, location.search, onTree]);

  const goTo = (id: SectionId) => {
    const s = SECTIONS.find((x) => x.id === id)!;
    navigate(lastPath.current[id] ?? s.path);
  };
  const onTabsKey = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = Math.max(
      0,
      SECTIONS.findIndex((s) => s.id === section),
    );
    const next = SECTIONS[(i + d + SECTIONS.length) % SECTIONS.length]!;
    goTo(next.id);
    setTimeout(
      () => tabsRef.current?.querySelector<HTMLElement>(`[data-s="${next.id}"]`)?.focus(),
      0,
    );
  };

  return (
    <div className="sh-app">
      <header className="sh-top">
        <span className={'sh-menu-btn' + (offMain ? ' is-off-main' : '')}>
          <IconButton
            icon="menu"
            title={offMain ? `Menu (viewing branch ${viewed})` : 'Menu'}
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          />
        </span>
        <Link
          className="sh-brand"
          to="/tree"
          aria-label="Otlet"
          onClick={(e) => {
            e.preventDefault();
            goTo('tree');
          }}
        >
          <img src={logoUrl} alt="" width="26" height="26" />
          <span className="sh-brand-l">Otlet</span>
        </Link>
        <span className="sh-wide">
          <BranchSwitcher />
        </span>
        <nav
          className="sh-tabs"
          role="tablist"
          aria-label="Sections"
          ref={tabsRef}
          onKeyDown={onTabsKey}
        >
          {SECTIONS.map((s, i) => {
            const on = s.id === section;
            // With no section selected (inbox, review queue…), the first tab takes focus.
            const focusable = on || (section === null && i === 0);
            return (
              <a
                key={s.id}
                href={s.path}
                data-s={s.id}
                role="tab"
                aria-selected={on}
                tabIndex={focusable ? 0 : -1}
                className={'sh-tab' + (on ? ' is-on' : '')}
                onClick={(e) => {
                  e.preventDefault();
                  goTo(s.id);
                }}
              >
                <span className="material-symbols-rounded" aria-hidden="true">
                  {s.icon}
                </span>
                {s.label}
              </a>
            );
          })}
        </nav>
        <ShellSearch />
        <div className="sh-actions">
          {can('write') ? <UploadQueueChip /> : null}
          {can('write') ? (
            <span className="sh-wide">
              <IconButton icon="inbox" title="Inbox" onClick={() => navigate('/inbox')} />
            </span>
          ) : null}
          <span className="sh-bell">
            <IconButton
              icon="notifications"
              title={reviewCount ? `Review queue (${reviewCount} waiting)` : 'Review queue'}
              onClick={() => navigate('/review-queue')}
            />
            {reviewCount ? (
              <span className="sh-badge" aria-hidden="true">
                {reviewCount > 99 ? '99+' : reviewCount}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            className={'sh-user' + (behind > 0 ? ' is-behind' : '')}
            aria-label={
              (account
                ? `Account: ${account.display_name}, ${account.role}`
                : 'Account and more pages') + (behind > 0 ? `; ${behind} new on GitHub` : '')
            }
            aria-haspopup="menu"
            aria-expanded={menuEl !== null}
            onClick={(e) => setMenuEl(e.currentTarget)}
          >
            <span className="av av-sm av-amber" aria-hidden="true">
              {account ? (
                initials(account.display_name)
              ) : (
                <span className="material-symbols-rounded">person</span>
              )}
            </span>
          </button>
          <Menu
            anchorEl={menuEl}
            open={menuEl !== null}
            onClose={() => setMenuEl(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          >
            {account
              ? [
                  <ListSubheader key="h-account" className="sh-menu-h">
                    {account.display_name} · {account.role}
                  </ListSubheader>,
                  ...[
                    {
                      label: 'Personal tokens',
                      icon: 'key',
                      run: () => navigate('/settings/tokens'),
                    },
                    {
                      label: 'Change password',
                      icon: 'password',
                      run: () => navigate('/account/password'),
                    },
                    { label: 'Log out', icon: 'logout', run: () => void doLogout(false) },
                    {
                      label: 'Log out everywhere',
                      icon: 'devices_off',
                      run: () => setConfirmLogoutAll(true),
                    },
                  ].map((a) => (
                    <MenuItem
                      key={a.label}
                      onClick={() => {
                        setMenuEl(null);
                        a.run();
                      }}
                    >
                      <span className="material-symbols-rounded sh-menu-i" aria-hidden="true">
                        {a.icon}
                      </span>
                      {a.label}
                    </MenuItem>
                  )),
                  <Divider key="d-account" />,
                ]
              : null}
            {MENU_GROUPS.map((g) => ({
              ...g,
              pages: [
                ...g.pages.filter((p) => can(p.cap) && !(p.whenNoSwitcher && switcherShown)),
                ...(account && g.label === 'App' && can('users') ? OWNER_PAGES : []),
              ],
            }))
              .filter((g) => g.pages.length > 0)
              .flatMap((g, gi) => [
                ...(gi > 0 ? [<Divider key={`d-${g.label}`} />] : []),
                <ListSubheader key={`h-${g.label}`} className="sh-menu-h">
                  {g.label}
                </ListSubheader>,
                ...g.pages.map((p) => (
                  <MenuItem
                    key={p.to}
                    selected={
                      location.pathname === p.to || location.pathname.startsWith(p.to + '/')
                    }
                    onClick={() => {
                      setMenuEl(null);
                      navigate(p.to);
                    }}
                  >
                    <span className="material-symbols-rounded sh-menu-i" aria-hidden="true">
                      {p.icon}
                    </span>
                    {p.label}
                  </MenuItem>
                )),
              ])}
            {behind > 0 ? (
              <MenuItem
                onClick={() => {
                  setMenuEl(null);
                  navigate('/settings#github-sync');
                }}
                data-testid="menu-github-behind"
              >
                <span className="material-symbols-rounded sh-menu-i" aria-hidden="true" style={{ color: 'var(--secondary-40)' }}>
                  sync
                </span>
                Get latest from GitHub
                <span className="sh-menu-count">{behind} new</span>
              </MenuItem>
            ) : null}
            <Divider />
            <MenuSwitchItem icon="dark_mode" label="Dark mode" checked={colorMode === 'dark'} onToggle={toggleColorMode} testId="menu-dark-mode" />
            {/* Hides the branch markers (chips, tree outlines, photo badges); the banner count stays. */}
            <MenuSwitchItem icon="difference" label="Show branch markers" checked={showMarkers} onToggle={() => setShowMarkers(!showMarkers)} testId="menu-branch-markers" />
            <MenuItem
              onClick={() => {
                setMenuEl(null);
                setAboutOpen(true);
              }}
            >
              <span className="material-symbols-rounded sh-menu-i" aria-hidden="true">
                info
              </span>
              About Otlet
            </MenuItem>
          </Menu>
          <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
          <AppDialog
            open={confirmLogoutAll}
            onClose={() => setConfirmLogoutAll(false)}
            aria-labelledby="logout-all-title"
          >
            <DialogTitle id="logout-all-title">Log out everywhere?</DialogTitle>
            <DialogContent>
              <DialogContentText>
                This ends all your sessions, on every device. Your personal tokens keep working.
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmLogoutAll(false)}>Cancel</Button>
              <Button
                variant="contained"
                onClick={() => {
                  setConfirmLogoutAll(false);
                  void doLogout(true);
                }}
              >
                Log out everywhere
              </Button>
            </DialogActions>
          </AppDialog>
        </div>
      </header>
      <NavDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        goTo={goTo}
        extra={can('write') ? [{ label: 'Inbox', icon: 'inbox', to: '/inbox' }] : []}
      />
      <div className="sh-body">
        {/* Tree stays mounted once visited, so switching tabs keeps your place. */}
        {treeVisited && (
          <section className="sh-screen sh-tree-screen" hidden={!onTree} aria-label="Tree">
            {/* The read-only / branch notice on the tree too, as a thin strip above the chart. */}
            <BranchBanner compact />
            <ErrorBoundary>
              <TreeExplorer embedded />
            </ErrorBoundary>
          </section>
        )}
        {/* The page section (and its <Suspense>) stays
            mounted, hidden on the tree, so leaving the tree for a screen whose
            code is not loaded yet is a transition on an already shown boundary:
            the tree stays until the screen is ready (no skeleton flash). A new
            boundary would show its fallback at once. */}
        <section
          className={onTree ? 'sh-screen sh-page' : 'sh-screen sh-page' + (subnav ? ' has-subnav' : '') + (isFlushPath(location.pathname) ? ' is-flush' : '')}
          hidden={onTree}
        >
          {!onTree && subnav && (
            <nav
              className="sh-subnav"
              aria-label={`${SECTIONS.find((x) => x.id === section)!.label} pages`}
            >
              {subnav.map((p) => (
                <NavLink
                  key={p.to}
                  to={p.to}
                  className={() =>
                    'sh-subtab' + (p.match.test(location.pathname) ? ' is-on' : '')
                  }
                  aria-current={p.match.test(location.pathname) ? 'page' : undefined}
                >
                  {p.label}
                </NavLink>
              ))}
            </nav>
          )}
          <ErrorBoundary resetKey={location.pathname}>
            {!onTree && <BranchBanner />}
            {!onTree && <SyncBanner />}
            {/* Screens load on demand; the shell stays while one does. */}
            <Suspense fallback={<RouteFallback />}>
              <Outlet />
            </Suspense>
            {!onTree && <LiveChangeNotice />}
          </ErrorBoundary>
        </section>
      </div>
      <Snackbar
        open={toastMessage !== null}
        autoHideDuration={3000}
        onClose={(_event, reason) => {
          // ignore `clickaway` so clicking anywhere doesn't dismiss the toast early
          if (reason !== 'clickaway') dismissToast();
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        message={toastMessage}
      />
    </div>
  );
}
