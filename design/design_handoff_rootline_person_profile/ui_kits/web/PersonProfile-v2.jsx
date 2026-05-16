/* global React, PERSON_V2, FACTS_V2, SOURCES_V2, RELATIONS_V2, PEOPLE_V2,
   LINEAGE, CATEGORIES, SMARTGROUPS, ARTIFACTS, STAGED, NOTES, PLACES,
   TIMEBANDS, UNCITED_SOURCES, PROVENANCE */
const { useState, useMemo, useRef } = React;

/* ============================================================
   SuretyMeter — 5-bar meter that's also a filter trigger
   ============================================================ */
const SURETY_LEVELS = ["negligible", "low", "medium", "high", "certain"];
const SURETY_INDEX = { negligible: 1, low: 2, medium: 3, high: 4, certain: 5 };

function SuretyMeter({ level = "medium", size = "md", showLabel = true }) {
  const filled = SURETY_INDEX[level] || 0;
  return (
    <span className={`sm sm-${size} sm-tone-${level}`} title={`Surety: ${level}`}>
      <span className="sm-bars" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={"sm-bar" + (i <= filled ? " is-on" : "")} style={{ height: 4 + i * 2 }}/>
        ))}
      </span>
      {showLabel && <span className="sm-lbl">{level}</span>}
    </span>
  );
}

/* ============================================================
   ProvenanceTag — Human or AI with hover-card details
   ============================================================ */
function ProvenanceTag({ provenance, compact, onClick }) {
  if (!provenance) return null;
  const isAi = provenance.kind === "agent";
  return (
    <span
      className={"pv" + (isAi ? " pv-ai" : " pv-human") + (compact ? " pv-compact" : "")}
      title={isAi ? `${provenance.label} · ${provenance.model}` : `Edited by ${provenance.label}`}
      onClick={onClick}
    >
      <span className="material-symbols-rounded">{provenance.icon}</span>
      {!compact && <span>{provenance.label}</span>}
    </span>
  );
}

/* ============================================================
   DateValueChip — renders all 5 precisions of DateValue
   ============================================================ */
function DateValueChip({ value, compact }) {
  if (!value) return null;
  if (typeof value === "string") return <span className="dv dv-exact">{value}</span>;
  const { precision } = value;
  switch (precision) {
    case "exact":
      return <span className={"dv dv-exact" + (compact ? " is-compact" : "")}>{value.display || value.value}</span>;
    case "circa":
      return (
        <span className={"dv dv-circa" + (compact ? " is-compact" : "")} title="Approximate">
          <span className="dv-pre">c.</span> {value.display || value.value}
          {value.tolerance_years && <span className="dv-tol">± {value.tolerance_years} yr</span>}
        </span>
      );
    case "before":
      return <span className={"dv dv-before" + (compact ? " is-compact" : "")}><span className="material-symbols-rounded">arrow_back</span>before {value.display || value.value}</span>;
    case "after":
      return <span className={"dv dv-after" + (compact ? " is-compact" : "")}><span className="material-symbols-rounded">arrow_forward</span>after {value.display || value.value}</span>;
    case "between":
      return (
        <span className={"dv dv-between" + (compact ? " is-compact" : "")}>
          {value.display || `${value.from} – ${value.to}`}
        </span>
      );
    default: return <span className="dv">{String(value)}</span>;
  }
}

/* ============================================================
   PlacePill — shows historical name when relevant
   ============================================================ */
function PlacePill({ placeId, year }) {
  if (!placeId) return null;
  const place = PLACES[placeId];
  if (!place) return <span className="pl-pill"><span className="material-symbols-rounded">location_on</span>{placeId}</span>;
  let name = place.name;
  let temporalNote = null;
  if (place.historical && year) {
    const era = place.historical.find(h => year >= h.from && (h.to == null || year <= h.to));
    if (era && era.name !== place.name) {
      name = era.name;
      temporalNote = `now ${place.name}`;
    }
  }
  return (
    <span className="pl-pill" title={temporalNote ? `Temporal name as of ${year}` : null}>
      <span className="material-symbols-rounded">location_on</span>
      <span>{name}</span>
      {temporalNote && <span className="pl-now">{temporalNote}</span>}
    </span>
  );
}

/* ============================================================
   CitationPill + EvidencePeek — hover-to-preview the source
   ============================================================ */
function CitationPill({ evidenceRef, onHover }) {
  const [src, evId] = evidenceRef.split("#");
  const source = SOURCES_V2.find(s => s.id === src);
  const ev = source?.evidence.find(e => e.id === evId);
  return (
    <span
      className="ct-pill"
      onMouseEnter={() => onHover?.({ source, evidence: ev })}
      onMouseLeave={() => onHover?.(null)}
    >
      <span className={`ct-thumb ct-thumb-${source?.thumb || "doc"}`}>
        <span className="material-symbols-rounded">{
          source?.thumb === "marriage" ? "favorite" :
          source?.thumb === "census"   ? "table_view" :
          source?.thumb === "parish"   ? "menu_book" :
          source?.thumb === "ship"     ? "directions_boat" :
          source?.thumb === "death"    ? "local_florist" : "description"
        }</span>
      </span>
      <span className="ct-pill-label">{source?.title?.split(",")[0] || src}</span>
    </span>
  );
}

function EvidencePeek({ peek }) {
  if (!peek?.source) return null;
  return (
    <div className="ep">
      <div className="ep-head">
        <div className={`ep-thumb ep-thumb-${peek.source.thumb}`}>
          <span className="material-symbols-rounded">
            {peek.source.thumb === "marriage" ? "favorite" :
             peek.source.thumb === "census"   ? "table_view" :
             peek.source.thumb === "parish"   ? "menu_book" :
             peek.source.thumb === "ship"     ? "directions_boat" :
             "local_florist"}
          </span>
          <div className="ep-region" aria-hidden="true"/>
        </div>
        <div className="ep-meta">
          <div className="ep-title">{peek.source.title}</div>
          <div className="ep-coll">{peek.source.coll}</div>
          <div className="ep-id mono">
            <span>{peek.source.id}</span>
            {peek.evidence && <span>·</span>}
            {peek.evidence && <span>{peek.evidence.id}</span>}
          </div>
        </div>
      </div>
      {peek.evidence && (
        <>
          <div className="ep-label">Evidence statement (as observed in source)</div>
          <blockquote className="ep-quote" dangerouslySetInnerHTML={{__html: peek.evidence.statement}}/>
          <div className="ep-foot">
            <span className="material-symbols-rounded">crop_free</span>
            Region {peek.evidence.region} highlighted on the image
            <span className="ep-spacer"/>
            <button className="ep-open">Open source</button>
          </div>
        </>
      )}
    </div>
  );
}

/* ============================================================
   StagedWritesBanner — pending AI proposals
   ============================================================ */
function StagedWritesBanner({ items }) {
  const [open, setOpen] = useState(false);
  if (!items?.length) return null;
  return (
    <div className={"sw" + (open ? " is-open" : "")}>
      <button className="sw-head" onClick={() => setOpen(!open)}>
        <span className="material-symbols-rounded sw-ic">auto_awesome</span>
        <span className="sw-count">{items.length}</span>
        <span className="sw-msg">
          <b>AI-staged proposals</b> awaiting your review
        </span>
        <span className="sw-by">by {items[0].provenance.label}</span>
        <span className="material-symbols-rounded sw-chev">{open ? "expand_less" : "expand_more"}</span>
      </button>
      {open && (
        <div className="sw-body">
          {items.map(s => (
            <div key={s.id} className="sw-item">
              <div className="sw-item-head">
                <span className="sw-field">{s.field}</span>
                <SuretyMeter level={s.surety} size="sm"/>
                <ProvenanceTag provenance={s.provenance} compact/>
              </div>
              <div className="sw-diff">
                <span className="sw-before"><s>{s.before}</s></span>
                <span className="material-symbols-rounded sw-arr">east</span>
                <span className="sw-after">{s.after}</span>
              </div>
              {s.reasoning && <div className="sw-reason">{s.reasoning}</div>}
              <div className="sw-actions">
                <button className="sw-btn sw-btn-ghost">Spot check</button>
                <button className="sw-btn sw-btn-ghost">Reject</button>
                <button className="sw-btn sw-btn-primary">Accept</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ============================================================
   FilterRail — provenance + surety + family filters
   ============================================================ */
function FilterRail({ filter, setFilter }) {
  const Toggle = ({ id, label, icon }) => (
    <button
      className={"fr-chip" + (filter[id] ? " is-on" : "")}
      onClick={() => setFilter({ ...filter, [id]: !filter[id] })}
    >
      {icon && <span className="material-symbols-rounded">{icon}</span>}
      {label}
    </button>
  );
  return (
    <div className="fr">
      <div className="fr-group">
        <span className="fr-lbl">Show</span>
        <Toggle id="human"   label="Human-edited"  icon="person"/>
        <Toggle id="ai"      label="AI-staged"     icon="auto_awesome"/>
      </div>
      <span className="fr-sep"/>
      <div className="fr-group">
        <span className="fr-lbl">Min surety</span>
        {["low","medium","high","certain"].map(s => (
          <button key={s}
            className={"fr-chip fr-sur" + (filter.minSurety === s ? " is-on" : "")}
            onClick={() => setFilter({ ...filter, minSurety: s })}
          >
            <SuretyMeter level={s} size="xs" showLabel={false}/>{s}
          </button>
        ))}
      </div>
      <span className="fr-sep"/>
      <Toggle id="family" label="Family events" icon="family_restroom"/>
      <button className="fr-clear" onClick={() => setFilter({ minSurety: "low", family: true, human: true, ai: true })}>
        <span className="material-symbols-rounded">refresh</span>Reset
      </button>
    </div>
  );
}

/* ============================================================
   LifeArc V2 — gradient lifeline with surety saturation per decade
   ============================================================ */
function LifeArcV2({ facts, person }) {
  const start = 1894, end = 1972, span = end - start;
  // build per-year surety summary
  const buckets = useMemo(() => {
    const out = {};
    for (let y = start; y <= end; y += 5) out[y] = { count: 0, sum: 0 };
    facts.forEach(f => {
      const yKey = Math.round(f.year / 5) * 5;
      if (out[yKey]) {
        out[yKey].count++;
        out[yKey].sum += SURETY_INDEX[f.surety || (f.conflicts ? f.conflicts[0].surety : "medium")] || 0;
      }
    });
    return out;
  }, [facts]);

  const decades = [];
  const firstDecade = Math.floor(start / 10) * 10;
  for (let d = firstDecade; d <= end; d += 10) decades.push(d);

  return (
    <div className="pp-arc pp-arc-v2">
      <div className="pp-arc-head">
        <span className="pp-arc-title">Life arc · surety saturation</span>
        <span className="pp-arc-key">
          <span className="pp-arc-key-stop pp-arc-key-low"/> sparse
          <span className="pp-arc-key-stop pp-arc-key-mid"/> evidenced
          <span className="pp-arc-key-stop pp-arc-key-hi"/> well-cited
        </span>
      </div>
      <div className="pp-arc-bar">
        {/* surety wash strip */}
        <div className="pp-arc-wash">
          {Object.entries(buckets).map(([y, b]) => {
            const left = ((+y - start) / span) * 100;
            const w = (5 / span) * 100;
            const avg = b.count ? b.sum / b.count : 0;
            return <span key={y} className="pp-arc-wash-bar" style={{ left: `${left}%`, width: `${w}%`, opacity: 0.08 + (avg / 5) * 0.7 }}/>;
          })}
        </div>
        {decades.map((d) => {
          const left = ((d - start) / span) * 100;
          return <div key={d} className="pp-arc-tick" style={{ left: `${Math.max(0, left)}%` }}>
            <span className="pp-arc-tick-lbl">{d}s</span>
          </div>;
        })}
        <div className="pp-arc-life"/>
        {facts.filter(f => !f.family).map((f) => {
          const left = ((f.year - start) / span) * 100;
          return <span key={f.id} className={`pp-arc-dot pp-arc-dot-${markerTone(f.type)}`} style={{ left: `${left}%` }} title={`${f.year} · ${f.type}`}/>;
        })}
      </div>
      <div className="pp-arc-meta">
        <span>{start}</span>
        <span className="pp-arc-years">{span} years · {facts.length} facts · {Object.values(buckets).filter(b => !b.count).length} sparse periods</span>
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
  if (type === "Occupation") return "work";
  return "other";
}

/* ============================================================
   TimebandLane — horizontal bars under the arc for residences/etc.
   ============================================================ */
function TimebandLane({ bands, span: [start, end] }) {
  if (!bands?.length) return null;
  return (
    <div className="tb">
      <div className="tb-label">Time-bounded facts</div>
      <div className="tb-tracks">
        {bands.map(b => {
          const left = ((b.start - start) / (end - start)) * 100;
          const width = ((b.end - b.start) / (end - start)) * 100;
          return (
            <div key={b.id} className={`tb-row tb-row-${markerTone(b.type)}`}>
              <span className="tb-typeic"><span className="material-symbols-rounded">{b.icon}</span></span>
              <span className="tb-typename">{b.type}</span>
              <span className="tb-track">
                <span className="tb-bar" style={{ left: `${left}%`, width: `${width}%` }}>
                  <span className="tb-value">{b.value}</span>
                </span>
              </span>
              <span className="tb-years mono">{b.start}–{b.end}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================
   ConflictCard — for facts with multiple Conclusions
   ============================================================ */
function ConflictCard({ fact, onHoverCitation }) {
  const [activeIdx, setActiveIdx] = useState(0);
  return (
    <article className="pp-fact pp-fact-v2 pp-fact-conflict">
      <div className="pp-fact-gutter">
        <span className="pp-fact-year">{fact.year}</span>
        <span className="pp-fact-age">age {fact.age}</span>
        <span className={`pp-fact-node pp-fact-node-${markerTone(fact.type)}`}/>
      </div>
      <div className="pp-fact-body cf">
        <div className="pp-fact-head">
          <span className="pp-fact-type">
            <span className="material-symbols-rounded">{fact.icon}</span>
            {fact.type}
          </span>
          <span className="cf-pill">
            <span className="material-symbols-rounded">compare_arrows</span>
            {fact.conflicts.length} interpretations
          </span>
        </div>
        <div className="cf-split">
          {fact.conflicts.map((c, i) => (
            <div
              key={i}
              className={"cf-side" + (c.preferred ? " is-preferred" : "") + (i === activeIdx ? " is-active" : "")}
              onClick={() => setActiveIdx(i)}
            >
              <div className="cf-side-head">
                <DateValueChip value={c.value}/>
                {c.preferred && <span className="cf-pref"><span className="material-symbols-rounded">check_circle</span>Preferred</span>}
              </div>
              <PlacePill placeId={c.place} year={fact.year}/>
              <div className="cf-side-meta">
                <SuretyMeter level={c.surety} size="sm"/>
                <ProvenanceTag provenance={c.provenance} compact/>
              </div>
              <div className="cf-side-source">{c.source}</div>
              <div className="cf-side-cite">
                {c.evidence.map(r => <CitationPill key={r} evidenceRef={r} onHover={onHoverCitation}/>)}
              </div>
              {c.reasoning && <div className="cf-reason"><span className="material-symbols-rounded">psychology</span>{c.reasoning}</div>}
            </div>
          ))}
        </div>
      </div>
    </article>
  );
}

/* ============================================================
   FactCardV2 — surety + provenance + citations + alternates
   ============================================================ */
function FactCardV2({ fact, onHoverCitation, hoveredSource }) {
  const [open, setOpen] = useState(false);
  const linked = hoveredSource ? (fact.evidence || []).some(e => e.startsWith(hoveredSource.id)) : false;
  const dimmed = hoveredSource && !linked;
  const family = fact.family;

  if (fact.conflicts) {
    return <ConflictCard fact={fact} onHoverCitation={onHoverCitation}/>;
  }

  return (
    <article
      className={
        "pp-fact pp-fact-v2 " +
        (family ? "is-derived " : "is-owned ") +
        (fact.staged ? "is-staged " : "") +
        (linked ? "is-linked " : "") +
        (dimmed ? "is-dimmed" : "")
      }
    >
      <div className="pp-fact-gutter">
        <span className="pp-fact-year">{fact.year}</span>
        <span className="pp-fact-age">age {fact.age}</span>
        <span className={`pp-fact-node pp-fact-node-${markerTone(fact.type)}`}/>
      </div>
      <div className={`pp-fact-body fc-surety-${fact.surety}`}>
        <div className="pp-fact-head">
          <span className="pp-fact-type">
            <span className="material-symbols-rounded">{fact.icon}</span>
            {fact.type}
          </span>
          {family && <span className="pp-fact-tag">Family event</span>}
          {fact.staged && <span className="fc-staged"><span className="material-symbols-rounded">auto_awesome</span>AI-staged</span>}
          <SuretyMeter level={fact.surety} size="sm"/>
          <ProvenanceTag provenance={fact.provenance} compact/>
        </div>

        <div className="pp-fact-value">
          {typeof fact.primary.value === "object" && fact.primary.value.precision
            ? <DateValueChip value={fact.primary.value}/>
            : fact.primary.value}
        </div>

        {(fact.primary.date && (!fact.primary.value || typeof fact.primary.value === "string")) && (
          <div className="fc-date"><DateValueChip value={fact.primary.date}/></div>
        )}

        {fact.primary.place && <PlacePill placeId={fact.primary.place} year={fact.year}/>}
        {fact.primary.note && <div className="fc-note">{fact.primary.note}</div>}

        {fact.reasoning && (
          <div className="fc-reason">
            <span className="material-symbols-rounded">psychology</span>{fact.reasoning}
          </div>
        )}

        <div className="pp-fact-foot">
          {fact.evidence?.length > 0 ? (
            <div className="fc-cites">
              {fact.evidence.map(r => <CitationPill key={r} evidenceRef={r} onHover={onHoverCitation}/>)}
            </div>
          ) : (
            <span className="pp-fact-nosrc">No source attached</span>
          )}
          {fact.alternates?.length > 0 && (
            <button className="fc-altbtn" onClick={() => setOpen(!open)}>
              <span className="material-symbols-rounded">{open ? "expand_less" : "expand_more"}</span>
              {fact.alternates.length} other {fact.alternates.length === 1 ? "interpretation" : "interpretations"}
            </button>
          )}
          {fact.gated && (
            <button className="pp-fact-explore">
              <span className="material-symbols-rounded">explore</span>Explore voyage
            </button>
          )}
        </div>

        {open && fact.alternates && (
          <div className="fc-alts">
            {fact.alternates.map((a, i) => (
              <div key={i} className="fc-alt">
                <span className="fc-alt-val">{a.value}</span>
                <span className="fc-alt-note">{a.note}</span>
                <SuretyMeter level={a.surety} size="xs"/>
                <ProvenanceTag provenance={a.provenance} compact/>
              </div>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

/* ============================================================
   TimelineV2
   ============================================================ */
function TimelineV2({ facts, onHoverCitation, hoveredSource, filter }) {
  const visible = facts.filter(f => {
    if (!filter.family && f.family) return false;
    const sur = f.surety || (f.conflicts ? f.conflicts[0].surety : "medium");
    if (SURETY_INDEX[sur] < SURETY_INDEX[filter.minSurety]) return false;
    const isAi = f.provenance?.kind === "agent" || f.conflicts?.some(c => c.provenance?.kind === "agent");
    if (!filter.ai && isAi) return false;
    if (!filter.human && !isAi) return false;
    return true;
  });
  return (
    <div className="pp-timeline">
      <div className="pp-rail" aria-hidden="true"/>
      {visible.map(f => <FactCardV2 key={f.id} fact={f} onHoverCitation={onHoverCitation} hoveredSource={hoveredSource}/>)}
    </div>
  );
}

/* ============================================================
   SourceCardV2 — three-layer summary
   ============================================================ */
function SourceCardV2({ source, hoveredFact, onHover }) {
  const cites = source.evidence.reduce((n, e) => n + e.subject_refs.length, 0);
  const linked = hoveredFact?.evidence?.some(r => r.startsWith(source.id));
  const dimmed = hoveredFact && !linked;
  return (
    <article
      className={"sv " + (linked ? "is-linked " : "") + (dimmed ? "is-dimmed" : "")}
      onMouseEnter={() => onHover?.(source)}
      onMouseLeave={() => onHover?.(null)}
    >
      <div className={`sv-thumb sv-thumb-${source.thumb}`}>
        <span className="material-symbols-rounded">{
          source.thumb === "marriage" ? "favorite" :
          source.thumb === "census"   ? "table_view" :
          source.thumb === "parish"   ? "menu_book" :
          source.thumb === "ship"     ? "directions_boat" :
          "local_florist"
        }</span>
      </div>
      <div className="sv-body">
        <div className="sv-title">{source.title}</div>
        <div className="sv-coll">{source.coll}</div>
        <div className="sv-chain">
          <span className="sv-layer">
            <span className="sv-layer-n">{source.evidence.length}</span>
            <span className="sv-layer-l">evidence</span>
          </span>
          <span className="material-symbols-rounded sv-arr">east</span>
          <span className="sv-layer">
            <span className="sv-layer-n">{cites}</span>
            <span className="sv-layer-l">conclusion{cites !== 1 ? "s" : ""}</span>
          </span>
        </div>
      </div>
    </article>
  );
}

/* ============================================================
   RelationCardV2 — surety + citation count + asymmetry flag
   ============================================================ */
function RelationCardV2({ rel, indent }) {
  const other = PEOPLE_V2[rel.other];
  if (!other) return null;
  return (
    <button className={"rl " + (indent ? "is-indent " : "") + (rel.staged ? "is-staged " : "") + (other.isMergeCandidate ? "has-merge" : "")}>
      <Avatar initials={other.initials} size="sm" tone={other.tone}/>
      <span className="rl-body">
        <span className="rl-name">
          <span className="rl-given">{other.given}</span>{" "}
          <span className="rl-surname">{other.surname}</span>
          {rel.staged && <span className="rl-stage" title="AI-staged"><span className="material-symbols-rounded">auto_awesome</span></span>}
        </span>
        <span className="rl-dates">{other.lifespan}</span>
        {rel.qualifier && <span className="rl-qual mono">{rel.qualifier}</span>}
        <span className="rl-meta">
          <SuretyMeter level={rel.surety} size="xs"/>
          <span className="rl-cites" title={`${rel.evidenceCount} citation${rel.evidenceCount !== 1 ? "s" : ""}`}>
            <span className="material-symbols-rounded">attachment</span>{rel.evidenceCount}
          </span>
          {rel.asymmetric && (
            <span className="rl-asym" title="Reverse link missing — data quality flag">
              <span className="material-symbols-rounded">warning</span>asymmetric
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

/* ============================================================
   HeirloomsPanel — artifacts + custody chain ribbon
   ============================================================ */
function HeirloomsPanel({ artifacts, onDelete, confirmId, onConfirm }) {
  return (
    <div className="hp">
      {artifacts.map(a => (
        <article key={a.id} className={`hp-card hp-tint-${a.tint}` + (confirmId === a.id ? " is-confirming" : "")}>
          <button
            type="button"
            className="hp-del"
            onClick={() => onConfirm?.(a.id)}
            title="Delete heirloom"
            aria-label="Delete heirloom"
          >
            <span className="material-symbols-rounded">delete</span>
          </button>
          <div className="hp-head">
            <span className="hp-ic"><span className="material-symbols-rounded">{a.icon}</span></span>
            <div>
              <div className="hp-title">{a.title}</div>
              <div className="hp-summary">{a.summary}</div>
            </div>
          </div>
          <div className="hp-chain">
            {a.chain.map((c, i) => {
              const person = PEOPLE_V2[c.person] || { given: c.person === "P-YOU" ? "You" : c.person, surname: "", initials: c.person === "P-YOU" ? "DK" : "?", tone: "primary" };
              return (
                <React.Fragment key={i}>
                  <div className={"hp-step" + (c.to == null ? " is-current" : "")}>
                    <Avatar initials={person.initials} size="xs" tone={person.tone}/>
                    <div className="hp-step-name">{person.given}</div>
                    <div className="hp-step-years mono">{c.from}{c.to ? `–${c.to}` : "→"}</div>
                  </div>
                  {i < a.chain.length - 1 && <span className="hp-arr"><span className="material-symbols-rounded">arrow_forward</span></span>}
                </React.Fragment>
              );
            })}
          </div>
          {confirmId === a.id && (
            <div className="hp-confirm">
              <span className="material-symbols-rounded">warning</span>
              <div className="hp-confirm-msg">
                <b>Delete this heirloom?</b>
                <span>
                  Removes <b>{a.title}</b> and its custody chain ({a.chain.length} holder{a.chain.length !== 1 ? "s" : ""}). The original photo and inscription are gone — referencing notes will be flagged.
                </span>
              </div>
              <div className="hp-confirm-actions">
                <button type="button" className="sw-btn sw-btn-ghost" onClick={() => onConfirm?.(null)}>Cancel</button>
                <button type="button" className="sw-btn hp-confirm-del" onClick={() => onDelete?.(a.id)}>
                  <span className="material-symbols-rounded">delete</span>Delete
                </button>
              </div>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

/* ============================================================
   NotesFeed — body wiki with inline citation pills
   ============================================================ */
function NotesFeed({ notes }) {
  const renderBody = (body) => {
    // Render [[kind:ID|alias]] as little chips
    const re = /\[\[(\w+):([\w-]+)(?:\|([^\]]+))?\]\]/g;
    const out = [];
    let last = 0, m;
    let key = 0;
    while ((m = re.exec(body)) !== null) {
      if (m.index > last) out.push(body.slice(last, m.index));
      const [_, kind, id, alias] = m;
      const label = alias || id;
      out.push(
        <span key={key++} className={`nf-pill nf-pill-${kind}`}>
          <span className="material-symbols-rounded">{
            kind === "person"     ? "person" :
            kind === "source"     ? "menu_book" :
            kind === "place"      ? "location_on" :
            kind === "artifact"   ? "inventory_2" :
            kind === "event"      ? "calendar_today" :
            kind === "conclusion" ? "verified" : "label"
          }</span>
          {label}
        </span>
      );
      last = re.lastIndex;
    }
    if (last < body.length) out.push(body.slice(last));
    return out;
  };
  return (
    <div className="nf">
      {notes.map(n => (
        <article key={n.id} className="nf-note">
          <div className="nf-head">
            <ProvenanceTag provenance={n.by}/>
            <span className="nf-when mono">{n.when}</span>
          </div>
          <div className="nf-body">{renderBody(n.body)}</div>
        </article>
      ))}
      <button className="nf-add">
        <span className="material-symbols-rounded">edit_note</span>
        Add a note about Margaret
      </button>
    </div>
  );
}

/* ============================================================
   LineagePath — your descent line
   ============================================================ */
function LineagePath({ lineage }) {
  return (
    <div className="lp">
      {lineage.map((p, i) => (
        <React.Fragment key={p.id}>
          <span className={"lp-step" + (i === 0 ? " is-self" : "") + (i === lineage.length - 1 ? " is-you" : "")}>
            <Avatar initials={p.initials} size="xs" tone={p.tone}/>
            <span className="lp-step-rel">{p.rel}</span>
          </span>
          {i < lineage.length - 1 && <span className="material-symbols-rounded lp-arr">arrow_downward</span>}
        </React.Fragment>
      ))}
    </div>
  );
}

/* ============================================================
   EnrichedIdentityHeader — slim: portrait, name, kicker, actions
   ============================================================ */
function EnrichedIdentityHeader({ person, photo, onChangePhoto }) {
  return (
    <header className="pp-header pp-header-v2 pp-header-slim">
      <div className="pp-header-inner">
        <div className="pp-portrait">
          {photo?.dataUrl ? (
            <img className="pp-photo" src={photo.dataUrl} alt={`${person.given} ${person.surname}`}/>
          ) : (
            <Avatar initials={person.initials} size="xl" tone={person.tone}/>
          )}
          <button className="pp-portrait-edit" title="Replace photo" onClick={onChangePhoto}>
            <span className="material-symbols-rounded">photo_camera</span>
          </button>
        </div>

        <div className="pp-identity">
          <div className="pp-relkicker">
            <span className="material-symbols-rounded">workspace_premium</span>
            Your <em>{person.rel}</em>
          </div>

          <h1 className="pp-name">
            <span className="pp-given">{person.given}</span>{" "}
            <span className="pp-surname">{person.surname}</span>
            {person.maiden && <span className="pp-maiden">(née {person.maiden})</span>}
            <button className="pp-fav" aria-pressed="true" title="Favorite">
              <span className="material-symbols-rounded" style={{ fontVariationSettings: "'FILL' 1" }}>star</span>
            </button>
          </h1>

          <div className="pp-quick-vitals">
            <span><span className="pp-qv-l">Born</span> <DateValueChip value={{ precision: "exact", display: "14 Mar 1894" }} compact/> · Skibbereen</span>
            <span className="pp-qv-sep"/>
            <span><span className="pp-qv-l">Died</span> <DateValueChip value={{ precision: "exact", display: "08 Nov 1972" }} compact/> · Boston · age 78</span>
          </div>
        </div>

        <div className="pp-header-actions">
          <button className="ih-hint">
            <span className="material-symbols-rounded">eco</span>
            <span className="ih-hint-n">{person.hints}</span>
            <span>hints</span>
          </button>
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
   MiniTimeline / MiniSources / MiniRelations — Overview pillars
   ============================================================ */
function MiniTimeline({ facts, onJump }) {
  // top 6 life-defining facts, in year order
  const top = facts
    .filter(f => !f.family)
    .filter(f => ["Birth", "Marriage", "Emigration", "Occupation", "Death"].includes(f.type) || f.conflicts)
    .slice(0, 6);
  return (
    <div className="mt">
      {top.map(f => {
        const sur = f.surety || (f.conflicts ? f.conflicts[0].surety : "medium");
        const display = f.conflicts
          ? f.conflicts.find(c => c.preferred)?.value?.display
          : (typeof f.primary?.value === "object" ? f.primary.value.display : f.primary?.value);
        return (
          <div key={f.id} className={`mt-row fc-surety-${sur}`}>
            <span className={`mt-node mt-node-${markerTone(f.type)}`}/>
            <span className="mt-year mono">{f.year}</span>
            <span className="mt-type">{f.type}</span>
            <span className="mt-val">{display}</span>
            {f.conflicts && <span className="mt-conflict" title="Conflict"><span className="material-symbols-rounded">compare_arrows</span></span>}
            <SuretyMeter level={sur} size="xs" showLabel={false}/>
          </div>
        );
      })}
      <button className="mt-cta" onClick={() => onJump?.("facts")}>
        View all {facts.length} facts
        <span className="material-symbols-rounded">arrow_forward</span>
      </button>
    </div>
  );
}

function MiniSources({ sources, onJump }) {
  return (
    <div className="ms">
      {sources.slice(0, 4).map(s => (
        <div key={s.id} className="ms-row">
          <div className={`sv-thumb sv-thumb-${s.thumb} ms-thumb`}>
            <span className="material-symbols-rounded">{
              s.thumb === "marriage" ? "favorite" :
              s.thumb === "census"   ? "table_view" :
              s.thumb === "parish"   ? "menu_book" :
              s.thumb === "ship"     ? "directions_boat" :
              "local_florist"
            }</span>
          </div>
          <div className="ms-body">
            <div className="ms-title">{s.title}</div>
            <div className="ms-coll">{s.coll}</div>
            <div className="ms-chain mono">{s.evidence.length} evidence → {s.evidence.reduce((n,e)=>n+e.subject_refs.length,0)} subject{s.evidence.reduce((n,e)=>n+e.subject_refs.length,0) !== 1 ? "s" : ""}</div>
          </div>
        </div>
      ))}
      {UNCITED_SOURCES.length > 0 && (
        <div className="ms-uncited">
          <span className="material-symbols-rounded">explore</span>
          {UNCITED_SOURCES.length} source mentions Margaret but isn't yet wired
        </div>
      )}
      <button className="mt-cta" onClick={() => onJump?.("evidence")}>
        Open evidence chain
        <span className="material-symbols-rounded">arrow_forward</span>
      </button>
    </div>
  );
}

function MiniRelations({ rel, onJump }) {
  const pCount = rel.parents.length;
  const sCount = rel.siblings.length;
  const cCount = rel.union.children.length;
  return (
    <div className="mr">
      <div className="mr-group">
        <div className="mr-label">Parents · {pCount}</div>
        {rel.parents.map(r => <RelationCardV2 key={r.id} rel={r}/>)}
      </div>
      <div className="mr-group">
        <div className="mr-label">Spouse</div>
        <RelationCardV2 rel={rel.union.spouse}/>
      </div>
      <div className="mr-group">
        <div className="mr-label">Children · {cCount}</div>
        {rel.union.children.slice(0, 2).map(r => <RelationCardV2 key={r.id} rel={r}/>)}
        {cCount > 2 && <div className="mr-more">+{cCount - 2} more</div>}
      </div>
      <div className="mr-quality">
        <span><b>{sCount}</b> siblings</span>
        <span className="mr-sep"/>
        <span><span className="material-symbols-rounded">warning</span><b>1</b> asymmetric</span>
        <span className="mr-sep"/>
        <span><span className="material-symbols-rounded">merge_type</span><b>1</b> merge?</span>
      </div>
      <button className="mt-cta" onClick={() => onJump?.("facts")}>
        View family
        <span className="material-symbols-rounded">arrow_forward</span>
      </button>
    </div>
  );
}

/* ============================================================
   OverviewView — landing page; everything you used to see in header
   ============================================================ */
function OverviewView({ person, lineage, categories, smartGroups, facts, sources, relations, onJump }) {
  const [recorded, setRecorded] = useState(false);
  const [advanced, setAdvanced] = useState(false);

  const conflicts = facts.filter(f => f.conflicts).length;
  const totalEvidence = sources.reduce((n, s) => n + s.evidence.length, 0);
  const sparsePeriods = (() => {
    // count 10-year buckets with no facts
    const buckets = new Set();
    facts.forEach(f => buckets.add(Math.floor(f.year / 10) * 10));
    const total = Math.ceil((1972 - 1890) / 10);
    return total - buckets.size;
  })();

  return (
    <>
      <ColumnHeadV2
        title="At a glance"
        sub="What we know about Margaret · scroll for facts, evidence, and heirlooms"
        action={
          <button className="ov-rec-btn" onClick={() => setRecorded(!recorded)}>
            <span className="material-symbols-rounded">{recorded ? "visibility" : "visibility_off"}</span>
            {recorded ? "Showing as recorded" : "Show as recorded"}
          </button>
        }
      />

      {recorded && (
        <div className="ih-recorded ov-recorded">
          <span className="material-symbols-rounded">history_edu</span>
          As recorded in <b>1894 Parish Register</b>: <i>"Margaret Walsh, daughter of Daniel and Brigid née O'Donovan, of Skibbereen parish."</i>
        </div>
      )}

      {/* === VITALS CARD === */}
      <div className="ov-vitals">
        <div className="ov-vital ov-vital-born">
          <span className="ov-vital-icon"><span className="material-symbols-rounded">child_care</span></span>
          <div className="ov-vital-body">
            <div className="ov-vital-l">Born</div>
            <div className="ov-vital-date">14 Mar 1894</div>
            <PlacePill placeId="PL-SKIB" year={1894}/>
          </div>
        </div>
        <div className="ov-vital ov-vital-died">
          <span className="ov-vital-icon"><span className="material-symbols-rounded">local_florist</span></span>
          <div className="ov-vital-body">
            <div className="ov-vital-l">Died · age 78</div>
            <div className="ov-vital-date">08 Nov 1972</div>
            <PlacePill placeId="PL-DORCHESTER"/>
          </div>
        </div>
        <div className="ov-vital ov-vital-surety">
          <span className="ov-vital-icon ov-vital-icon-surety"><span className="material-symbols-rounded">verified</span></span>
          <div className="ov-vital-body">
            <div className="ov-vital-l">Surety profile</div>
            <SuretyMeter level="high" size="md"/>
            <div className="ov-vital-place">11/13 facts ≥ medium · 1 conflict to resolve</div>
          </div>
        </div>
      </div>

      {/* === THREE PILLARS: timeline · sources · relationships === */}
      <div className="ov-pillars">
        <section className="ov-pillar">
          <header className="ov-pillar-h">
            <span className="material-symbols-rounded">timeline</span>
            <h3>Timeline</h3>
            <span className="ov-pillar-c">{facts.length}</span>
          </header>
          <MiniTimeline facts={facts} onJump={onJump}/>
        </section>
        <section className="ov-pillar">
          <header className="ov-pillar-h">
            <span className="material-symbols-rounded">collections_bookmark</span>
            <h3>Sources</h3>
            <span className="ov-pillar-c">{sources.length}</span>
          </header>
          <MiniSources sources={sources} onJump={onJump}/>
        </section>
        <section className="ov-pillar">
          <header className="ov-pillar-h">
            <span className="material-symbols-rounded">groups</span>
            <h3>Relationships</h3>
            <span className="ov-pillar-c">{relations.parents.length + 1 + relations.union.children.length + relations.siblings.length}</span>
          </header>
          <MiniRelations rel={relations} onJump={onJump}/>
        </section>
      </div>

      {/* === SNAPSHOT STATS === */}
      <section className="ov-section">
        <header className="ov-section-h">
          <h3>Archive snapshot</h3>
        </header>
        <div className="ov-stats">
          <div className="ov-stat">
            <div className="ov-stat-n">{facts.length}</div>
            <div className="ov-stat-l">Facts</div>
            <div className="ov-stat-s">across her life</div>
          </div>
          <div className="ov-stat">
            <div className="ov-stat-n">{sources.length}</div>
            <div className="ov-stat-l">Sources</div>
            <div className="ov-stat-s">{totalEvidence} evidence statements</div>
          </div>
          <div className="ov-stat ov-stat-warn">
            <div className="ov-stat-n">{conflicts}</div>
            <div className="ov-stat-l">Conflict{conflicts !== 1 ? "s" : ""}</div>
            <div className="ov-stat-s">to resolve</div>
          </div>
          <div className="ov-stat ov-stat-info">
            <div className="ov-stat-n">{ARTIFACTS.length}</div>
            <div className="ov-stat-l">Heirlooms</div>
            <div className="ov-stat-s">in custody chain</div>
          </div>
          <div className="ov-stat ov-stat-muted">
            <div className="ov-stat-n">{sparsePeriods}</div>
            <div className="ov-stat-l">Sparse decades</div>
            <div className="ov-stat-s">no facts recorded</div>
          </div>
        </div>
      </section>
    </>
  );
}

/* ============================================================
   FAMILY VIEW — full-width relationships tab
   ============================================================ */
function FamilyCard({ rel, kind, onJump }) {
  const other = PEOPLE_V2[rel.other];
  if (!other) return null;
  return (
    <button className={"fc " + (rel.staged ? "is-staged " : "") + (other.isMergeCandidate ? "has-merge " : "")} onClick={() => onJump?.(other)}>
      <Avatar initials={other.initials} size="lg" tone={other.tone}/>
      <div className="fc-body">
        <div className="fc-role">{kind || rel.role || rel.kind}</div>
        <div className="fc-name">
          <span className="fc-given">{other.given}</span>{" "}
          <span className="fc-surname">{other.surname}</span>
          {other.maiden && <span className="fc-maiden">(née {other.maiden})</span>}
        </div>
        <div className="fc-dates mono">{other.lifespan}</div>
        {rel.qualifier && <div className="fc-qualifier">{rel.qualifier}</div>}
        <div className="fc-meta">
          <SuretyMeter level={rel.surety} size="sm"/>
          <span className="fc-cites">
            <span className="material-symbols-rounded">attachment</span>
            {rel.evidenceCount} citation{rel.evidenceCount !== 1 ? "s" : ""}
          </span>
          {rel.asymmetric && (
            <span className="fc-asym">
              <span className="material-symbols-rounded">warning</span>asymmetric
            </span>
          )}
          {rel.staged && (
            <span className="fc-stage">
              <span className="material-symbols-rounded">auto_awesome</span>AI-staged
            </span>
          )}
          {other.isMergeCandidate && (
            <span className="fc-merge">
              <span className="material-symbols-rounded">merge_type</span>merge?
            </span>
          )}
        </div>
      </div>
      <span className="fc-chev"><span className="material-symbols-rounded">chevron_right</span></span>
    </button>
  );
}

function FamilyView({ rel, onJump, onAdd }) {
  return (
    <>
      <ColumnHeadV2
        title="Family"
        sub="Every link is its own Conclusion — citations, surety, and date qualifiers live with the relationship, not the person."
        action={
          <a href="profile-relationships-edit.html" className="btn btn-tonal" style={{ height: 36, padding: "0 14px", textDecoration: "none" }}>
            <span className="material-symbols-rounded">edit</span>Edit relationships
          </a>
        }
      />

      <section className="fv-section">
        <h3 className="fv-h">Parents</h3>
        <div className="fv-grid fv-grid-2">
          {rel.parents.map(r => <FamilyCard key={r.id} rel={r} kind={r.role || "Parent"} onJump={onJump}/>)}
          <button type="button" className="fv-add" onClick={() => onAdd?.("parent")}>
            <span className="material-symbols-rounded">add</span>
            Add parent
          </button>
        </div>
      </section>

      <section className="fv-section">
        <h3 className="fv-h">Spouse <span className="fv-sub">{rel.union.spouse.qualifier}</span></h3>
        <div className="fv-grid fv-grid-1">
          <FamilyCard rel={rel.union.spouse} kind="Spouse" onJump={onJump}/>
        </div>
      </section>

      <section className="fv-section">
        <h3 className="fv-h">Children <span className="fv-sub">{rel.union.children.length} with James Kelleher</span></h3>
        <div className="fv-grid fv-grid-3">
          {rel.union.children.map(r => <FamilyCard key={r.id} rel={r} kind="Child" onJump={onJump}/>)}
          <button type="button" className="fv-add" onClick={() => onAdd?.("child")}>
            <span className="material-symbols-rounded">add</span>
            Add child
          </button>
        </div>
      </section>

      <section className="fv-section">
        <h3 className="fv-h">Siblings <span className="fv-sub">{rel.siblings.length} recorded</span></h3>
        <div className="fv-grid fv-grid-3">
          {rel.siblings.map(r => <FamilyCard key={r.id} rel={r} kind="Sibling" onJump={onJump}/>)}
          <button type="button" className="fv-add" onClick={() => onAdd?.("sibling")}>
            <span className="material-symbols-rounded">add</span>
            Add sibling
          </button>
        </div>
      </section>

      <section className="fv-section fv-section-extras">
        <h3 className="fv-h">Extended relationships</h3>
        <p className="fv-empty">No partners, guardians, wards, godparents, or godchildren recorded. <a href="profile-relationships-edit.html">Add one →</a></p>
      </section>

      <section className="fv-quality">
        <h3 className="fv-h">Data quality</h3>
        <div className="fv-q-grid">
          <div className="fv-q-row"><span className="fv-q-l">Asymmetric relations</span><span className="fv-q-v warn">1</span><span className="fv-q-hint">one direction missing</span></div>
          <div className="fv-q-row"><span className="fv-q-l">Merge candidates</span><span className="fv-q-v warn">1</span><span className="fv-q-hint">possible duplicate</span></div>
          <div className="fv-q-row"><span className="fv-q-l">AI-staged links</span><span className="fv-q-v info">1</span><span className="fv-q-hint">awaiting your review</span></div>
          <div className="fv-q-row"><span className="fv-q-l">Don't-merge pairs</span><span className="fv-q-v">0</span><span className="fv-q-hint">marked as different</span></div>
          <div className="fv-q-row"><span className="fv-q-l">Average surety</span><span className="fv-q-v"><SuretyMeter level="high" size="sm"/></span><span className="fv-q-hint">across 9 relationships</span></div>
        </div>
      </section>
    </>
  );
}

/* ============================================================
   TabBarV2 — Overview first, then Facts and the rest
   ============================================================ */
function TabBarV2({ active, onChange }) {
  const tabs = [
    { id: "overview",  label: "Overview" },
    { id: "facts",     label: "Facts",         count: FACTS_V2.length },
    { id: "family",    label: "Family",        count: RELATIONS_V2.parents.length + 1 + RELATIONS_V2.union.children.length + RELATIONS_V2.siblings.length },
    { id: "evidence",  label: "Evidence",      count: SOURCES_V2.length },
    { id: "heirlooms", label: "Heirlooms",     count: ARTIFACTS.length },
    { id: "notes",     label: "Notes",         count: NOTES.length },
    { id: "review",    label: "Review queue",  count: STAGED.length, accent: true },
    { id: "story",     label: "Life story",    locked: true },
  ];
  return (
    <nav className="pp-tabs">
      {tabs.map(t => (
        <button key={t.id} className={"pp-tab" + (active === t.id ? " is-active" : "") + (t.accent ? " is-accent" : "")} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count != null && <span className={"pp-tab-count" + (t.accent ? " is-accent" : "")}>{t.count}</span>}
          {t.locked && <span className="material-symbols-rounded pp-tab-lock">lock</span>}
        </button>
      ))}
    </nav>
  );
}

/* ============================================================
   ColumnHead
   ============================================================ */
function ColumnHeadV2({ title, count, action, sub }) {
  return (
    <header className="pp-col-head">
      <div>
        <h2>{title}{count != null && <span className="pp-col-count">{count}</span>}</h2>
        {sub && <div className="pp-col-sub">{sub}</div>}
      </div>
      <div className="pp-col-action">{action}</div>
    </header>
  );
}

/* ============================================================
   Merge candidate inline alert
   ============================================================ */
function MergeAlert() {
  return (
    <div className="ma">
      <span className="material-symbols-rounded">merge_type</span>
      <span><b>1 potential duplicate.</b> Margaret Walsh (1902–1989) in your tree shares parents — review?</span>
      <button className="ma-btn">Compare side-by-side</button>
      <button className="ma-dismiss"><span className="material-symbols-rounded">close</span></button>
    </div>
  );
}

Object.assign(window, {
  SuretyMeter, ProvenanceTag, DateValueChip, PlacePill,
  CitationPill, EvidencePeek,
  StagedWritesBanner, FilterRail,
  LifeArcV2, TimebandLane, TimelineV2,
  ConflictCard, FactCardV2,
  SourceCardV2, RelationCardV2,
  HeirloomsPanel, NotesFeed, LineagePath,
  MiniTimeline, MiniSources, MiniRelations,
  EnrichedIdentityHeader, OverviewView, TabBarV2, ColumnHeadV2, MergeAlert,
  FamilyCard, FamilyView,
});
