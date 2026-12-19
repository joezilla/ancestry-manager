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
 * Keyboard: ⌘K / Ctrl+K focuses the box from anywhere; ↑ ↓ move through the
 * options; Enter picks (or picks the first person as soon as results arrive).
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { searchEntities } from '../api/search';
import { useSearchKeyboard } from '../features/search/use-search-keyboard';

interface PersonHit {
  id: string;
  name: string;
}
type Option = { kind: 'person'; p: PersonHit } | { kind: 'all' };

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
  const term = q.trim();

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
  const options: Option[] = term.length < 2 ? [] : [...people.map((p) => ({ kind: 'person' as const, p })), { kind: 'all' as const }];
  const activeIdx = Math.min(active, Math.max(0, options.length - 1));
  const shown = open && options.length > 0;

  const pick = (o: Option | undefined) => {
    if (!o) return;
    if (o.kind === 'person') navigate(`/tree/${encodeURIComponent(o.p.id)}`);
    else navigate(`/search?q=${encodeURIComponent(term)}`);
    setQ('');
    setOpen(false);
    setActive(0);
    setPickWhenReady(false);
    inputRef.current?.blur();
  };
  // Enter before people arrived: take the first person once they do, else search everything.
  useEffect(() => {
    if (!pickWhenReady || !settled) return;
    pick(options[0]);
  });

  return (
    <div
      className="sh-search"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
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
            if (settled || activeIdx > 0) pick(options[activeIdx]);
            else if (term.length >= 2) setPickWhenReady(true);
          } else if (e.key === 'Escape') {
            setOpen(false);
            e.currentTarget.blur();
          }
        }}
      />
      <kbd aria-hidden="true">⌘K</kbd>
      {shown && (
        // mousedown is prevented so the input keeps focus and its blur doesn't
        // close the list before the click lands (Safari/Firefox don't focus buttons).
        <div className="sh-search-list" id="sh-search-list" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {people.length > 0 && <div className="sh-search-g">People</div>}
          {options.map((o, i) =>
            o.kind === 'person' ? (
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
              </button>
            ) : (
              <div key="all" role="presentation">
                <div className="sh-search-g">{settled && people.length === 0 ? 'No people found' : 'Everything'}</div>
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
  );
}
