/* global React, PERSON, FACTS, SOURCES, RELATIONS */
const { useState, useMemo, useEffect } = React;

/* ============================================================
   1. IDENTITY HEADER — light, document-like, photo-anchored
   ============================================================ */
function IdentityHeader({ person }) {
  return (
    <header className="pp-header">
      <div className="pp-header-inner">
        <div className="pp-portrait">
          <Avatar initials={person.initials} size="xl" tone={person.portraitTone}/>
          <button className="pp-portrait-edit" title="Replace photo">
            <span className="material-symbols-rounded">photo_camera</span>
          </button>
        </div>

        <div className="pp-identity">
          <div className="pp-relkicker">
            Your <em>{person.rel}</em>
            <button className="pp-iconedit" title="Edit relationship"><span className="material-symbols-rounded">edit</span></button>
          </div>

          <h1 className="pp-name">
            <span className="pp-given">{person.given}</span>{" "}
            <span className="pp-surname">{person.surname}</span>
            {person.maiden && <span className="pp-maiden">(née {person.maiden})</span>}
            <button className="pp-fav" aria-pressed={person.favorited} title="Favorite">
              <span className="material-symbols-rounded" style={{ fontVariationSettings: person.favorited ? "'FILL' 1" : "'FILL' 0" }}>star</span>
            </button>
          </h1>

          <div className="pp-vitals">
            <div className="pp-vital">
              <span className="pp-vital-lbl">Born</span>
              <span className="pp-vital-date">{person.birth.date}</span>
              <span className="pp-vital-place">{person.birth.place}</span>
            </div>
            <div className="pp-vital-sep" aria-hidden="true"/>
            <div className="pp-vital">
              <span className="pp-vital-lbl">Died</span>
              <span className="pp-vital-date">{person.death.date}</span>
              <span className="pp-vital-place">{person.death.place} · age {person.ageAtDeath}</span>
            </div>
          </div>

          <div className="pp-badges">
            {person.verified && (
              <span className="pp-badge pp-badge-verified">
                <span className="material-symbols-rounded">verified</span>Verified · 9 sources
              </span>
            )}
            <span className="pp-badge pp-badge-plain">
              <span className="material-symbols-rounded">groups</span>3 collaborators
            </span>
            <span className="pp-badge pp-badge-plain">
              <span className="material-symbols-rounded">history</span>Updated 4 days ago
            </span>
          </div>
        </div>

        <div className="pp-header-actions">
          <IconButton icon="share" title="Share"/>
          <IconButton icon="print" title="Print"/>
          <IconButton icon="more_vert" title="More"/>
          <Button variant="filled" icon="edit">Edit profile</Button>
        </div>
      </div>
    </header>
  );
}

/* ============================================================
   2. LIFE-ARC STRIP — decade band above timeline
   ============================================================ */
function LifeArc({ facts, person }) {
  const start = parseInt(person.birth.date.slice(-4), 10);
  const end = parseInt(person.death.date.slice(-4), 10);
  const span = end - start;
  const decades = useMemo(() => {
    const out = [];
    const firstDecade = Math.floor(start / 10) * 10;
    for (let d = firstDecade; d <= end; d += 10) out.push(d);
    return out;
  }, [start, end]);

  return (
    <div className="pp-arc">
      <div className="pp-arc-bar">
        {decades.map((d) => {
          const left = ((d - start) / span) * 100;
          return <div key={d} className="pp-arc-tick" style={{ left: `${Math.max(0, left)}%` }}>
            <span className="pp-arc-tick-lbl">{d}s</span>
          </div>;
        })}
        {facts.filter(f => f.owned).map((f) => {
          const left = ((f.year - start) / span) * 100;
          return <span key={f.id} className={`pp-arc-dot pp-arc-dot-${markerTone(f.type)}`} style={{ left: `${left}%` }} title={`${f.year} · ${f.type}`}/>;
        })}
        <div className="pp-arc-life"/>
      </div>
      <div className="pp-arc-meta">
        <span>{start}</span>
        <span className="pp-arc-years">{span} years</span>
        <span>{end}</span>
      </div>
    </div>
  );
}

function markerTone(type) {
  if (type === "Birth" || type === "Baptism") return "birth";
  if (type === "Death") return "death";
  if (type === "Marriage") return "marriage";
  if (type === "Emigration") return "move";
  if (type.startsWith("Residence")) return "residence";
  return "other";
}
function factIcon(type) {
  if (type === "Birth") return "child_care";
  if (type === "Baptism") return "water_drop";
  if (type === "Marriage") return "favorite";
  if (type === "Death") return "local_florist";
  if (type === "Emigration") return "directions_boat";
  if (type.startsWith("Residence")) return "home";
  if (type.startsWith("Birth of")) return "stroller";
  if (type.startsWith("Death of")) return "auto_awesome";
  return "fiber_manual_record";
}

/* ============================================================
   3. TIMELINE — fact cards in year gutter
   ============================================================ */
function Timeline({ facts, hoveredSource, hoverFact, hideFamily }) {
  const visible = facts.filter(f => !hideFamily || f.owned);
  return (
    <div className="pp-timeline">
      <div className="pp-rail" aria-hidden="true"/>
      {visible.map((f, i) => {
        const linked = hoveredSource ? hoveredSource.linked.includes(f.id) : false;
        const dimmed = hoveredSource && !linked;
        return (
          <article
            key={f.id}
            className={
              "pp-fact " +
              (f.owned ? "is-owned " : "is-derived ") +
              (linked ? "is-linked " : "") +
              (dimmed ? "is-dimmed" : "")
            }
            onMouseEnter={() => hoverFact?.(f)}
            onMouseLeave={() => hoverFact?.(null)}
            data-fact-id={f.id}
          >
            <div className="pp-fact-gutter">
              <span className="pp-fact-year">{f.year}</span>
              <span className="pp-fact-age">age {f.age}</span>
              <span className={`pp-fact-node pp-fact-node-${markerTone(f.type)}`}/>
            </div>
            <div className="pp-fact-body">
              <div className="pp-fact-head">
                <span className="pp-fact-type">
                  <span className="material-symbols-rounded">{factIcon(f.type)}</span>
                  {f.type}
                </span>
                {!f.owned && <span className="pp-fact-tag">Family event</span>}
              </div>
              <div className="pp-fact-value">{f.value}</div>
              {f.loc && <div className="pp-fact-loc"><span className="material-symbols-rounded">location_on</span>{f.loc}</div>}
              <div className="pp-fact-foot">
                {f.sources.length > 0 ? (
                  <button className="pp-fact-sources">
                    <span className="material-symbols-rounded">attachment</span>
                    {f.sources.length} source{f.sources.length !== 1 ? "s" : ""}
                  </button>
                ) : (
                  <span className="pp-fact-nosrc">No source attached</span>
                )}
                {f.gated && (
                  <button className="pp-fact-explore">
                    <span className="material-symbols-rounded">lock</span>
                    Explore voyage
                  </button>
                )}
                <button className="pp-fact-edit" title="Edit"><span className="material-symbols-rounded">edit</span></button>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

/* ============================================================
   4. SOURCES COLUMN
   ============================================================ */
function SourcesColumn({ sources, onHoverSource, hoveredFact }) {
  return (
    <div className="pp-sources">
      {sources.map((s) => {
        const linked = hoveredFact ? s.linked.includes(hoveredFact.id) : false;
        const dimmed = hoveredFact && !linked;
        return (
          <article
            key={s.id}
            className={"pp-source " + (linked ? "is-linked " : "") + (dimmed ? "is-dimmed" : "")}
            onMouseEnter={() => onHoverSource?.(s)}
            onMouseLeave={() => onHoverSource?.(null)}
          >
            <div className={`pp-source-thumb pp-thumb-${s.thumb}`} aria-hidden="true">
              <span className="material-symbols-rounded">{
                s.thumb === "marriage" ? "favorite" :
                s.thumb === "census"   ? "table_view" :
                s.thumb === "parish"   ? "menu_book" :
                s.thumb === "ship"     ? "directions_boat" :
                "local_florist"
              }</span>
            </div>
            <div className="pp-source-body">
              <div className="pp-source-title">{s.title}</div>
              <div className="pp-source-coll">{s.collection}</div>
              <div className="pp-source-links">
                <span className="material-symbols-rounded">link</span>
                Cites {s.linked.length} fact{s.linked.length !== 1 ? "s" : ""}
              </div>
            </div>
          </article>
        );
      })}

      <button className="pp-dashed">
        <span className="material-symbols-rounded">search</span>
        Search Rootline records
      </button>
      <button className="pp-dashed">
        <span className="material-symbols-rounded">upload_file</span>
        Add source
      </button>
      <button className="pp-dashed">
        <span className="material-symbols-rounded">link</span>
        Add web link
      </button>
    </div>
  );
}

/* ============================================================
   5. RELATIONSHIPS COLUMN
   ============================================================ */
function RelCard({ person, indent }) {
  return (
    <button className={"pp-relcard" + (indent ? " is-indent" : "")}>
      <Avatar initials={person.initials} size="sm" tone={person.tone}/>
      <span className="pp-relcard-body">
        <span className="pp-relcard-name">
          <span className="pp-relcard-given">{person.given}</span>{" "}
          <span className="pp-relcard-surname">{person.surname}</span>
        </span>
        <span className="pp-relcard-dates">{person.dates}</span>
      </span>
      <span className="material-symbols-rounded pp-relcard-chev">chevron_right</span>
    </button>
  );
}

function RelationshipsColumn({ rel }) {
  const [openSibs, setOpenSibs] = useState(true);
  return (
    <div className="pp-relationships">
      <section className="pp-relgroup">
        <header className="pp-relgroup-head">
          <h3>Parents</h3>
        </header>
        {rel.parents.map((p) => <RelCard key={p.id} person={p}/>)}
        <button className="pp-dashed pp-dashed-sm">
          <span className="material-symbols-rounded">add</span>Add parent
        </button>
      </section>

      <section className="pp-relgroup">
        <header className="pp-relgroup-head">
          <button className="pp-relgroup-toggle" onClick={() => setOpenSibs(!openSibs)}>
            <span className="material-symbols-rounded" style={{ transform: openSibs ? "rotate(90deg)" : "none" }}>chevron_right</span>
          </button>
          <h3>Siblings <span className="pp-relgroup-count">{rel.siblings.length}</span></h3>
        </header>
        {openSibs && rel.siblings.map((p) => <RelCard key={p.id} person={p}/>)}
      </section>

      <section className="pp-relgroup">
        <header className="pp-relgroup-head">
          <h3>Spouse &amp; children</h3>
        </header>
        <RelCard person={rel.union.spouse}/>
        <div className="pp-relgroup-children">
          {rel.union.children.map((c) => <RelCard key={c.id} person={c} indent/>)}
        </div>
        <button className="pp-dashed pp-dashed-sm">
          <span className="material-symbols-rounded">add</span>Add child
        </button>
      </section>
    </div>
  );
}

/* ============================================================
   6. TAB BAR + COLUMN HEADERS
   ============================================================ */
function TabBar({ active, onChange }) {
  const tabs = [
    { id: "facts",   label: "Facts" },
    { id: "hints",   label: "Hints", count: 1 },
    { id: "gallery", label: "Gallery" },
    { id: "story",   label: "Life story" },
    { id: "explore", label: "Explore", locked: true },
  ];
  return (
    <nav className="pp-tabs">
      {tabs.map((t) => (
        <button
          key={t.id}
          className={"pp-tab" + (active === t.id ? " is-active" : "")}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.count != null && <span className="pp-tab-count">{t.count}</span>}
          {t.locked && <span className="material-symbols-rounded pp-tab-lock">lock</span>}
        </button>
      ))}
    </nav>
  );
}

function ColumnHead({ title, count, action }) {
  return (
    <header className="pp-col-head">
      <h2>{title}{count != null && <span className="pp-col-count">{count}</span>}</h2>
      <div className="pp-col-action">{action}</div>
    </header>
  );
}

Object.assign(window, {
  IdentityHeader, LifeArc, Timeline, SourcesColumn, RelationshipsColumn,
  TabBar, ColumnHead,
});
