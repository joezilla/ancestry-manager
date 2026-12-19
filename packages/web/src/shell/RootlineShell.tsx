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
import '@rootline/shell-css';
import '../ui-kit/kit.css';
import './shell-app.css';
import logoUrl from '@rootline/assets/logo-mark.svg';
import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { Menu, MenuItem, Snackbar } from '@mui/material';
import { ErrorBoundary } from '../ui';
import { useToastStore } from '../features/smart-groups';
import { TreeExplorer } from '../features/tree/TreeExplorer';
import { IconButton } from '../ui-kit/primitives';
import { SECTIONS, sectionForPath, type SectionId } from './sections';
import { ShellSearch } from './ShellSearch';

/** Pages outside the five tabs, reached from the user menu (PLAN.md §1, Q2). */
const MORE_PAGES: Array<{ label: string; to: string; icon: string }> = [
  { label: 'People', to: '/people', icon: 'groups' },
  { label: 'Artifacts', to: '/artifacts', icon: 'inventory_2' },
  { label: 'Inbox', to: '/inbox', icon: 'inbox' },
  { label: 'Review queue', to: '/review-queue', icon: 'fact_check' },
  { label: 'Smart groups', to: '/smart-groups', icon: 'filter_alt' },
  { label: 'Categories', to: '/categories', icon: 'sell' },
  { label: 'Search', to: '/search', icon: 'manage_search' },
  { label: 'Export GEDCOM', to: '/export', icon: 'download' },
  { label: 'Settings', to: '/settings', icon: 'settings' },
];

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

  useEffect(() => {
    if (onTree) setTreeVisited(true);
    const s = SECTIONS.find((x) => location.pathname === x.path || location.pathname.startsWith(x.path + '/'));
    if (s) lastPath.current[s.id] = location.pathname + location.search;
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
          <IconButton icon="ios_share" title="Share (not available yet)" />
          <IconButton icon="notifications" title="Review queue" onClick={() => navigate('/review-queue')} />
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
            {MORE_PAGES.map((p) => (
              <MenuItem
                key={p.to}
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
            ))}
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
          <section className="sh-screen sh-page">
            <ErrorBoundary resetKey={location.pathname}>
              <Outlet />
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
