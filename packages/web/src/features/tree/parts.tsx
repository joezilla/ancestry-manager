/**
 * Tree explorer v4 — reveal handle, quick view card, search and animated
 * positions. Ports of `Handle4`, `QuickView4`, `Search4` and `useV4Animated`
 * from docs/design/otlet-app/TreeExplorer-v4.jsx (same markup and class names).
 *
 * Differences from the prototype, all forced by real data:
 *   - QuickView's "Open profile" links to the app's person page.
 *   - Search also asks the server's full-text search, so people who are not
 *     loaded yet can be found (the prototype had the whole tree in memory).
 */
import { ChangeMark, useChangeMarker } from '../../ui/ChangeMark';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Link } from '../../ui/Link';
import { searchEntities } from '../../api/search';
import { attachmentFileUrl } from '../../api/entities';
import {
  chosenLink,
  displayName,
  displayYears,
  fatherFirst,
  initials,
  KIND_LABEL,
  relatives,
  SURETY_LABEL,
  type TreeIndex,
  type TreePerson,
  type View,
} from './model';
import type { Positions } from './layout';
import { Button, IconButton } from '../../ui-kit/primitives';

/* ------------------------------------------------------------
   ANIMATED POSITIONS: cards and lines move together; new cards grow
   out of the card they came from. Snaps when reduced motion is on.
   ------------------------------------------------------------ */
/**
 * A person's avatar: their profile photo when one exists, else initials.
 * A photo that fails to load falls back to initials.
 */
export function PersonAvatar({ p, variant, large = false }: { p: TreePerson; variant: string; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  // A portrait record by id (git or blob); a legacy filename portrait by path.
  const photo = !failed ? attachmentFileUrl({ attachment_id: p.portrait_attachment_id, legacy_path: p.portrait }) : null;
  const cls = `x4-av${large ? ' x4-av-lg' : ''} x4-av-${variant}${photo ? ' x4-av-photo' : ''}`;
  return (
    <span className={cls} data-testid={photo ? 'tree-avatar-photo' : undefined}>
      {photo ? <img src={photo} alt="" draggable={false} onError={() => setFailed(true)} /> : initials(p)}
    </span>
  );
}

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function useAnimatedPositions(target: Positions, origins: Positions): Positions {
  const [shown, setShown] = useState(target);
  const rafRef = useRef(0), shownRef = useRef(target);
  useLayoutEffect(() => {
    cancelAnimationFrame(rafRef.current);
    if (prefersReducedMotion() || typeof requestAnimationFrame === 'undefined') {
      shownRef.current = target;
      setShown(target);
      return;
    }
    const from: Positions = {};
    Object.keys(target).forEach((id) => {
      from[id] = shownRef.current[id] || origins[id] || target[id]!;
    });
    const t0 = performance.now(), dur = 260;
    const ease = (t: number) => 1 - Math.pow(1 - t, 3);
    const step = (now: number) => {
      const k = ease(Math.min(1, (now - t0) / dur)), cur: Positions = {};
      Object.keys(target).forEach((id) => {
        const a = from[id]!, b = target[id]!;
        cur[id] = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      });
      shownRef.current = cur;
      setShown(cur);
      if (k < 1) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
    // origins is derived from target; animating on target alone matches the reference.
  }, [target]);
  return shown;
}

/* ------------------------------------------------------------
   REVEAL HANDLE. `side` is where on the card it sits, which is also where
   those relatives appear. The arrow says what a click does: outward = show
   them there, back toward the card = fold them away.
   ------------------------------------------------------------ */
export type Side = 'up' | 'down' | 'left' | 'right';
const ARROW: Record<Side, { show: string; hide: string }> = {
  up: { show: 'expand_less', hide: 'expand_more' },
  down: { show: 'expand_more', hide: 'expand_less' },
  left: { show: 'chevron_left', hide: 'chevron_right' },
  right: { show: 'chevron_right', hide: 'chevron_left' },
};
const TYPE_ICON: Record<string, string> = { partners: 'favorite', siblings: 'group' };

export interface HandleProps {
  side: Side;
  type: 'parents' | 'children' | 'partners' | 'siblings';
  total: number;
  hidden: number;
  isNew?: boolean;
  sets?: number;
  stacked?: boolean;
  linkKind?: string | undefined;
  onClick: () => void;
  label: string;
}
export function Handle({ side, type, total, hidden, isNew, sets, stacked, linkKind, onClick, label }: HandleProps) {
  if (!total) return null;
  const allShown = hidden === 0;
  const arrow = (
    <span className="material-symbols-rounded x4-h-arrow" aria-hidden="true">
      {ARROW[side][allShown ? 'hide' : 'show']}
    </span>
  );
  const icon = TYPE_ICON[type];
  const kind = icon && (
    <span className="material-symbols-rounded x4-h-type" aria-hidden="true">
      {icon}
    </span>
  );
  const count = <span className="x4-h-n">{allShown ? total : hidden}</span>;
  return (
    <button
      type="button"
      className={
        `x4-h x4-h-${side}` +
        (stacked ? ' is-stacked' : '') +
        (linkKind && linkKind !== 'birth' ? ' is-' + linkKind : '') +
        (allShown ? ' is-shown' : ' is-hidden') +
        (isNew ? ' is-new' : '')
      }
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      title={label}
      aria-label={label}
    >
      {side === 'left' ? (
        <>
          {arrow}
          {kind}
          {count}
        </>
      ) : (
        <>
          {kind}
          {count}
          {arrow}
        </>
      )}
      {sets !== undefined && sets > 1 && <span className="x4-h-sets">{sets} sets</span>}
    </button>
  );
}

/* ------------------------------------------------------------
   QUICK VIEW CARD
   ------------------------------------------------------------ */
export interface QuickViewProps {
  ix: TreeIndex;
  view: View;
  id: string;
  at: { x: number; y: number };
  shellRef: RefObject<HTMLDivElement | null>;
  isCenter: boolean;
  onClose: () => void;
  onCenter: () => void;
  onChoose: (linkId: string) => void;
  onReveal: (dir: Side) => void;
}
export function QuickView({ ix, view, id, at, shellRef, isCenter, onClose, onCenter, onChoose, onReveal }: QuickViewProps) {
  const p = ix.byId[id]!;
  const ref = useRef<HTMLDivElement>(null);
  const [xy, setXY] = useState({ x: at.x, y: at.y });
  useLayoutEffect(() => {
    // keep the card inside the window: flip left or up when needed
    const shell = shellRef.current, el = ref.current;
    if (!shell || !el) return;
    const s = shell.getBoundingClientRect(), r = el.getBoundingClientRect();
    let x = at.x, y = at.y;
    if (x + r.width > s.width - 12) x = Math.max(12, at.x - r.width - 12);
    if (y + r.height > s.height - 12) y = Math.max(12, s.height - r.height - 12);
    setXY({ x, y });
    el.focus();
  }, [at.x, at.y, id, shellRef]);
  useEffect(() => {
    const off = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', off);
    return () => window.removeEventListener('pointerdown', off);
  });
  const sets = ix.parentLinks[id] ?? [];
  const chosen = chosenLink(ix, view, id);
  const r = relatives(ix, view, id);
  const fam: Array<[string, number, Side]> = [
    ['Parents', r.parents.length, 'up'],
    ['Partners', r.partners.length, 'right'],
    ['Children', r.children.length, 'down'],
    ['Siblings', r.siblings.length, 'left'],
  ];
  const av = isCenter ? 'center' : p.sex === 'f' ? 'f' : p.sex === 'm' ? 'm' : 'u';
  return (
    <div
      className="x4-quick"
      ref={ref}
      role="dialog"
      aria-label={`Quick view: ${displayName(p)}`}
      tabIndex={-1}
      style={{ left: xy.x, top: xy.y }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="x4-q-head">
        <PersonAvatar p={p} variant={av} large />
        <div className="x4-q-name">
          <div className="x4-q-g">{p.unknown ? 'Unknown' : p.given}</div>
          <div className="x4-q-s">{p.unknown ? 'partner' : p.surname}</div>
          {p.maiden && <div className="x4-q-m">née {p.maiden}</div>}
          <ChangeMarkLine id={id} />
        </div>
        <IconButton icon="close" title="Close" onClick={onClose} />
      </div>
      <dl className="x4-q-facts">
        <dt>Born</dt>
        <dd>
          <span className="mono">{p.unknown ? '–' : (p.birth ?? '?')}</span>
          {p.birthPlace && <span className="x4-q-place">{p.birthPlace}</span>}
        </dd>
        <dt>Died</dt>
        <dd>
          <span className="mono">{p.unknown ? '–' : p.death || 'Living'}</span>
          {p.deathPlace && <span className="x4-q-place">{p.deathPlace}</span>}
        </dd>
        <dt>Surety</dt>
        <dd>
          <span className={`x4-dot-s x4-surety-${p.surety || 'medium'}`} />
          {(p.surety && SURETY_LABEL[p.surety]) || 'Unknown'} · {p.sources || 0} {p.sources === 1 ? 'source' : 'sources'}
          {p.hints ? ` · ${p.hints} ${p.hints === 1 ? 'hint' : 'hints'}` : ''}
        </dd>
      </dl>
      {sets.length > 0 && (
        <fieldset className="x4-q-sets">
          <legend className="overline">{sets.length > 1 ? 'Parent sets: choose which to follow' : 'Parents'}</legend>
          {sets.map((l) => {
            const names = fatherFirst(ix, ix.unionById[l.union]).map((q) => displayName(ix.byId[q])).join(' and ') || 'Unknown';
            return (
              <label key={l.id} className={'x4-q-set' + (chosen?.id === l.id ? ' is-on' : '')}>
                <input
                  type="radio"
                  name={'ps-' + id}
                  checked={chosen?.id === l.id}
                  onChange={() => onChoose(l.id)}
                  disabled={sets.length === 1}
                />
                <span className="x4-q-set-t">
                  <span className={'x4-q-kind x4-q-kind-' + l.kind}>{KIND_LABEL[l.kind]}</span>
                  <span className="x4-q-set-n">{names}</span>
                  {l.note && <span className="x4-q-set-note">{l.note}</span>}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      <div className="x4-q-fam">
        {fam.map(([k, n, dir]) => (
          <button key={k} type="button" disabled={!n} onClick={() => onReveal(dir)}>
            <b>{n}</b>
            <span>{k}</span>
          </button>
        ))}
      </div>
      <div className="x4-q-actions">
        {isCenter ? (
          <span className="x4-q-centered">
            <span className="material-symbols-rounded">my_location</span>Center of this view
          </span>
        ) : (
          <Button variant="filled" size="sm" icon="my_location" onClick={onCenter}>
            Make center
          </Button>
        )}
        <Link className="btn btn-text btn-sm" to={`/people/${encodeURIComponent(id)}`}>
          Open profile
        </Link>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------
   SEARCH: name, maiden name, place or year
   ------------------------------------------------------------ */
interface Hit {
  id: string;
  name: string;
  years: string;
}
export function matchesQuery(p: TreePerson, q: string): boolean {
  return (
    !p.unknown &&
    `${p.given} ${p.surname} ${p.maiden || ''} ${p.birth || ''} ${p.birthPlace || ''}`.toLowerCase().includes(q.trim().toLowerCase())
  );
}
/** "Walsh, Patrick (1832–1908)" -> "Patrick Walsh", matching how loaded people are listed. */
export function givenFirst(displayName: string): string {
  const name = displayName.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const i = name.indexOf(',');
  return i > 0 ? `${name.slice(i + 1).trim()} ${name.slice(0, i).trim()}`.trim() : name;
}

export function TreeSearch({ people, onPick }: { people: TreePerson[]; onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<{ term: string; hits: Hit[] } | null>(null);
  // Enter pressed before results arrived: pick the first one as soon as they do.
  const [pickWhenReady, setPickWhenReady] = useState(false);
  const term = q.trim();
  useEffect(() => {
    if (term.length < 2) {
      setRemote(null);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      searchEntities({ text: term, limit: 12 }, { signal: ctl.signal })
        .then((r) =>
          setRemote({
            term,
            hits: r.data.hits
              .filter((h) => h.type === 'person')
              .map((h) => ({ id: h.id, name: givenFirst(h.displayName ?? h.id), years: '' })),
          }),
        )
        .catch(() => {
          /* search is best-effort; local matches still show */
          setRemote({ term, hits: [] });
        });
    }, 200);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [term]);
  const local: Hit[] = term.length < 2 ? [] : people.filter((p) => matchesQuery(p, term)).map((p) => ({ id: p.id, name: displayName(p), years: displayYears(p) }));
  const seen = new Set(local.map((h) => h.id));
  const remoteHits = remote && remote.term === term ? remote.hits : [];
  const hits = [...local, ...remoteHits.filter((h) => !seen.has(h.id))].slice(0, 6);
  const settled = term.length >= 2 && remote?.term === term;
  const pick = (id: string) => {
    onPick(id);
    setQ('');
    setOpen(false);
    setActive(0);
    setPickWhenReady(false);
  };
  useEffect(() => {
    if (!pickWhenReady) return;
    if (hits[0]) pick(hits[0].id);
    else if (settled) setPickWhenReady(false); // nothing found
  });
  const shown = open && hits.length > 0;
  const activeIdx = Math.min(active, Math.max(0, hits.length - 1));
  return (
    <div
      className="x4-search"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <span className="material-symbols-rounded" aria-hidden="true">
        search
      </span>
      <input
        value={q}
        placeholder="Find a person, place or year"
        aria-label="Find a person, place or year"
        role="combobox"
        aria-expanded={shown}
        aria-controls="x4-search-list"
        aria-autocomplete="list"
        {...(shown ? { 'aria-activedescendant': `x4-search-opt-${activeIdx}` } : {})}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(0);
          setPickWhenReady(false);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && hits.length) {
            e.preventDefault();
            setOpen(true);
            setActive((activeIdx + 1) % hits.length);
          } else if (e.key === 'ArrowUp' && hits.length) {
            e.preventDefault();
            setActive((activeIdx - 1 + hits.length) % hits.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const h = hits[activeIdx];
            if (h) pick(h.id);
            else if (term.length >= 2 && !settled) setPickWhenReady(true);
          } else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {shown && (
        // preventDefault on mousedown keeps focus in the input, so the list isn't
        // closed by the input's blur before the click lands (Safari and Firefox
        // don't focus buttons on click, so relatedTarget would be null).
        <div className="x4-search-list" role="listbox" id="x4-search-list" onMouseDown={(e) => e.preventDefault()}>
          {hits.map((h, i) => (
            <button
              key={h.id}
              id={`x4-search-opt-${i}`}
              type="button"
              role="option"
              aria-selected={i === activeIdx}
              tabIndex={-1}
              className="x4-search-i"
              style={i === activeIdx ? { background: 'var(--surface-variant)' } : undefined}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(h.id)}
            >
              <span>{h.name}</span>
              <span className="x4-search-y mono">{h.years}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * What the viewed branch did to a person on the tree: New or Changed with its
 * phrase, or null (main, snapshot, markers off, unchanged; deleted people are
 * not drawn). The card's outline and the quick view's chip both read it, so
 * they always agree.
 */
export function useTreeMarker(id: string): { status: 'added' | 'modified'; phrase: string } | null {
  const marker = useChangeMarker(id);
  return marker && marker.status !== 'deleted' ? { status: marker.status, phrase: marker.phrase } : null;
}

/** The quick view's branch marker: the full phrase ("New on this branch"), under the name. */
function ChangeMarkLine({ id }: { id: string }) {
  if (!useTreeMarker(id)) return null;
  return (
    <div className="x4-q-mark">
      <ChangeMark id={id} long testId="quick-change-mark" />
    </div>
  );
}
