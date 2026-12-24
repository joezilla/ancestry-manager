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
import { Divider, ListSubheader, Menu, MenuItem, Snackbar } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { listStagedWrites } from '../api/entities';
import { ErrorBoundary } from '../ui';
import { useToastStore } from '../features/smart-groups';
import { TreeExplorer } from '../features/tree/TreeExplorer';
import { IconButton } from '../ui-kit/primitives';
import { SECTIONS, SUBNAV, sectionForPath, type SectionId } from './sections';
import { ShellSearch } from './ShellSearch';

/**
 * Every page, grouped, in the user menu: the one place nothing can get lost.
 * (The most used ones also have faster routes: section sub-navigation, the
 * Inbox and Review queue buttons, and the search box's saved searches.)
 */
export const MENU_GROUPS: Array<{ label: string; pages: Array<{ label: string; to: string; icon: string }> }> = [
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
      { label: 'Inbox', to: '/inbox', icon: 'inbox' },
      { label: 'Review queue', to: '/review-queue', icon: 'fact_check' },
      { label: 'To-dos', to: '/todos', icon: 'checklist' },
    ],
  },
  {
    label: 'Data',
    pages: [
      { label: 'Export GEDCOM', to: '/export', icon: 'download' },
      { label: 'Storage maintenance', to: '/maintenance', icon: 'cleaning_services' },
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

export function RootlineShell() {
  const location = useLocation();
  const navigate = useNavigate();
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
          <UploadQueueChip />
          <IconButton icon="ios_share" title="Share (not available yet)" />
          <IconButton icon="inbox" title="Inbox" onClick={() => navigate('/inbox')} />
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
            aria-label="Account and more pages"
            aria-haspopup="menu"
            aria-expanded={menuEl !== null}
            onClick={(e) => setMenuEl(e.currentTarget)}
          >
            <span className="av av-sm av-amber" aria-hidden="true">
              <span className="material-symbols-rounded">person</span>
            </span>
          </button>
          <Menu
            anchorEl={menuEl}
            open={menuEl !== null}
            onClose={() => setMenuEl(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          >
            {MENU_GROUPS.flatMap((g, gi) => [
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
          </Menu>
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
