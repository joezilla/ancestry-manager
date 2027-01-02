/**
 * The shell's global search (APP_SHELL.md "Global search").
 *
 * Up to five people; picking one opens Tree centered on them (`/tree/:personId`).
 * A last option searches everything for the text. Until the Sources library
 * exists (build step 3), that option opens the existing full-text search page;
 * it becomes "Search source readings for …" then.
 *
 * People come from the server's full-text search (the whole tree is never in
 * the browser). Spelling-variant matching for people arrives with the server
 * normalizer (PLAN.md step 1b).
 *
 * With nothing typed, the open box offers your saved searches, the records you
 * edited last, and Categories: the quick access the old sidebars and the
 * Dashboard gave (APP_SHELL.md: quick filters and recent people move into the
 * screens where they apply).
 *
 * Keyboard: ⌘K / Ctrl+K focuses the box from anywhere; ↑ ↓ move through the
 * options; Enter picks (or picks the first person as soon as results arrive).
 *
 * Narrow screens (below `md`, Otlet 2.0): the box collapses to a
 * search icon; tapping it opens the box across the header, with a close
 * button. Escape or picking an option collapses it again.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '../ui/useAppNavigate';
import { useQuery } from '@tanstack/react-query';
import { searchEntities } from '../api/search';
import { listSmartGroups } from '../api/smart-groups';
import { getRecentEdits } from '../api/entities';
import { routeForEntity } from '../features/search/entity-route';
import { useSearchKeyboard } from '../features/search/use-search-keyboard';
import { ChangeMark } from '../ui/ChangeMark';

interface PersonHit {
  id: string;
  name: string;
}
type Option =
  | { kind: 'person'; p: PersonHit }
  | { kind: 'all' }
  | {
      kind: 'link';
      key: string;
      group: string;
      label: string;
      to: string;
      icon: string;
      meta?: string;
      /** The record the option opens (its branch marker shows). */
      record?: string;
    };

const TYPE_ICON: Record<string, string> = {
  person: 'person',
  source: 'description',
  artifact: 'inventory_2',
  place: 'location_on',
  event: 'event',
  attachment: 'attach_file',
};

/** What the open box offers before you type: saved searches, recent edits, categories. */
function useQuickLinks(enabled: boolean): Option[] {
  const groups = useQuery({
    queryKey: ['smart-groups', 'list', { limit: 5 }],
    queryFn: async ({ signal }) => (await listSmartGroups({ limit: 5 }, { signal })).data,
    enabled,
    staleTime: 30_000,
  });
  const recent = useQuery({
    queryKey: ['recent-edits', 'shell'],
    queryFn: async () => (await getRecentEdits(12)).data,
    enabled,
    staleTime: 30_000,
  });
  const out: Option[] = [];
  for (const g of groups.data?.rows ?? []) {
    out.push({
      kind: 'link',
      key: g.id,
      group: 'Saved searches',
      label: g.name,
      to: `/smart-groups/${encodeURIComponent(g.id)}`,
      icon: 'filter_alt',
    });
  }
  for (const r of (recent.data?.rows ?? []).filter((x) => routeForEntity(x.id)).slice(0, 5)) {
    out.push({
      kind: 'link',
      key: r.id,
      group: 'Recently edited',
      // only people are stored "Surname, Given"; other titles may contain commas
      label: r.display_name
        ? r.type === 'person'
          ? givenFirst(r.display_name)
          : r.display_name
        : r.id,
      to: routeForEntity(r.id)!,
      icon: TYPE_ICON[r.type] ?? 'description',
      meta: r.type,
      record: r.id,
    });
  }
  out.push({
    kind: 'link',
    key: 'all-groups',
    group: 'Browse',
    label: 'All saved searches',
    to: '/smart-groups',
    icon: 'filter_alt',
  });
  out.push({
    kind: 'link',
    key: 'categories',
    group: 'Browse',
    label: 'Categories',
    to: '/categories',
    icon: 'sell',
  });
  return out;
}

/** "Walsh, Patrick (1832–1908)" -> "Patrick Walsh". */
export function givenFirst(displayName: string): string {
  const name = displayName.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const i = name.indexOf(',');
  return i > 0 ? `${name.slice(i + 1).trim()} ${name.slice(0, i).trim()}`.trim() : name;
}

export function ShellSearch() {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  useSearchKeyboard(inputRef);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [result, setResult] = useState<{ term: string; people: PersonHit[] } | null>(null);
  const [pickWhenReady, setPickWhenReady] = useState(false);
  /** Narrow screens: the box is open across the header (CSS hides it otherwise). */
  const [expanded, setExpanded] = useState(false);
  const term = q.trim();
  const expand = () => {
    setExpanded(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  useEffect(() => {
    if (term.length < 2) {
      setResult(null);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      searchEntities({ text: term, limit: 20 }, { signal: ctl.signal })
        .then((r) =>
          setResult({
            term,
            people: r.data.hits
              .filter((h) => h.type === 'person')
              .slice(0, 5)
              .map((h) => ({ id: h.id, name: givenFirst(h.displayName ?? h.id) })),
          }),
        )
        .catch(() => setResult({ term, people: [] }));
    }, 150);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [term]);

  const people = result && result.term === term ? result.people : [];
  const settled = term.length >= 2 && result?.term === term;
  const quick = useQuickLinks(open && term.length === 0);
  const options: Option[] =
    term.length === 0
      ? quick
      : term.length < 2
        ? []
        : [...people.map((p) => ({ kind: 'person' as const, p })), { kind: 'all' as const }];
  const activeIdx = Math.min(active, Math.max(0, options.length - 1));
  const shown = open && options.length > 0;

  const pick = (o: Option | undefined) => {
    if (!o) return;
    if (o.kind === 'person') navigate(`/tree/${encodeURIComponent(o.p.id)}`);
    else if (o.kind === 'link') navigate(o.to);
    else navigate(`/search?q=${encodeURIComponent(term)}`);
    setQ('');
    setOpen(false);
    setActive(0);
    setPickWhenReady(false);
    setExpanded(false);
    inputRef.current?.blur();
  };
  // Enter before people arrived: take the first person once they do, else search everything.
  useEffect(() => {
    if (!pickWhenReady || !settled) return;
    pick(options[0]);
  });

  return (
    <>
      <button
        type="button"
        className="sh-search-btn ib ib-standard"
        aria-label="Search"
        title="Search"
        aria-expanded={expanded}
        onClick={expand}
      >
        <span className="material-symbols-rounded" aria-hidden="true">
          search
        </span>
      </button>
      <div
        className={'sh-search' + (expanded ? ' is-expanded' : '')}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setOpen(false);
            if (!q) setExpanded(false);
          }
        }}
      >
        <span className="material-symbols-rounded" aria-hidden="true">
          search
        </span>
        <input
          ref={inputRef}
          value={q}
          placeholder="Search people and sources"
          aria-label="Search people and sources"
          role="combobox"
          aria-expanded={shown}
          aria-controls="sh-search-list"
          aria-autocomplete="list"
          {...(shown ? { 'aria-activedescendant': `sh-opt-${activeIdx}` } : {})}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setActive(0);
            setPickWhenReady(false);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && options.length) {
              e.preventDefault();
              setOpen(true);
              setActive(Math.min(options.length - 1, activeIdx + 1));
            } else if (e.key === 'ArrowUp' && options.length) {
              e.preventDefault();
              setActive(Math.max(0, activeIdx - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (term.length === 0 || settled || activeIdx > 0) pick(options[activeIdx]);
              else if (term.length >= 2) setPickWhenReady(true);
            } else if (e.key === 'Escape') {
              setOpen(false);
              setExpanded(false);
              e.currentTarget.blur();
            }
          }}
        />
        <kbd aria-hidden="true">⌘K</kbd>
        <button
          type="button"
          className="sh-search-close ib ib-standard"
          aria-label="Close search"
          title="Close search"
          onClick={() => {
            setQ('');
            setOpen(false);
            setExpanded(false);
          }}
        >
          <span className="material-symbols-rounded" aria-hidden="true">
            close
          </span>
        </button>
        {shown && (
          // mousedown is prevented so the input keeps focus and its blur doesn't
          // close the list before the click lands (Safari/Firefox don't focus buttons).
          <div
            className="sh-search-list"
            id="sh-search-list"
            role="listbox"
            onMouseDown={(e) => e.preventDefault()}
          >
            {people.length > 0 && <div className="sh-search-g">People</div>}
            {options.map((o, i) =>
              o.kind === 'link' ? (
                <div key={o.key} role="presentation">
                  {(i === 0 || (options[i - 1] as { group?: string }).group !== o.group) && (
                    <div className="sh-search-g">{o.group}</div>
                  )}
                  <button
                    id={`sh-opt-${i}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === activeIdx}
                    className={'sh-opt' + (i === activeIdx ? ' is-on' : '')}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(o)}
                  >
                    <span className="material-symbols-rounded" aria-hidden="true">
                      {o.icon}
                    </span>
                    <span>{o.label}</span>
                    {o.meta && <span className="sh-opt-m">{o.meta}</span>}
                    {o.record && (
                      <span className="sh-opt-mark">
                        <ChangeMark id={o.record} iconOnly inRow testId={`search-change-mark-${o.record}`} />
                      </span>
                    )}
                  </button>
                </div>
              ) : o.kind === 'person' ? (
                <button
                  key={o.p.id}
                  id={`sh-opt-${i}`}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === activeIdx}
                  className={'sh-opt' + (i === activeIdx ? ' is-on' : '')}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(o)}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">
                    person
                  </span>
                  <span>{o.p.name}</span>
                  <span className="sh-opt-mark">
                    <ChangeMark id={o.p.id} iconOnly inRow testId={`search-change-mark-${o.p.id}`} />
                  </span>
                </button>
              ) : (
                <div key="all" role="presentation">
                  <div className="sh-search-g">
                    {settled && people.length === 0 ? 'No people found' : 'Everything'}
                  </div>
                  <button
                    id={`sh-opt-${i}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === activeIdx}
                    className={'sh-opt' + (i === activeIdx ? ' is-on' : '')}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(o)}
                  >
                    <span className="material-symbols-rounded" aria-hidden="true">
                      manage_search
                    </span>
                    <span>Search all records for “{term}”</span>
                  </button>
                </div>
              ),
            )}
          </div>
        )}
      </div>
    </>
  );
}
