import { Drawer } from '@mui/material';
import { useLocation } from 'react-router';
import { Link } from '../ui/Link';
import logoUrl from '@rootline/assets/logo-mark.svg';
import { IconButton } from '../ui-kit/primitives';
import { BranchSwitcher } from './BranchSwitcher';
import { SECTIONS, SUBNAV, sectionForPath, type SectionId } from './sections';

/**
 * Rootline 2.0, Story 32.2 — the menu drawer on narrow screens (below `md`,
 * docs/ui/ui-rules.md §1.4): the branch, every section with its pages, and
 * the header actions that no longer fit. Each destination appears once.
 */
export function NavDrawer({
  open,
  onClose,
  goTo,
  extra,
}: {
  open: boolean;
  onClose: () => void;
  /** A section's tab target (the shell remembers where each was left). */
  goTo: (id: SectionId) => void;
  /** Header actions that move into the drawer (e.g. Inbox). */
  extra: Array<{ label: string; icon: string; to: string; meta?: string }>;
}) {
  const location = useLocation();
  const section = sectionForPath(location.pathname);
  return (
    <Drawer open={open} onClose={onClose} slotProps={{ paper: { className: 'sh-drawer' } }}>
      <nav className="sh-drawer-nav" aria-label="Menu">
        <div className="sh-drawer-top">
          <img src={logoUrl} alt="" width="26" height="26" />
          <span className="sh-drawer-brand">Rootline</span>
          <IconButton icon="close" title="Close menu" onClick={onClose} />
        </div>
        <div className="sh-drawer-branch">
          <BranchSwitcher variant="drawer" onNavigate={onClose} />
        </div>
        <ul className="sh-drawer-list">
          {SECTIONS.map((s) => {
            const on = s.id === section;
            const pages = SUBNAV[s.id];
            return (
              <li key={s.id}>
                <a
                  href={s.path}
                  className={'sh-drawer-item' + (on ? ' is-on' : '')}
                  aria-current={on && !pages ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    onClose();
                    goTo(s.id);
                  }}
                >
                  <span
                    className={'material-symbols-rounded' + (on ? ' is-filled' : '')}
                    aria-hidden="true"
                  >
                    {s.icon}
                  </span>
                  {s.label}
                </a>
                {pages && (
                  <ul className="sh-drawer-sub" aria-label={`${s.label} pages`}>
                    {pages.map((p) => {
                      const here = p.match.test(location.pathname);
                      return (
                        <li key={p.to}>
                          <Link
                            to={p.to}
                            className={'sh-drawer-subitem' + (here ? ' is-on' : '')}
                            aria-current={here ? 'page' : undefined}
                            onClick={onClose}
                          >
                            {p.label}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        {extra.length > 0 && (
          <ul className="sh-drawer-list sh-drawer-extra">
            {extra.map((x) => {
              const here = location.pathname === x.to || location.pathname.startsWith(x.to + '/');
              return (
                <li key={x.to}>
                  <Link
                    to={x.to}
                    className={'sh-drawer-item' + (here ? ' is-on' : '')}
                    aria-current={here ? 'page' : undefined}
                    onClick={onClose}
                  >
                    <span className="material-symbols-rounded" aria-hidden="true">
                      {x.icon}
                    </span>
                    <span style={{ flex: 1 }}>{x.label}</span>
                    {x.meta && <span className="sh-drawer-meta">{x.meta}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <p className="sh-drawer-foot">
          Search, the review queue and your account stay in the header.
        </p>
      </nav>
    </Drawer>
  );
}
