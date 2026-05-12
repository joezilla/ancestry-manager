/* global React */
const { useState, useRef, useEffect } = React;

/* ============================================================
   TREE DATA — Walsh / O'Sullivan / Kelleher family
   Cards are pre-positioned on a 1700×900 logical canvas.
   ============================================================ */

const PEOPLE = [
  // ----- Row 1 · Great-grandparents (gen +3) -----
  { id: "ggm-pw",  given: "Patrick",   surname: "Walsh",      birth: 1832, death: 1908, sex: "m", hints: 1, x:  100, y:  40 },
  { id: "ggf-mq",  given: "Mary",      surname: "Quirke",     birth: 1836, death: 1898, sex: "f", x:  220, y:  40 },
  { id: "ggm-jd",  given: "John",      surname: "O'Donovan",  birth: 1840, death: 1912, sex: "m", hints: 2, x:  430, y:  40 },
  { id: "ggm-cf",  given: "Catherine", surname: "Fitzgerald", birth: 1844, death: 1903, sex: "f", x:  550, y:  40 },
  { id: "ggm-mk",  given: "Michael",   surname: "Kelleher",   birth: 1828, death: 1894, sex: "m", x:  890, y:  40 },
  { id: "ggm-ah",  given: "Anne",      surname: "Hurley",     birth: 1832, death: 1910, sex: "f", hints: 1, x: 1010, y:  40 },
  { id: "ggm-tm",  given: "Thomas",    surname: "Murphy",     birth: 1836, death: 1899, sex: "m", x: 1220, y:  40 },
  { id: "ggm-em",  given: "Ellen",     surname: "McCarthy",   birth: 1840, death: 1905, sex: "f", x: 1340, y:  40 },

  // ----- Row 2 · Grandparents (gen +2) -----
  { id: "gp-dw",  given: "Daniel",   surname: "Walsh",     birth: 1862, death: 1939, sex: "m", photo: true, hints: 3, x:  280, y: 320 },
  { id: "gp-bo",  given: "Brigid",   surname: "O'Donovan", birth: 1868, death: 1941, sex: "f", photo: true,           x:  400, y: 320 },
  { id: "gp-jk",  given: "John",     surname: "Kelleher",  birth: 1859, death: 1928, sex: "m", photo: true, hints: 1, x:  945, y: 320 },
  { id: "gp-mm",  given: "Margaret", surname: "Murphy",    birth: 1864, death: 1933, sex: "f", photo: true,           x: 1065, y: 320 },

  // ----- Row 3 · Margaret + James + siblings (gen +1) -----
  { id: "s-tw",  given: "Thomas",   surname: "Walsh",    birth: 1896, death: 1962, sex: "m",            x:   80, y: 600 },
  { id: "s-mw",  given: "Mary",     surname: "Walsh",    birth: 1898, death: 1979, sex: "f",            x:  200, y: 600 },
  { id: "p-mo",  given: "Margaret", surname: "O'Sullivan", birth: 1894, death: 1972, sex: "f", photo: true, hints: 2, x:  490, y: 600, focus: true },
  { id: "p-jk",  given: "James",    surname: "Kelleher", birth: 1889, death: 1956, sex: "m", photo: true, hints: 1, x:  610, y: 600 },
  { id: "s-pk",  given: "Patrick",  surname: "Kelleher", birth: 1891, death: 1957, sex: "m",            x: 1170, y: 600 },
  { id: "s-ek",  given: "Eileen",   surname: "Kelleher", birth: 1893, death: 1980, sex: "f",            x: 1290, y: 600 },

  // ----- Row 4 · Children (gen -1) -----
  { id: "c-ck",  given: "Catherine", surname: "Kelleher", birth: 1918, death: 2001, sex: "f", photo: true, x:  460, y: 870 },
  { id: "c-pk",  given: "Patrick",   surname: "Kelleher", birth: 1921, death: 1995, sex: "m", photo: true, hints: 1, x:  580, y: 870 },
  { id: "c-eik", given: "Eileen",    surname: "Kelleher", birth: 1924, death: 2010, sex: "f",            x:  700, y: 870 },
];

const UNIONS = [
  { id: "u-wq", a: "ggm-pw", b: "ggf-mq", label: "Margaret's 2nd great-grandparents", children: ["gp-dw"] },
  { id: "u-of", a: "ggm-jd", b: "ggm-cf", label: "Margaret's 2nd great-grandparents", children: ["gp-bo"] },
  { id: "u-kh", a: "ggm-mk", b: "ggm-ah", label: "James's 2nd great-grandparents",    children: ["gp-jk"] },
  { id: "u-mm", a: "ggm-tm", b: "ggm-em", label: "James's 2nd great-grandparents",    children: ["gp-mm"] },
  { id: "u-wd", a: "gp-dw",  b: "gp-bo",  label: "Margaret's grandparents",            children: ["s-tw", "s-mw", "p-mo"] },
  { id: "u-km", a: "gp-jk",  b: "gp-mm",  label: "James's grandparents",               children: ["p-jk", "s-pk", "s-ek"] },
  { id: "u-mjk",a: "p-mo",   b: "p-jk",   label: "Margaret &amp; James",               children: ["c-ck", "c-pk", "c-eik"] },
];

const CARD_W = 100;
const CARD_H = 128;

/* ============================================================
   TREE CARD — photo or silhouette
   ============================================================ */
function TreeCard({ p, focused, onClick, onContext }) {
  const cls =
    "tc " +
    (p.photo ? "tc-photo " : `tc-stub tc-${p.sex} `) +
    (focused ? "is-focused " : "") +
    (p.focus ? "is-self" : "");
  return (
    <div
      className={cls}
      style={{ left: p.x, top: p.y, width: CARD_W, height: CARD_H }}
      onClick={() => onClick?.(p)}
      onContextMenu={(e) => { e.preventDefault(); onContext?.(p, e); }}
      data-id={p.id}
    >
      <div className="tc-media">
        {p.photo ? (
          <span className="tc-portrait">
            <span className="material-symbols-rounded">person</span>
          </span>
        ) : (
          <span className="tc-silhouette">
            <svg viewBox="0 0 64 64" aria-hidden="true">
              <circle cx="32" cy="22" r="10" fill="currentColor"/>
              <path d="M8 64 C8 44 56 44 56 64 Z" fill="currentColor"/>
            </svg>
          </span>
        )}
        {p.hints > 0 && (
          <span className="tc-hint" title={`${p.hints} hint${p.hints > 1 ? "s" : ""}`}>
            <span className="material-symbols-rounded">eco</span>
          </span>
        )}
      </div>
      <div className="tc-meta">
        <div className="tc-name">{p.given} <span className="tc-surname">{p.surname}</span></div>
        <div className="tc-dates">{p.birth}–{p.death || "Living"}</div>
      </div>
    </div>
  );
}

/* ============================================================
   CONNECTORS — SVG paths between unions and children
   ============================================================ */
function Connectors({ people, unions }) {
  const byId = Object.fromEntries(people.map(p => [p.id, p]));
  const lines = [];
  const dots = [];

  unions.forEach((u) => {
    const a = byId[u.a], b = byId[u.b];
    if (!a || !b) return;
    // union midpoint between the two spouses
    const ax = a.x + CARD_W;          const ay = a.y + 36;
    const bx = b.x;                   const by = b.y + 36;
    const ux = (a.x + CARD_W + b.x) / 2;
    const uy = ay;
    // horizontal connector between spouses
    lines.push(<path key={`s-${u.id}`} d={`M ${ax} ${ay} L ${bx} ${by}`} className="cn-spouse"/>);
    dots.push(<circle key={`dot-a-${u.id}`} cx={ux - 4} cy={uy} r="3.5" className="cn-dot-a"/>);
    dots.push(<circle key={`dot-b-${u.id}`} cx={ux + 4} cy={uy} r="3.5" className="cn-dot-b"/>);

    // children bus
    if (u.children?.length) {
      const childYs = u.children.map(id => byId[id]).filter(Boolean);
      if (!childYs.length) return;
      const busY = (a.y + CARD_H + childYs[0].y) / 2 + 6;
      // drop from union midpoint to bus
      lines.push(<path key={`d-${u.id}`} d={`M ${ux} ${uy + 4} L ${ux} ${a.y + CARD_H + 24} Q ${ux} ${busY} ${childYs[0].x + CARD_W/2} ${busY}`} className="cn-child"/>);
      // horizontal bus across all children
      const minX = Math.min(...childYs.map(c => c.x + CARD_W/2));
      const maxX = Math.max(...childYs.map(c => c.x + CARD_W/2));
      lines.push(<path key={`b-${u.id}`} d={`M ${minX} ${busY} L ${maxX} ${busY}`} className="cn-child"/>);
      // drop to each child
      childYs.forEach((c) => {
        lines.push(<path key={`c-${u.id}-${c.id}`} d={`M ${c.x + CARD_W/2} ${busY} L ${c.x + CARD_W/2} ${c.y - 8}`} className="cn-child"/>);
      });
    }
  });

  return (
    <svg className="tree-svg" width="1700" height="1080" aria-hidden="true">
      {lines}
      {dots}
    </svg>
  );
}

/* ============================================================
   GENERATION LABELS — sit between rows
   ============================================================ */
function GenerationLabels({ unions, people }) {
  const byId = Object.fromEntries(people.map(p => [p.id, p]));
  return (
    <>
      {unions.map((u) => {
        const a = byId[u.a]; if (!a) return null;
        const labelY = a.y + CARD_H + 18;
        const labelX = ((a.x + CARD_W) + byId[u.b].x) / 2;
        return (
          <div key={`lbl-${u.id}`} className="gen-label" style={{ left: labelX, top: labelY }}>
            <span dangerouslySetInnerHTML={{ __html: u.label }}/>
          </div>
        );
      })}
    </>
  );
}

/* ============================================================
   EXPAND HANDLES — small chevron buttons above/below cards
   ============================================================ */
function ExpandHandles({ people }) {
  return (
    <>
      {people.map(p => (
        <React.Fragment key={`h-${p.id}`}>
          {p.y > 200 && (
            <button className="tc-handle tc-handle-up" style={{ left: p.x + CARD_W/2 - 12, top: p.y - 26 }} title="Parents">
              <span className="material-symbols-rounded">expand_less</span>
            </button>
          )}
          {p.y < 860 && (
            <button className="tc-handle tc-handle-down" style={{ left: p.x + CARD_W/2 - 12, top: p.y + CARD_H + 6 }} title="Children">
              <span className="material-symbols-rounded">expand_more</span>
            </button>
          )}
        </React.Fragment>
      ))}
    </>
  );
}

/* ============================================================
   QUICK-VIEW POPOVER
   ============================================================ */
function QuickView({ person, anchor, onClose }) {
  if (!person || !anchor) return null;
  const left = anchor.x + CARD_W + 18;
  const top  = anchor.y - 20;
  return (
    <div className="qv" style={{ left, top }}>
      <button className="qv-close" onClick={onClose}><span className="material-symbols-rounded">close</span></button>
      <div className="qv-head">
        <div className="qv-portrait">
          {person.photo
            ? <span className="material-symbols-rounded">person</span>
            : <svg viewBox="0 0 64 64"><circle cx="32" cy="22" r="10" fill="currentColor"/><path d="M8 64 C8 44 56 44 56 64 Z" fill="currentColor"/></svg>
          }
        </div>
        <div className="qv-info">
          <div className="qv-name">
            {person.given} {person.surname}
            <button className="qv-star" title="Favorite"><span className="material-symbols-rounded">star</span></button>
          </div>
          <div className="qv-vital"><b>B:</b> {person.birth}{person.photo ? ", Skibbereen, Co. Cork, IE" : ""}</div>
          <div className="qv-vital"><b>D:</b> {person.death || "Living"}{person.photo && person.death ? ", Boston, MA, USA" : ""}</div>
        </div>
      </div>
      <div className="qv-actions">
        <button className="qv-btn qv-btn-primary">Profile</button>
        <button className="qv-btn">Search</button>
        <button className="qv-btn">
          Hints
          {person.hints > 0 && <span className="qv-hintcount">{person.hints}</span>}
        </button>
        <button className="qv-btn qv-btn-icon"><span className="material-symbols-rounded">more_horiz</span></button>
      </div>
      <div className="qv-foot">
        <span className="material-symbols-rounded">label</span>
        Tags
        <span className="qv-tagcount">2</span>
        <span className="material-symbols-rounded qv-chev">expand_more</span>
      </div>
    </div>
  );
}

/* ============================================================
   CONTEXT MENU
   ============================================================ */
function ContextMenu({ point, onClose }) {
  if (!point) return null;
  const items = [
    { icon: "visibility", label: "Quick view" },
    { icon: "account_circle", label: "View profile" },
    { icon: "edit", label: "Edit person" },
    { icon: "eco", label: "View hints" },
    { icon: "upload", label: "Add media" },
    { icon: "search", label: "Search records" },
    { icon: "contact_support", label: "Ask for info" },
    { icon: "person_add", label: "Add relative" },
    { icon: "account_tree", label: "View tree" },
    { icon: "star", label: "Prioritize this person" },
  ];
  return (
    <div className="ctx" style={{ left: point.x, top: point.y }} onMouseLeave={onClose}>
      {items.map((it, i) => (
        <button key={it.label} className="ctx-item">
          <span className="material-symbols-rounded">{it.icon}</span>
          {it.label}
          {i === 6 && <span className="ctx-divider"/>}
        </button>
      ))}
    </div>
  );
}

/* ============================================================
   LEFT TOOLBAR · ZOOM CONTROLS · MINIMAP · TOP UTILITY BAR
   ============================================================ */
function LeftToolbar({ view, onView }) {
  const tools = [
    { id: "tree",    icon: "account_tree", label: "Tree" },
    { id: "gallery", icon: "photo_library", label: "Gallery" },
    { id: "people",  icon: "groups",        label: "People" },
    { id: "hints",   icon: "eco",           label: "Hints" },
    { id: "more",    icon: "more_horiz",    label: "More" },
  ];
  return (
    <nav className="lt">
      {tools.map(t => (
        <button key={t.id} className={"lt-btn" + (view === t.id ? " is-active" : "")} title={t.label} onClick={() => onView(t.id)}>
          <span className="material-symbols-rounded">{t.icon}</span>
        </button>
      ))}
    </nav>
  );
}

function ZoomControls({ zoom, onZoom, onHome }) {
  return (
    <div className="zc">
      <button className="zc-btn" title="Recenter" onClick={onHome}><span className="material-symbols-rounded">home</span></button>
      <button className="zc-btn" title="Zoom in" onClick={() => onZoom(zoom + 0.1)}><span className="material-symbols-rounded">zoom_in</span></button>
      <button className="zc-btn" title="Zoom out" onClick={() => onZoom(Math.max(0.3, zoom - 0.1))}><span className="material-symbols-rounded">zoom_out</span></button>
      <div className="zc-pct">{Math.round(zoom * 100)}%</div>
    </div>
  );
}

function MiniMap({ people, viewBox }) {
  // 200×120 thumbnail showing all card positions
  const W = 200, H = 120;
  const sx = W / 1700, sy = H / 1080;
  return (
    <div className="mm">
      <div className="mm-head">
        <span>Overview</span>
        <button className="mm-close"><span className="material-symbols-rounded">close</span></button>
      </div>
      <svg className="mm-canvas" viewBox={`0 0 ${W} ${H}`}>
        {people.map(p => (
          <rect key={p.id} x={p.x * sx} y={p.y * sy} width={CARD_W * sx} height={CARD_H * sy}
            className={p.focus ? "mm-self" : (p.photo ? "mm-photo" : `mm-stub-${p.sex}`)}/>
        ))}
        <rect x={viewBox.x * sx} y={viewBox.y * sy} width={viewBox.w * sx} height={viewBox.h * sy} className="mm-view"/>
      </svg>
    </div>
  );
}

function TreeUtilityBar({ focus, view, onSetView }) {
  return (
    <div className="tu">
      <div className="tu-left">
        <button className="tu-home">
          <span className="material-symbols-rounded">person</span>
          <span className="tu-home-meta">
            <span className="tu-home-lbl">Tree home</span>
            <span className="tu-home-name">{focus}</span>
          </span>
          <span className="material-symbols-rounded">unfold_more</span>
        </button>
      </div>
      <div className="tu-center">
        <div className="tu-segmented">
          {[
            { id: "family",   label: "Family", icon: "account_tree" },
            { id: "pedigree", label: "Pedigree", icon: "ramp_right" },
            { id: "fan",      label: "Fan",     icon: "donut_large" },
            { id: "list",     label: "List",    icon: "view_list" },
          ].map((v) => (
            <button
              key={v.id}
              className={"tu-seg" + (view === v.id ? " is-active" : "")}
              onClick={() => onSetView(v.id)}
            >
              <span className="material-symbols-rounded">{v.icon}</span>
              {v.label}
            </button>
          ))}
        </div>
      </div>
      <div className="tu-right">
        <button className="tu-iconbtn" title="Filter"><span className="material-symbols-rounded">filter_list</span></button>
        <button className="tu-iconbtn" title="Search this tree"><span className="material-symbols-rounded">search</span></button>
        <button className="tu-iconbtn" title="Share"><span className="material-symbols-rounded">share</span></button>
        <button className="tu-cta">
          <span className="material-symbols-rounded">person_add</span>
          Add person
        </button>
      </div>
    </div>
  );
}

Object.assign(window, {
  PEOPLE, UNIONS, CARD_W, CARD_H,
  TreeCard, Connectors, GenerationLabels, ExpandHandles,
  QuickView, ContextMenu, LeftToolbar, ZoomControls, MiniMap, TreeUtilityBar,
});
