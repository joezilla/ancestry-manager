/* global React */
const { useState } = React;

function PersonDrawer({ person, onClose }) {
  if (!person) return null;
  const [tab, setTab] = useState("facts");
  return (
    <aside className="drawer">
      <div className="drawer-head">
        <IconButton icon="close" onClick={onClose} title="Close"/>
        <div className="drawer-actions">
          <IconButton icon="edit" title="Edit"/>
          <IconButton icon="attach_file" title="Attach source"/>
          <IconButton icon="more_vert" title="More"/>
        </div>
      </div>
      <div className="drawer-hero">
        <Avatar initials={person.initials} size="xl" tone={person.tone || "primary"}/>
        <div>
          <div className="drawer-given">{person.given}</div>
          <div className="drawer-surname">{person.surname}</div>
          <div className="drawer-meta">
            <span>{person.birth || "?"} – {person.death || (person.living ? "living" : "?")}</span>
            {person.place && <span>· {person.place}</span>}
          </div>
          <div className="drawer-badges">
            <Badge tone={person.status === "verified" ? "success" : person.status === "conflict" ? "warn" : "info"}>
              {person.status === "verified" ? "Verified" : person.status === "conflict" ? "Conflict" : "Imported"}
            </Badge>
            <Badge tone="neutral">{person.sources || 0} sources</Badge>
          </div>
        </div>
      </div>

      <div className="drawer-tabs">
        {["facts", "sources", "relations", "media"].map((t) => (
          <button
            key={t}
            className={"drawer-tab" + (tab === t ? " is-active" : "")}
            onClick={() => setTab(t)}
          >{t}</button>
        ))}
      </div>

      {tab === "facts" && (
        <div className="drawer-body">
          <FactRow icon="cake" label="Born" value={person.birth ? `${person.birth} · ${person.place || "—"}` : "Unknown"} status="verified"/>
          <FactRow icon="favorite" label="Married" value={person.spouse ? `${person.spouse}, ${person.marriage || "—"}` : "—"} status="info"/>
          <FactRow icon="church" label="Baptised" value={person.baptised || "—"} status="info"/>
          <FactRow icon="history_edu" label="Died" value={person.death ? `${person.death} · ${person.deathPlace || "—"}` : "—"} status={person.status === "conflict" ? "warn" : "verified"}/>
          <FactRow icon="map" label="Migration" value={person.migration || "—"} status="info"/>
        </div>
      )}
      {tab === "sources" && (
        <div className="drawer-body">
          <SourceRow title="1901 Irish Census" sub="Cork, Ballincollig DED · household 7" matched/>
          <SourceRow title="Civil birth record" sub="GRO Ireland · vol. 5, p. 412"/>
          <SourceRow title="Family bible scan" sub="Uploaded by Daniel K. · 3 pages"/>
        </div>
      )}
      {tab === "relations" && (
        <div className="drawer-body">
          <RelationRow rel="Father" name="Patrick O'Sullivan" dates="1862–1934"/>
          <RelationRow rel="Mother" name="Ellen Murphy" dates="1865–1928"/>
          <RelationRow rel="Spouse" name="James Kelleher" dates="1889–1956"/>
          <RelationRow rel="Child" name="Daniel O'Sullivan" dates="1920–2001"/>
        </div>
      )}
      {tab === "media" && (
        <div className="drawer-body drawer-media">
          <div className="media-thumb"></div>
          <div className="media-thumb"></div>
          <div className="media-thumb"></div>
          <div className="media-thumb media-add">
            <span className="material-symbols-rounded">add</span>
            Upload
          </div>
        </div>
      )}
    </aside>
  );
}

function FactRow({ icon, label, value, status }) {
  return (
    <div className="fact-row">
      <span className={`fact-ic fact-ic-${status}`}><span className="material-symbols-rounded">{icon}</span></span>
      <div className="fact-text">
        <div className="fact-label">{label}</div>
        <div className="fact-value">{value}</div>
      </div>
    </div>
  );
}
function SourceRow({ title, sub, matched }) {
  return (
    <div className="src-row">
      <span className="material-symbols-rounded src-ic">collections_bookmark</span>
      <div>
        <div className="src-title">{title}</div>
        <div className="src-sub">{sub}</div>
      </div>
      {matched && <Badge tone="success">match</Badge>}
    </div>
  );
}
function RelationRow({ rel, name, dates }) {
  return (
    <div className="rel-row">
      <span className="rel-label">{rel}</span>
      <div className="rel-body">
        <div className="rel-name">{name}</div>
        <div className="rel-dates">{dates}</div>
      </div>
      <IconButton icon="open_in_new" title="Open"/>
    </div>
  );
}

Object.assign(window, { PersonDrawer });
