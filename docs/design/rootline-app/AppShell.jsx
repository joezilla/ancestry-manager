/* global React, TreeExplorerV4, SourceLibrary, V4_PEOPLE */
/* ============================================================
   Rootline · App shell
   One header for the whole app: brand, section tabs, global search,
   share, notifications and the user. The left column belongs to each
   screen (saved views on Tree, the library on Sources).
   ============================================================ */
const { useState: uSh, useEffect: uEh, useRef: uRh, useMemo: uMh } = React;

const SHELL_SECTIONS = [
  { id: "tree",          label: "Tree",          icon: "account_tree" },
  { id: "sources",       label: "Sources",       icon: "collections_bookmark" },
  { id: "timeline",      label: "Timeline",      icon: "timeline" },
  { id: "places",        label: "Places",        icon: "map" },
  { id: "collaborators", label: "Collaborators", icon: "groups" },
];
const SHELL_LATER = {
  timeline: { title: "Timeline", body: "Every dated event for the people in view, from baptisms to burials, with conflicts marked where two sources disagree." },
  places: { title: "Places and migration", body: "Where people lived and moved, from parish to parish and across the Atlantic, with historical place names kept beside modern ones." },
  collaborators: { title: "Collaborators", body: "Who can see and edit this research, what they changed, and their notes on shared questions." },
};
const shellHash = () => { const h = (location.hash || "").slice(1); return SHELL_SECTIONS.some(s => s.id === h) ? h : "tree"; };

function GlobalSearch({ people, onPerson, onSources }) {
  const [q, setQ] = uSh("");
  const [open, setOpen] = uSh(false);
  const [active, setActive] = uSh(0);
  const ref = uRh(null);
  const t = q.trim().toLowerCase();
  const hits = t.length < 2 ? [] : people.filter(p => !p.unknown &&
    `${p.given} ${p.surname} ${p.maiden || ""} ${p.birth || ""} ${p.birthPlace || ""}`.toLowerCase().includes(t)).slice(0, 5);
  const options = t.length < 2 ? [] : [...hits.map(p => ({ kind: "person", p })), { kind: "sources" }];
  const pick = (o) => {
    if (!o) return;
    if (o.kind === "person") onPerson(o.p.id); else onSources(q.trim());
    setQ(""); setOpen(false); ref.current?.blur();
  };
  uEh(() => { // ⌘K / Ctrl+K focuses search
    const onKey = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ref.current?.focus(); } };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="sh-search" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <span className="material-symbols-rounded">search</span>
      <input ref={ref} value={q} placeholder="Search people and sources" aria-label="Search people and sources"
        role="combobox" aria-expanded={open && options.length > 0} aria-controls="sh-search-list"
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(options.length - 1, a + 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
          if (e.key === "Enter") { e.preventDefault(); pick(options[active]); }
          if (e.key === "Escape") { setOpen(false); e.currentTarget.blur(); }
        }}/>
      <kbd>⌘K</kbd>
      {open && options.length > 0 && (
        <div className="sh-search-list" id="sh-search-list" role="listbox">
          {hits.length > 0 && <div className="sh-search-g">People</div>}
          {options.map((o, i) => o.kind === "person" ? (
            <button key={o.p.id} type="button" role="option" aria-selected={i === active} className={"sh-opt" + (i === active ? " is-on" : "")}
              onMouseEnter={() => setActive(i)} onClick={() => pick(o)}>
              <span className="material-symbols-rounded">person</span>
              <span>{o.p.given} {o.p.surname}</span>
              <span className="sh-opt-m mono">{o.p.birth ?? "?"} – {o.p.death || "living"}</span>
            </button>
          ) : (
            <React.Fragment key="src">
              <div className="sh-search-g">Sources</div>
              <button type="button" role="option" aria-selected={i === active} className={"sh-opt" + (i === active ? " is-on" : "")}
                onMouseEnter={() => setActive(i)} onClick={() => pick(o)}>
                <span className="material-symbols-rounded">manage_search</span>
                <span>Search source readings for “{q.trim()}”</span>
                <span className="sh-opt-m">spelling variants included</span>
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

function AppShell() {
  const [section, setSection] = uSh(shellHash);
  const [treeJump, setTreeJump] = uSh(null);     // { id, n }
  const [srcSearch, setSrcSearch] = uSh(null);   // { q, n }
  const [visited, setVisited] = uSh(() => new Set([shellHash()]));
  uEh(() => {
    const onHash = () => { const s = shellHash(); setSection(s); setVisited(v => new Set(v).add(s)); };
    window.addEventListener("hashchange", onHash); return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const goTo = (s) => { setSection(s); setVisited(v => new Set(v).add(s)); if (location.hash !== "#" + s) location.hash = s; };
  const tabsRef = uRh(null);
  const onTabsKey = (e) => {
    const i = SHELL_SECTIONS.findIndex(s => s.id === section);
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = SHELL_SECTIONS[(i + d + SHELL_SECTIONS.length) % SHELL_SECTIONS.length];
    goTo(next.id); setTimeout(() => tabsRef.current?.querySelector(`[data-s="${next.id}"]`)?.focus(), 0);
  };
  const later = SHELL_LATER[section];
  return (
    <div className="sh-app">
      <header className="sh-top">
        <a className="sh-brand" href="#tree" onClick={() => goTo("tree")}>
          <img src="../../assets/logo-mark.svg" alt="" width="26" height="26"/><span>Rootline</span>
        </a>
        <button type="button" className="sh-tree" title="Switch family tree">
          <span className="sh-tree-l">Family research</span>
          <span className="material-symbols-rounded">unfold_more</span>
        </button>
        <nav className="sh-tabs" role="tablist" aria-label="Sections" ref={tabsRef} onKeyDown={onTabsKey}>
          {SHELL_SECTIONS.map(s => (
            <a key={s.id} href={"#" + s.id} data-s={s.id} role="tab" aria-selected={s.id === section} tabIndex={s.id === section ? 0 : -1}
              className={"sh-tab" + (s.id === section ? " is-on" : "")}
              onClick={(e) => { e.preventDefault(); goTo(s.id); }}>
              <span className="material-symbols-rounded">{s.icon}</span>{s.label}
            </a>
          ))}
        </nav>
        <GlobalSearch people={window.V4_PEOPLE || []}
          onPerson={(id) => { setTreeJump({ id, n: Date.now() }); goTo("tree"); }}
          onSources={(q) => { setSrcSearch({ q, n: Date.now() }); goTo("sources"); }}/>
        <div className="sh-actions">
          <IconButton icon="ios_share" title="Share"/>
          <IconButton icon="notifications" title="Notifications"/>
          <span className="av av-sm av-amber" title="Joe Toppe" aria-label="Signed in as Joe Toppe">JT</span>
        </div>
      </header>
      <div className="sh-body">
        {/* Screens stay mounted once visited, so switching tabs keeps your place. */}
        {visited.has("tree") && <section className="sh-screen" hidden={section !== "tree"} aria-label="Tree"><TreeExplorerV4 embedded jumpRequest={treeJump}/></section>}
        {visited.has("sources") && <section className="sh-screen" hidden={section !== "sources"} aria-label="Sources"><SourceLibrary embedded searchRequest={srcSearch}/></section>}
        {later && (
          <section className="sh-screen sh-later" aria-label={later.title}>
            <div className="sh-later-c">
              <span className="material-symbols-rounded">{SHELL_SECTIONS.find(s => s.id === section).icon}</span>
              <h1>{later.title}</h1>
              <p>{later.body}</p>
              <p className="sh-muted">Not part of this prototype yet.</p>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

Object.assign(window, { AppShell });
