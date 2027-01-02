/**
 * Otlet · Tree explorer v4
 *
 * A research view that grows from a center person. You reveal relatives in
 * any direction, the layout reflows without moving what you were looking at,
 * and the whole view can be saved and reopened later.
 *
 * Port of `TreeExplorerV4` from docs/design/otlet-app/TreeExplorer-v4.jsx
 * (spec: docs/design/otlet-app/TREE_VIEW_V4_SPEC.md). Markup, class names and
 * interaction logic follow the reference; the differences are the ones real
 * data forces:
 *   - the graph comes from POST /api/tree_neighborhood for what is on screen
 *     (plus every saved view's people, for "N new since saved"), one step out;
 *   - a person's handles appear once their relatives have loaded;
 *   - jumping to someone not yet loaded waits for their relatives, then starts
 *     the view from them;
 *   - saved views live in the data repo, not localStorage.
 */
import '@otlet-design/tree-v4-css';
import '../../ui-kit/kit.css';
import './tree-v4-kit.css';
import './tree-phone.css';
import logoUrl from '@otlet-design/assets/logo-mark.svg';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { Link } from '../../ui/Link';
import { useNavigate } from '../../ui/useAppNavigate';
import {
  buildGraph,
  chosenLink,
  displayName,
  displayYears,
  newSince,
  prune,
  relatives,
  startView,
  unionPartners,
  type SavedView,
  type View,
} from './model';
import { edges as buildEdges, layout, sides as handleSides, V4, type Positions } from './layout';
import { Handle, PersonAvatar, prefersReducedMotion, QuickView, TreeSearch, useAnimatedPositions, useTreeMarker, type Side } from './parts';
import { Button } from '../../ui-kit/primitives';
import { sameView, useHomePerson, useSavedViews, useTreeGraph } from './use-tree-data';
import { useCan } from '../../auth/use-can';
import { usePanelHidden } from '../../ui/side-panel';
import { phraseInLabel } from '../../ui/ChangeMark';

const ago = (iso: string) => {
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
};

/**
 * Where the URL points the tree: `/tree/views/:viewId` opens a saved view,
 * `/tree/:personId` centers on a person. The legacy query forms `?view=` and
 * `?person=` are still read. Anything not under /tree points nowhere.
 */
export function parseTreeLocation(pathname: string, search: string): { person?: string; view?: string } {
  if (!/^\/tree(\/|$)/.test(pathname)) return {};
  const vm = /^\/tree\/views\/([^/]+)\/?$/.exec(pathname);
  if (vm) return { view: decodeURIComponent(vm[1]!) };
  const pm = /^\/tree\/([^/]+)\/?$/.exec(pathname);
  if (pm && pm[1] !== 'views') return { person: decodeURIComponent(pm[1]!) };
  const q = new URLSearchParams(search);
  const person = q.get('person'), view = q.get('view');
  return { ...(person ? { person } : {}), ...(view ? { view } : {}) };
}
const locKey = (l: { person?: string; view?: string }) => (l.view ? `v:${l.view}` : l.person ? `p:${l.person}` : '');

export interface TreeExplorerProps {
  /**
   * Inside the app shell (APP_SHELL.md "Screens inside the shell"): no logo or
   * search of its own (the shell has them), a 52 px toolbar, fills the shell body.
   */
  embedded?: boolean;
}

/** localStorage key: the saved-views column is hidden (wide screens). */
const SIDE_HIDDEN_KEY = 'otlet.tree.savedViewsHidden';

export function TreeExplorer({ embedded = false }: TreeExplorerProps = {}) {
  const location = useLocation();
  const navigate = useNavigate();
  const onTreeRoute = /^\/tree(\/|$)/.test(location.pathname);
  const loc = useMemo(() => parseTreeLocation(location.pathname, location.search), [location.pathname, location.search]);
  const saved = useSavedViews();
  const canWrite = useCan('write');
  const [activeId, setActiveId] = useState<string | null>(null);
  const active: SavedView | null = saved.views.find((s) => s.id === activeId) ?? null;
  const [view, setView] = useState<View | null>(null);
  const [pendingStart, setPendingStart] = useState<{ id: string; announce: boolean } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [quick, setQuick] = useState<{ id: string; x: number; y: number } | null>(null);
  /** Narrow screens: the saved-views column is a bottom sheet (Otlet 2.0). */
  const [sheetOpen, setSheetOpen] = useState(false);
  // The saved-views column on wide screens: hidden or shown, remembered on this device.
  const [sideHidden, toggleSide] = usePanelHidden(SIDE_HIDDEN_KEY);
  const [naming, setNaming] = useState<string | null>(null); // string while naming a new view
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number } | null>(null);
  const [scrollKey, setScrollKey] = useState(0); // bump to scroll the center into view after it is laid out
  const prevX = useRef<Record<string, number> | null>(null);
  const suppressClick = useRef(false);
  const scrollRef = useRef<HTMLElement>(null), shellRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef<{ minX: number; minY: number } | null>(null);
  // The chart box's size the scroll position was last set for (see the resize effect below).
  const boxRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });

  /* ---------- what to load: on screen, pending, and every saved view ---------- */
  const neededIds = useMemo(() => {
    const s = new Set<string>();
    if (view) [view.center, ...view.visible].forEach((id) => s.add(id));
    if (pendingStart) s.add(pendingStart.id);
    saved.views.forEach((sv) => [sv.view.center, ...sv.view.visible].forEach((id) => s.add(id)));
    return [...s];
  }, [view, pendingStart, saved.views]);
  const data = useTreeGraph(neededIds);
  const ix = data.ix;

  /* ---------- opening: /tree/:personId, /tree/views/:viewId, else the tree's home person ---------- */
  const initialised = useRef(false);
  const [initDone, setInitDone] = useState(false); // drives the empty state without a flash
  const home = useHomePerson(!loc.person);
  // The URL key this screen last acted on (or wrote itself), so its own URL
  // updates and repeated renders don't re-trigger a jump.
  const handledKey = useRef<string | null>(null);
  /**
   * Mirror the tree's state into the address bar, only while Tree is the active screen.
   * Otlet 2.0 (docs/ui/ui-rules.md §2.3): re-centring on someone else or opening a
   * saved view pushes, so Back returns to the previous person. Redirects replace:
   * the bare /tree (opening on the home person) and the legacy ?person= / ?view= links.
   */
  const syncUrl = useCallback(
    (path: string) => {
      if (!/^\/tree(\/|$)/.test(window.location.pathname) && !onTreeRoute) return;
      handledKey.current = locKey(parseTreeLocation(path, ''));
      if (location.pathname + location.search === path) return;
      const redirect = /^\/tree\/?$/.test(location.pathname) || /[?&](person|view)=/.test(location.search);
      navigate(path, { replace: redirect });
    },
    [navigate, location.pathname, location.search, onTreeRoute],
  );
  const openView = useCallback(
    (s: SavedView) => {
      prevX.current = null;
      setActiveId(s.id);
      setView(s.view);
      setSelected(s.view.center);
      setQuick(null);
      setSheetOpen(false);
      setScrollKey((k) => k + 1);
      syncUrl(`/tree/views/${encodeURIComponent(s.id)}`);
    },
    [syncUrl],
  );
  useEffect(() => {
    if (initialised.current || saved.isLoading || home.isLoading) return;
    initialised.current = true;
    handledKey.current = locKey(loc);
    const fromUrl = loc.view ? saved.views.find((s) => s.id === loc.view) : undefined;
    if (loc.person) setPendingStart({ id: loc.person, announce: false });
    else if (fromUrl) openView(fromUrl);
    // Nobody selected: open on the tree's central person (the "you" anchor, or
    // the archive's first person: the GEDCOM home person). Saved views stay in the panel.
    else if (home.homeId) setPendingStart({ id: home.homeId, announce: false });
    setInitDone(true);
  }, [saved.isLoading, saved.views, home.isLoading, home.homeId, loc, openView]);

  // A start that waits for the person's relatives to load (search jump, ?person=).
  useEffect(() => {
    if (!pendingStart) return;
    if (data.missing.has(pendingStart.id)) {
      setToast({ text: 'That person is no longer in the tree', error: true });
      setPendingStart(null);
      return;
    }
    if (!data.complete.has(pendingStart.id)) return;
    const id = pendingStart.id;
    const start = startView(ix, id);
    setView((v) => ({ ...start, zoom: v?.zoom ?? start.zoom, notes: v?.notes ?? '' }));
    prevX.current = null;
    setActiveId(null);
    setSelected(id);
    setQuick(null);
    if (pendingStart.announce) setToast({ text: `Started from ${displayName(ix.byId[id])}` });
    setPendingStart(null);
    setScrollKey((k) => k + 1);
    syncUrl(`/tree/${encodeURIComponent(id)}`);
  }, [pendingStart, data.complete, data.missing, ix, syncUrl]);

  /* ---------- layout ---------- */
  const ready = !!view && !!ix.byId[view.center];
  const graph = useMemo(() => (ready && view ? buildGraph(ix, view) : { gen: {}, via: {}, order: [] as string[] }), [ix, view, ready]);
  const target = useMemo<Positions>(() => {
    if (!ready || !view) return {};
    const pos = layout(ix, view, graph, prevX.current);
    prevX.current = Object.fromEntries(Object.entries(pos).map(([id, p]) => [id, p.x]));
    return pos;
  }, [ix, view, graph, ready]);
  const origins = useMemo(() => {
    const o: Positions = {};
    Object.keys(target).forEach((id) => {
      const v = graph.via[id];
      if (v && target[v.from]) o[id] = target[v.from]!;
    });
    return o;
  }, [target, graph]);
  const shown = useAnimatedPositions(target, origins);
  const pos = useMemo<Positions>(() => {
    const live: Positions = {};
    Object.keys(target).forEach((id) => {
      live[id] = shown[id] ?? target[id]!;
    });
    if (!drag || !live[drag.id]) return live;
    return { ...live, [drag.id]: { ...live[drag.id]!, x: live[drag.id]!.x + drag.dx } };
  }, [shown, target, drag]);
  const edgeList = useMemo(() => (view ? buildEdges(ix, view, graph, pos) : []), [ix, view, graph, pos]);

  // canvas bounds (from the target layout so the canvas doesn't flicker while animating)
  const bounds = useMemo(() => {
    const ps = Object.values(target);
    const xs = ps.length ? ps.map((p) => p.x) : [0], ys = ps.length ? ps.map((p) => p.y) : [0];
    const minX = Math.min(...xs) - V4.W / 2 - V4.PAD, maxX = Math.max(...xs) + V4.W / 2 + V4.PAD;
    const minY = Math.min(...ys) - V4.PAD, maxY = Math.max(...ys) + V4.H + V4.PAD;
    return { minX, minY, w: maxX - minX, h: maxY - minY };
  }, [target]);
  const z = view?.zoom ?? 0.9;

  // keep what you were looking at still when the canvas grows to the left or top
  useLayoutEffect(() => {
    const el = scrollRef.current, prev = offsetRef.current;
    if (el && prev) {
      el.scrollLeft += (prev.minX - bounds.minX) * z;
      el.scrollTop += (prev.minY - bounds.minY) * z;
    }
    offsetRef.current = bounds;
    // z is read at the moment the bounds change, as in the reference
  }, [bounds]);

  const scrollToPerson = useCallback(
    (id: string, smooth = true) => {
      const el = scrollRef.current, p = target[id];
      if (!el || !p) return;
      const opts: ScrollToOptions = {
        left: (p.x - bounds.minX) * z - el.clientWidth / 2,
        top: (p.y + V4.H / 2 - bounds.minY) * z - el.clientHeight / 2,
        behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto',
      };
      boxRef.current = { w: el.clientWidth, h: el.clientHeight };
      if (typeof el.scrollTo === 'function') el.scrollTo(opts);
    },
    [target, bounds, z],
  );
  useEffect(() => {
    if (view && scrollKey) scrollToPerson(view.center, false);
    // only when a view is opened or started
  }, [scrollKey, ready]);
  // When the chart's box changes size (the branch strip above it grows as its data arrives, a phone
  // turns), the point in its middle stays in its middle, so the person it was centred on stays centred
  // whichever arrived first. Centring records the size it used, so a resize it already allowed for is
  // not applied twice. A hidden screen (no size) is skipped.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    boxRef.current = { w: el.clientWidth, h: el.clientHeight };
    const ro = new ResizeObserver(() => {
      const { w, h } = boxRef.current, nw = el.clientWidth, nh = el.clientHeight;
      if (w && h && nw && nh) {
        if (nw !== w) el.scrollLeft += (w - nw) / 2;
        if (nh !== h) el.scrollTop += (h - nh) / 2;
      }
      boxRef.current = { w: nw, h: nh };
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  /* ---------- view changes ---------- */
  const newNow = useMemo(() => (active && view ? newSince(ix, view, active.savedAt) : new Set<string>()), [ix, view, active]);
  const isNew = (q: string) => newNow.has(q);
  const dirty = !active || !view || !sameView(active.view, view);

  const reveal = (id: string, dir: Side) => {
    if (!view) return;
    const r = relatives(ix, view, id), ids = { up: r.parents, down: r.children, right: r.partners, left: r.siblings }[dir];
    const hidden = ids.filter((q) => !view.visible.includes(q));
    if (hidden.length) {
      setView((v) => (v ? { ...v, visible: [...v.visible, ...hidden] } : v));
      return;
    }
    // hide: never remove the path back to the center
    const path = new Set<string>();
    let cur: string | undefined = id;
    while (cur && graph.via[cur]) {
      path.add(graph.via[cur]!.from);
      cur = graph.via[cur]!.from;
    }
    const drop = new Set(ids.filter((q) => !path.has(q) && q !== view.center));
    if (!drop.size) {
      setToast({ text: 'These relatives connect this person to the center, so they stay' });
      return;
    }
    setView((v) =>
      v
        ? prune(ix, {
            ...v,
            visible: v.visible.filter((q) => !drop.has(q)),
            pinned: Object.fromEntries(Object.entries(v.pinned).filter(([k]) => !drop.has(k))),
          })
        : v,
    );
  };
  const chooseParents = (childId: string, linkId: string) => {
    setView((v) => {
      if (!v) return v;
      const before = chosenLink(ix, v, childId);
      const old = before ? unionPartners(ix, ix.unionById[before.union]) : [];
      const next = { ...v, parentChoice: { ...v.parentChoice, [childId]: linkId } };
      const now = relatives(ix, next, childId).parents;
      const showing = old.some((p) => v.visible.includes(p));
      const visible = v.visible.filter((q) => !old.includes(q) || q === v.center);
      return prune(ix, { ...next, visible: showing ? [...visible, ...now] : visible });
    });
  };
  const center = (id: string) => {
    setQuick(null);
    setSelected(id);
    // An open saved view keeps its own URL; an unsaved view follows its center.
    if (!activeId) syncUrl(`/tree/${encodeURIComponent(id)}`);
    setView((v) => (v ? { ...v, center: id, visible: v.visible.includes(id) ? v.visible : [...v.visible, id] } : v));
    setTimeout(() => scrollToPerson(id), 30);
  };
  const jumpTo = (id: string) => {
    // from search: start from this person if they aren't on screen
    if (view && view.visible.includes(id)) {
      center(id);
      return;
    }
    setPendingStart({ id, announce: true });
  };
  // The URL changed after opening (the shell's global search, a link, back/forward):
  // jump to that person or open that view, as the spec's `jumpRequest` does.
  useEffect(() => {
    if (!initialised.current || !onTreeRoute) return;
    const key = locKey(loc);
    if (!key || key === handledKey.current) return;
    if (loc.view) {
      const sv = saved.views.find((s) => s.id === loc.view);
      if (!sv) return; // wait for saved views to load
      handledKey.current = key;
      if (sv.id !== activeId) openView(sv);
      return;
    }
    if (loc.person) {
      handledKey.current = key;
      if (view?.center !== loc.person || activeId) jumpTo(loc.person);
    }
    // Deliberately keyed on the URL only: state read inside is current at that moment.
  }, [loc, onTreeRoute, saved.views]);
  const resetLayout = () => {
    prevX.current = null;
    setView((v) => (v ? { ...v, pinned: {} } : v));
  };
  const setZoom = (next: number) =>
    setView((v) => (v ? { ...v, zoom: Math.round(Math.min(1.4, Math.max(0.4, next)) * 100) / 100 } : v));

  /* ---------- saved views ---------- */
  const fail = (what: string) => () => setToast({ text: `Couldn't ${what}. Check the server and try again.`, error: true });
  const updateActive = () => {
    if (!active || !view) return;
    saved.update.mutate({ id: active.id, view }, { onSuccess: () => setToast({ text: `Saved "${active.name}"` }), onError: fail('save the view') });
  };
  const saveAs = (name: string) => {
    if (!view) return;
    saved.create.mutate(
      { name: name.trim() || 'Untitled view', view },
      {
        onSuccess: (s) => {
          setActiveId(s.id);
          syncUrl(`/tree/views/${encodeURIComponent(s.id)}`);
          setNaming(null);
          setToast({ text: `Saved "${s.name}"` });
        },
        onError: fail('save the view'),
      },
    );
  };
  const removeView = (id: string) => {
    saved.remove.mutate(id, {
      onSuccess: () => {
        if (id === activeId) {
          setActiveId(null);
          if (view) syncUrl(`/tree/${encodeURIComponent(view.center)}`);
        }
      },
      onError: fail('remove the view'),
    });
  };
  const newCount = (s: SavedView) => newSince(ix, s.view, s.savedAt).size;

  /* ---------- keyboard: the compass ---------- */
  const focusCard = (id: string) => {
    setSelected(id);
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    el?.focus({ preventScroll: false });
  };
  const onCardKey = (e: React.KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (!view) return;
    const dirs: Record<string, Side> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    if (e.key === 'Enter') {
      e.preventDefault();
      center(id);
      return;
    }
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10') || e.key === ' ') {
      e.preventDefault();
      const shell = shellRef.current;
      if (!shell) return;
      const r = e.currentTarget.getBoundingClientRect(), s = shell.getBoundingClientRect();
      setQuick({ id, x: r.right - s.left + 8, y: r.top - s.top });
      return;
    }
    const dir = dirs[e.key];
    if (!dir) return;
    e.preventDefault();
    const r = relatives(ix, view, id), me = target[id];
    if (!me) return;
    let candidates: string[];
    if (dir === 'up') candidates = r.parents;
    else if (dir === 'down') candidates = r.children;
    else
      candidates = Object.keys(target)
        .filter((q) => target[q]!.y === me.y && (dir === 'left' ? target[q]!.x < me.x : target[q]!.x > me.x))
        .sort((a, b) => Math.abs(target[a]!.x - me.x) - Math.abs(target[b]!.x - me.x));
    const onScreen = candidates.filter((q) => target[q]);
    if (onScreen.length) {
      focusCard(onScreen[0]!);
      return;
    }
    if ((dir === 'up' || dir === 'down') && candidates.length) {
      reveal(id, dir);
      setTimeout(() => focusCard(candidates[0]!), 320);
    }
  };

  /* ---------- pointer: pan the canvas, drag a card sideways ---------- */
  const panRef = useRef<{ x: number; y: number; l: number; t: number } | null>(null);
  const onCanvasDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('.x4-card, .x4-quick')) return;
    setQuick(null);
    const el = scrollRef.current;
    if (!el) return;
    panRef.current = { x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onCanvasMove = (e: React.PointerEvent<HTMLElement>) => {
    const p = panRef.current, el = scrollRef.current;
    if (!p || !el) return;
    el.scrollLeft = p.l - (e.clientX - p.x);
    el.scrollTop = p.t - (e.clientY - p.y);
  };
  const onCanvasUp = () => {
    panRef.current = null;
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setZoom(z - Math.sign(e.deltaY) * 0.05);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  const cardDown = (e: React.PointerEvent<HTMLButtonElement>, id: string) => {
    if (e.button !== 0) return;
    const start = { sx: e.clientX, moved: false };
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.sx) / z;
      if (!start.moved && Math.abs(dx) < 6) return;
      start.moved = true;
      setDrag({ id, dx });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (start.moved) {
        const dx = (ev.clientX - start.sx) / z;
        setDrag(null);
        const baseX = target[id]?.x ?? 0;
        setView((v) => (v ? { ...v, pinned: { ...v.pinned, [id]: Math.round(baseX + dx) } } : v));
        suppressClick.current = true;
        setTimeout(() => {
          suppressClick.current = false;
        }, 0);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const openQuick = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    const shell = shellRef.current;
    if (!shell) return;
    const s = shell.getBoundingClientRect();
    setSelected(id);
    setQuick({ id, x: e.clientX - s.left + 6, y: e.clientY - s.top + 6 });
  };

  /* ---------- render ---------- */
  const people = Object.keys(pos).filter((id) => ix.byId[id]);
  const centerP = view ? ix.byId[view.center] : undefined;
  const searchable = useMemo(() => Object.values(ix.byId), [ix]);

  let emptyState: React.ReactNode = null;
  if (!view && !pendingStart) {
    emptyState = !initDone ? null : (
      <div className="x4-empty">
        <span className="x4-empty-t">Start from someone</span>
        <span>Find a person above to grow a research view around them.</span>
      </div>
    );
  } else if (!ready && (data.isLoading || data.isFetching || pendingStart)) {
    emptyState = (
      <div className="x4-empty" role="status">
        Loading the tree…
      </div>
    );
  } else if (data.error && !ready) {
    emptyState = (
      <div className="x4-empty" role="alert">
        <span className="x4-empty-t">The tree couldn't be loaded</span>
        <span>Check that the server is running, then reload the page.</span>
      </div>
    );
  }

  return (
    <div
      className={'x4-shell' + (embedded ? ' is-embedded' : '') + (sheetOpen ? ' is-sheet-open' : '') + (sideHidden ? ' is-side-hidden' : '')}
      ref={shellRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setQuick(null);
          setNaming(null);
          setSheetOpen(false);
        }
      }}
    >
      <header className="x4-top">
        {!embedded && (
          <>
            <Link className="x4-brand" to="/">
              <img src={logoUrl} alt="" width="26" height="26" />
              <span>Otlet</span>
            </Link>
            <span className="x4-divider" />
          </>
        )}
        <button
          type="button"
          className="ib ib-standard x4-wide-only"
          title={sideHidden ? 'Show saved views' : 'Hide saved views'}
          aria-label={sideHidden ? 'Show saved views' : 'Hide saved views'}
          aria-controls="x4-side"
          aria-expanded={!sideHidden}
          onClick={toggleSide}
        >
          <span className="material-symbols-rounded" aria-hidden="true">
            {sideHidden ? 'left_panel_open' : 'left_panel_close'}
          </span>
        </button>
        <div className="x4-title">
          <span className="x4-title-l">{active ? 'Saved view' : 'Unsaved view'}</span>
          <span className="x4-title-n">
            {active ? active.name : centerP ? `Around ${displayName(centerP)}` : 'Tree'}
            {dirty && active && (
              <span className="x4-dirty" title="Changed since saved">
                Edited
              </span>
            )}
          </span>
        </div>
        {!embedded && <TreeSearch people={searchable} onPick={jumpTo} />}
        <div className="x4-top-r">
          <button type="button" className="ib ib-standard x4-phone-only" title="Saved views and notes" aria-label="Saved views and notes" aria-expanded={sheetOpen} onClick={() => setSheetOpen(true)}>
            <span className="material-symbols-rounded" aria-hidden="true">
              bookmarks
            </span>
          </button>
          {canWrite && active && dirty && (
            <Button variant="tonal" size="sm" icon="save" onClick={updateActive} disabled={saved.update.isPending}>
              Update view
            </Button>
          )}
          {canWrite && (
            <Button variant="filled" size="sm" icon="bookmark_add" onClick={() => setNaming('')} disabled={!view}>
              Save as new
            </Button>
          )}
        </div>
      </header>

      <div className="x4-body">
        <div className="x4-sheet-scrim" aria-hidden="true" onClick={() => setSheetOpen(false)} />
        <aside className="x4-side" id="x4-side" aria-label="Saved views">
          <button type="button" className="ib ib-standard x4-phone-only x4-sheet-close" title="Close" aria-label="Close saved views" onClick={() => setSheetOpen(false)}>
            <span className="material-symbols-rounded" aria-hidden="true">
              close
            </span>
          </button>
          <div className="overline x4-side-h">Saved views</div>
          {canWrite && naming !== null && (
            <form
              className="x4-name"
              onSubmit={(e) => {
                e.preventDefault();
                saveAs(naming);
              }}
            >
              <input autoFocus value={naming} placeholder="Name this view" aria-label="Name this view" onChange={(e) => setNaming(e.target.value)} />
              <div className="x4-name-a">
                <Button variant="text" size="sm" onClick={() => setNaming(null)}>
                  Cancel
                </Button>
                <Button variant="filled" size="sm" type="submit" disabled={saved.create.isPending}>
                  Save
                </Button>
              </div>
            </form>
          )}
          <ul className="x4-views">
            {saved.views.map((s) => {
              const n = newCount(s);
              return (
                <li key={s.id} className={'x4-view' + (s.id === activeId ? ' is-active' : '')}>
                  <button type="button" className="x4-view-b" onClick={() => openView(s)}>
                    <span className="x4-view-n">{s.name}</span>
                    <span className="x4-view-m">
                      {displayName(ix.byId[s.view.center]) || '…'} · {s.view.visible.length} people · {ago(s.savedAt)}
                    </span>
                    {n > 0 && (
                      <span className="x4-view-new">
                        <span className="material-symbols-rounded">fiber_new</span>
                        {n} new {n === 1 ? 'relative' : 'relatives'} since saved
                      </span>
                    )}
                  </button>
                  {canWrite && (
                    <button type="button" className="x4-view-x" title={`Remove "${s.name}"`} aria-label={`Remove "${s.name}"`} onClick={() => removeView(s.id)}>
                      <span className="material-symbols-rounded">close</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {!!saved.error && <p className="x4-side-note">Saved views couldn't be loaded from the server.</p>}
          <div className="x4-notes">
            <label className="overline" htmlFor="x4-notes">
              Research notes
            </label>
            <textarea
              id="x4-notes"
              value={view?.notes ?? ''}
              disabled={!view}
              readOnly={!canWrite}
              placeholder="What are you trying to find out?"
              onChange={(e) => {
                const t = e.target.value;
                setView((v) => (v ? { ...v, notes: t } : v));
              }}
            />
          </div>
          <div className="x4-legend" aria-label="Line styles">
            <span>
              <i className="x4-lg x4-lg-birth" />
              Birth
            </span>
            <span>
              <i className="x4-lg x4-lg-adoptive" />
              Adoptive
            </span>
            <span>
              <i className="x4-lg x4-lg-candidate" />
              Candidate
            </span>
          </div>
        </aside>

        <main className="x4-main" ref={scrollRef} onPointerDown={onCanvasDown} onPointerMove={onCanvasMove} onPointerUp={onCanvasUp}>
          {emptyState}
          {ready && view && (
            <div className="x4-sizer" style={{ width: bounds.w * z, height: bounds.h * z }}>
              <div className="x4-canvas" style={{ width: bounds.w, height: bounds.h, transform: `scale(${z})` }}>
                <svg className="x4-svg" width={bounds.w} height={bounds.h} aria-hidden="true">
                  <g transform={`translate(${-bounds.minX} ${-bounds.minY})`}>
                    {edgeList.map((e) =>
                      'cx' in e ? (
                        <circle key={e.key} className="x4-dot" cx={e.cx} cy={e.cy} r="4" />
                      ) : (
                        <path key={e.key} className={'x4-e x4-e-' + e.kind.split(' ').join(' x4-e-')} d={e.d} />
                      ),
                    )}
                  </g>
                </svg>
                {people.map((id) => {
                  const p = ix.byId[id]!, at = pos[id]!, r = relatives(ix, view, id);
                  const loaded = data.complete.has(id);
                  const hid = (ids: string[]) => ids.filter((q) => !view.visible.includes(q) && q !== view.center).length;
                  const anyNew = (ids: string[]) => ids.some(isNew);
                  const sets = (ix.parentLinks[id] ?? []).length;
                  const link = chosenLink(ix, view, id);
                  const sd = handleSides(r, at.x, pos);
                  const sameSide = sd.partners === sd.siblings && r.partners.length > 0 && r.siblings.length > 0;
                  const av = id === view.center ? 'center' : p.sex === 'f' ? 'f' : p.sex === 'm' ? 'm' : 'u';
                  return (
                    <div key={id} className="x4-slot" style={{ left: at.x - V4.W / 2 - bounds.minX, top: at.y - bounds.minY, width: V4.W, height: V4.H }}>
                      <CardButton
                        id={id}
                        className={
                          `x4-card x4-surety-${p.surety || 'medium'}` +
                          (id === view.center ? ' is-center' : '') +
                          (id === selected ? ' is-selected' : '') +
                          (p.unknown ? ' is-unknown' : '') +
                          (drag?.id === id ? ' is-drag' : '') +
                          (id in view.pinned ? ' is-pinned' : '')
                        }
                        // Any click opens the quick view (at the pointer; beside
                        // the card for keyboard activation). A drag that ends on
                        // the card is not a click.
                        onClick={(e) => {
                          if (suppressClick.current) return;
                          if (e.detail === 0) {
                            const shell = shellRef.current;
                            if (!shell) return;
                            const r = e.currentTarget.getBoundingClientRect(), sh = shell.getBoundingClientRect();
                            setSelected(id);
                            setQuick({ id, x: r.right - sh.left + 8, y: r.top - sh.top });
                            return;
                          }
                          openQuick(e, id);
                        }}
                        // Double-click opens the profile (placeholder partners have none).
                        onDoubleClick={() => {
                          if (!p.unknown) navigate(`/people/${id}`);
                        }}
                        onContextMenu={(e) => openQuick(e, id)}
                        onPointerDown={(e) => cardDown(e, id)}
                        onKeyDown={(e) => onCardKey(e, id)}
                        label={`${displayName(p)}, ${displayYears(p)}${id === view.center ? ', center' : ''}`}
                      >
                        <PersonAvatar p={p} variant={av} />
                        <span className="x4-card-t">
                          <span className="x4-card-g">{p.unknown ? 'Unknown' : p.given}</span>
                          <span className="x4-card-s">{p.unknown ? 'partner' : p.surname}</span>
                          <span className="x4-card-y">{displayYears(p)}</span>
                        </span>
                        {(p.hints ?? 0) > 0 && (
                          <span className="x4-hint" title={`${p.hints} record hints`}>
                            <span className="material-symbols-rounded">eco</span>
                            {p.hints}
                          </span>
                        )}
                      </CardButton>
                      {loaded && (
                        <>
                          <Handle
                            side="up"
                            type="parents"
                            total={r.parents.length}
                            hidden={hid(r.parents)}
                            isNew={anyNew(r.parents)}
                            sets={sets}
                            linkKind={link?.kind}
                            onClick={() => reveal(id, 'up')}
                            label={`${hid(r.parents) ? 'Show' : 'Hide'} ${link && link.kind !== 'birth' ? link.kind + ' ' : ''}parents of ${displayName(p)}${
                              sets > 1 ? ` (${sets} parent sets; right-click to choose)` : ''
                            }`}
                          />
                          <Handle
                            side="down"
                            type="children"
                            total={r.children.length}
                            hidden={hid(r.children)}
                            isNew={anyNew(r.children)}
                            onClick={() => reveal(id, 'down')}
                            label={`${hid(r.children) ? 'Show' : 'Hide'} children of ${displayName(p)}`}
                          />
                          <Handle
                            side={sd.siblings}
                            type="siblings"
                            stacked={sameSide}
                            total={r.siblings.length}
                            hidden={hid(r.siblings)}
                            isNew={anyNew(r.siblings)}
                            onClick={() => reveal(id, 'left')}
                            label={`${hid(r.siblings) ? 'Show' : 'Hide'} siblings of ${displayName(p)}`}
                          />
                          <Handle
                            side={sd.partners}
                            type="partners"
                            total={r.partners.length}
                            hidden={hid(r.partners)}
                            isNew={anyNew(r.partners)}
                            onClick={() => reveal(id, 'right')}
                            label={`${hid(r.partners) ? 'Show' : 'Hide'} partners of ${displayName(p)}`}
                          />
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </main>
      </div>

      <div className="x4-tools">
        <button type="button" onClick={() => setZoom(z + 0.1)} title="Zoom in" aria-label="Zoom in">
          <span className="material-symbols-rounded">add</span>
        </button>
        <span className="x4-zoom">{Math.round(z * 100)}%</span>
        <button type="button" onClick={() => setZoom(z - 0.1)} title="Zoom out" aria-label="Zoom out">
          <span className="material-symbols-rounded">remove</span>
        </button>
        <span className="x4-tools-sep" />
        <button type="button" onClick={() => view && scrollToPerson(view.center)} title="Go to center person" aria-label="Go to center person">
          <span className="material-symbols-rounded">my_location</span>
        </button>
        <button type="button" onClick={resetLayout} title="Tidy layout (clears moved cards)" aria-label="Tidy layout">
          <span className="material-symbols-rounded">auto_fix</span>
        </button>
      </div>
      <div className="x4-help">
        <span>
          <kbd>Click</kbd>Quick view
        </span>
        <span>
          <kbd>Double-click</kbd>Open profile
        </span>
        <span>
          <kbd>Arrows</kbd>Move up, down, left, right
        </span>
        <span>
          <kbd>Drag</kbd>Pan or nudge a card
        </span>
      </div>

      {quick && view && ix.byId[quick.id] && (
        <QuickView
          ix={ix}
          view={view}
          id={quick.id}
          at={quick}
          shellRef={shellRef}
          isCenter={quick.id === view.center}
          onClose={() => setQuick(null)}
          onCenter={() => center(quick.id)}
          onChoose={(linkId) => chooseParents(quick.id, linkId)}
          onReveal={(dir) => reveal(quick.id, dir)}
        />
      )}
      {toast && (
        <div className="toast x4-toast" role={toast.error ? 'alert' : 'status'}>
          <span className="material-symbols-rounded toast-icon">{toast.error ? 'error' : 'check'}</span>
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}

/**
 * A person's card button with its branch marker: an outline (dashed for new,
 * solid for changed; no chip) and the phrase at the end of its label ("…,
 * new on this branch"). It reads the status map itself, so a change to the map
 * re-renders the cards' buttons, not the whole explorer and its layout.
 */
function CardButton({ id, className, label, children, ...rest }: { id: string; className: string; label: string; children: ReactNode } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'id' | 'className' | 'children' | 'aria-label' | 'type'>) {
  const mark = useTreeMarker(id);
  const cls = mark ? (mark.status === 'added' ? ' is-branch-new' : ' is-branch-changed') : '';
  return (
    <button type="button" data-id={id} className={className + cls} aria-label={mark ? `${label}, ${phraseInLabel(mark.phrase)}` : label} {...rest}>
      {children}
    </button>
  );
}

export default TreeExplorer;
