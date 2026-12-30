/**
 * Rootline · App shell (docs/design/rootline-app/APP_SHELL.md, PLAN.md §1).
 *
 * One 60 px header for the whole app: logo, the current tree, the five
 * section tabs, global search, and share / notifications / user. No app-wide
 * sidebar: the left column belongs to each screen.
 *
 * Routing: real routes, not the spec's hash routes (the user's brief wins).
 * Tree is a persistent screen: mounted the first time /tree is visited and
 * then only hidden, so switching tabs keeps its view, scroll and open dialogs.
 * Every other route renders in the body through <Outlet>.
 */
import { LiveChangeNotice } from '../live/LiveChangeNotice';
import { UploadQueueChip } from './UploadQueueChip';
import '@rootline/shell-css';
import '../ui-kit/kit.css';
import './shell-app.css';
import logoUrl from '@rootline/assets/logo-mark.svg';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Divider, ListSubheader, Menu, MenuItem, Snackbar, Switch } from '@mui/material';
import { AboutDialog } from '../features/about/AboutDialog';
import { useColorMode } from '../theme/color-mode';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { logout, logoutAll } from '../api/auth';
import { ApiError } from '../api/types';
import { initials, useSession } from '../auth/session-store';
import { canRole, type Capability } from '../auth/use-can';
import { listStagedWrites } from '../api/entities';
import { ErrorBoundary } from '../ui';
import { useToastStore } from '../features/smart-groups';
import { TreeExplorer } from '../features/tree/TreeExplorer';
import { IconButton } from '../ui-kit/primitives';
import { SECTIONS, SUBNAV, sectionForPath, type SectionId } from './sections';
import { ShellSearch } from './ShellSearch';
import { SyncBanner } from '../features/server/SyncBanner';
import { BranchBadge, BranchBanner } from '../features/settings/BranchBanner';

/**
 * Every page, grouped, in the user menu: the one place nothing can get lost.
 * (The most used ones also have faster routes: section sub-navigation, the
 * Inbox and Review queue buttons, and the search box's saved searches.)
 */
export const MENU_GROUPS: Array<{ label: string; pages: Array<{ label: string; to: string; icon: string; cap?: Capability }> }> = [
  {
    label: 'Browse',
    pages: [
      { label: 'People', to: '/people', icon: 'groups' },
      { label: 'Sources', to: '/sources', icon: 'collections_bookmark' },
      { label: 'Artifacts', to: '/artifacts', icon: 'inventory_2' },
      { label: 'Saved searches', to: '/smart-groups', icon: 'filter_alt' },
      { label: 'Categories', to: '/categories', icon: 'sell' },
      { label: 'Search', to: '/search', icon: 'manage_search' },
    ],
  },
  {
    label: 'Work',
    pages: [
      { label: 'Inbox', to: '/inbox', icon: 'inbox', cap: 'write' },
      { label: 'Review queue', to: '/review-queue', icon: 'fact_check' },
      { label: 'To-dos', to: '/todos', icon: 'checklist' },
    ],
  },
  {
    label: 'Data',
    pages: [
      { label: 'Export GEDCOM', to: '/export', icon: 'download', cap: 'export' },
      { label: 'Storage maintenance', to: '/maintenance', icon: 'cleaning_services', cap: 'maintenance' },
    ],
  },
  { label: 'App', pages: [{ label: 'Settings', to: '/settings', icon: 'settings' }] },
];

/**
 * Items waiting in the review queue (the bell's badge). Live updates refresh
 * it as proposals arrive (Story 21.3); the 5-minute poll is only a fallback.
 */
function useReviewCount(): number | null {
  const q = useQuery({
    queryKey: ['review-queue', 'proposed-count'],
    queryFn: async () => (await listStagedWrites({ status: ['proposed'], limit: 1 })).data.total,
    refetchInterval: 5 * 60_000,
    staleTime: 30_000,
  });
  return typeof q.data === 'number' ? q.data : null;
}

const isTreePath = (p: string) => /^\/tree(\/|$)/.test(p);

/** Story 27.7 — auth mode only: the owner's extra page. */
const OWNER_PAGES = [{ label: 'Users and activity', to: '/settings/users', icon: 'manage_accounts' }];

export function RootlineShell() {
  const location = useLocation();
  const navigate = useNavigate();
  // Story 27.7 — auth mode: the account group and role-filtered pages. In local
  // mode `account` is null and everything below renders exactly as before.
  const mode = useSession((s) => s.mode);
  const sessionUser = useSession((s) => s.user);
  const account = mode === 'auth' ? sessionUser : null;
  const can = (cap?: Capability) => !cap || canRole(account?.role, mode, cap);
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const colorMode = useColorMode((s) => s.mode);
  const toggleColorMode = useColorMode((s) => s.toggle);
  const qc = useQueryClient();
  const doLogout = async (all: boolean) => {
    // Review patch 1: if the server didn't end the session(s), say so and stay
    // signed in, rather than pretending (the cookie would still work).
    try {
      await (all ? logoutAll() : logout());
    } catch (err) {
      // Already logged out on the server (401): that is the goal reached.
      const gone = err instanceof ApiError && err.problem.status === 401;
      if (!gone) {
      const detail = err instanceof ApiError && err.problem.status === 0 ? 'the server can’t be reached' : 'the server refused';
      useToastStore.getState().push(`Couldn’t log out${all ? ' everywhere' : ''}: ${detail}. Try again.`);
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
    const i = Math.max(0, SECTIONS.findIndex((s) => s.id === section));
    const next = SECTIONS[(i + d + SECTIONS.length) % SECTIONS.length]!;
    goTo(next.id);
    setTimeout(() => tabsRef.current?.querySelector<HTMLElement>(`[data-s="${next.id}"]`)?.focus(), 0);
  };

  return (
    <div className="sh-app">
      <header className="sh-top">
        <Link className="sh-brand" to="/tree" onClick={(e) => { e.preventDefault(); goTo('tree'); }}>
          <img src={logoUrl} alt="" width="26" height="26" />
          <span>Rootline</span>
        </Link>
        <button type="button" className="sh-tree" title="Switch family tree (one tree for now)">
          <span className="sh-tree-l">Family research</span>
          <span className="material-symbols-rounded" aria-hidden="true">
            unfold_more
          </span>
        </button>
        <BranchBadge />
        <nav className="sh-tabs" role="tablist" aria-label="Sections" ref={tabsRef} onKeyDown={onTabsKey}>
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
          <IconButton icon="ios_share" title="Share (not available yet)" />
          {can('write') ? <IconButton icon="inbox" title="Inbox" onClick={() => navigate('/inbox')} /> : null}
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
            className="sh-user"
            aria-label={account ? `Account: ${account.display_name}, ${account.role}` : 'Account and more pages'}
            aria-haspopup="menu"
            aria-expanded={menuEl !== null}
            onClick={(e) => setMenuEl(e.currentTarget)}
          >
            <span className="av av-sm av-amber" aria-hidden="true">
              {account ? initials(account.display_name) : <span className="material-symbols-rounded">person</span>}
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
                    { label: 'Personal tokens', icon: 'key', run: () => navigate('/settings/tokens') },
                    { label: 'Change password', icon: 'password', run: () => navigate('/account/password') },
                    { label: 'Log out', icon: 'logout', run: () => void doLogout(false) },
                    { label: 'Log out everywhere', icon: 'devices_off', run: () => setConfirmLogoutAll(true) },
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
              pages: [...g.pages.filter((p) => can(p.cap)), ...(account && g.label === 'App' && can('users') ? OWNER_PAGES : [])],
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
                  selected={location.pathname === p.to || location.pathname.startsWith(p.to + '/')}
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
            <Divider />
            <MenuItem onClick={toggleColorMode} role="menuitemcheckbox" aria-checked={colorMode === 'dark'}>
              <span className="material-symbols-rounded sh-menu-i" aria-hidden="true">
                dark_mode
              </span>
              Dark mode
              <Switch size="small" checked={colorMode === 'dark'} tabIndex={-1} sx={{ ml: 'auto' }} slotProps={{ input: { 'aria-hidden': true } }} />
            </MenuItem>
            <MenuItem
              onClick={() => {
                setMenuEl(null);
                setAboutOpen(true);
              }}
            >
              <span className="material-symbols-rounded sh-menu-i" aria-hidden="true">
                info
              </span>
              About Rootline
            </MenuItem>
          </Menu>
          <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
          <Dialog open={confirmLogoutAll} onClose={() => setConfirmLogoutAll(false)} aria-labelledby="logout-all-title">
            <DialogTitle id="logout-all-title">Log out everywhere?</DialogTitle>
            <DialogContent>
              <DialogContentText>This ends all your sessions, on every device. Your personal tokens keep working.</DialogContentText>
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
          </Dialog>
        </div>
      </header>
      <div className="sh-body">
        {/* Tree stays mounted once visited, so switching tabs keeps your place. */}
        {treeVisited && (
          <section className="sh-screen" hidden={!onTree} aria-label="Tree">
            <ErrorBoundary>
              <TreeExplorer embedded />
            </ErrorBoundary>
          </section>
        )}
        {!onTree && (
          <section className={'sh-screen sh-page' + (subnav ? ' has-subnav' : '')}>
            {subnav && (
              <nav className="sh-subnav" aria-label={`${SECTIONS.find((x) => x.id === section)!.label} pages`}>
                {subnav.map((p) => (
                  <NavLink
                    key={p.to}
                    to={p.to}
                    className={() => 'sh-subtab' + (p.match.test(location.pathname) ? ' is-on' : '')}
                    aria-current={p.match.test(location.pathname) ? 'page' : undefined}
                  >
                    {p.label}
                  </NavLink>
                ))}
              </nav>
            )}
            <ErrorBoundary resetKey={location.pathname}>
              <BranchBanner />
              <SyncBanner />
              <Outlet />
              <LiveChangeNotice />
            </ErrorBoundary>
          </section>
        )}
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
