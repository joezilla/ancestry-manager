/* global React, PEOPLE_V2, SOURCES_V2, PROVENANCE, Avatar, SuretyControl, EvidenceChips, ProvenanceFooter */
/* ============================================================
   Relationships edit — edits the Relation shape (per data-model)
   - other_id, kind, surety, evidence_refs, qualifiers, reasoning
   - Reverse-link auto-mirror checkbox
   ============================================================ */

const REL_KINDS = [
  { id: "parent",    label: "Parent",     icon: "family_restroom" },
  { id: "child",     label: "Child",      icon: "child_care" },
  { id: "spouse",    label: "Spouse",     icon: "favorite" },
  { id: "partner",   label: "Partner",    icon: "diversity_1" },
  { id: "sibling",   label: "Sibling",    icon: "groups" },
  { id: "guardian",  label: "Guardian",   icon: "shield_person" },
  { id: "ward",      label: "Ward",       icon: "supervised_user_circle" },
  { id: "godparent", label: "Godparent",  icon: "church" },
  { id: "godchild",  label: "Godchild",   icon: "water_drop" },
];

const KIND_PAIRS = {
  parent: "child", child: "parent",
  spouse: "spouse", partner: "partner",
  sibling: "sibling",
  guardian: "ward", ward: "guardian",
  godparent: "godchild", godchild: "godparent",
};

/* ============================================================
   PersonPicker — search + select from PEOPLE_V2
   ============================================================ */
function PersonPicker({ value, onChange, exclude = [] }) {
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const selected = value && PEOPLE_V2[value];

  const candidates = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.entries(PEOPLE_V2)
      .filter(([key]) => !exclude.includes(key) && key !== "P-MARGARET")
      .filter(([, p]) => !q || `${p.given} ${p.surname} ${p.lifespan}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [query, exclude]);

  if (selected && !open) {
    return (
      <div className="pp-row">
        <Avatar initials={selected.initials} size="sm" tone={selected.tone}/>
        <div className="pp-row-body">
          <div className="pp-row-name">
            <span className="pp-row-given">{selected.given}</span>{" "}
            <span className="pp-row-surname">{selected.surname}</span>
          </div>
          <div className="pp-row-dates mono">{selected.lifespan}</div>
        </div>
        <button type="button" className="pp-row-swap" onClick={() => setOpen(true)}>
          <span className="material-symbols-rounded">swap_horiz</span>Change
        </button>
      </div>
    );
  }

  return (
    <div className="pp-picker">
      <div className="pp-input">
        <span className="material-symbols-rounded">person_search</span>
        <input
          autoFocus
          type="text"
          placeholder="Search Margaret's tree — name or year…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="pp-input-hint mono">{candidates.length} match{candidates.length !== 1 ? "es" : ""}</span>
      </div>
      <div className="pp-list">
        {candidates.map(([key, p]) => (
          <button
            key={key}
            type="button"
            className="pp-item"
            onClick={() => { onChange(key); setOpen(false); setQuery(""); }}
          >
            <Avatar initials={p.initials} size="sm" tone={p.tone}/>
            <span className="pp-item-name">
              <span className="pp-row-given">{p.given}</span>{" "}
              <span className="pp-row-surname">{p.surname}</span>
              {p.maiden && <span className="pp-item-maiden">(née {p.maiden})</span>}
            </span>
            <span className="pp-item-dates mono">{p.lifespan}</span>
          </button>
        ))}
        {candidates.length === 0 && (
          <div className="pp-empty">
            <span className="material-symbols-rounded">person_add</span>
            <div>
              <div>No one in this tree matches.</div>
              <button type="button" className="pp-new">Create new person from "{query}"</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================
   QualifierEditor — start_time / end_time
   ============================================================ */
function QualifierEditor({ value = {}, onChange, hint }) {
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div className="qe">
      <div className="qe-fields">
        <label className="qe-field">
          <span className="ef-l">Started</span>
          <input
            type="text"
            placeholder="YYYY or YYYY-MM-DD"
            value={value.start_time || ""}
            onChange={(e) => set({ start_time: e.target.value })}
          />
        </label>
        <span className="qe-arr"><span className="material-symbols-rounded">east</span></span>
        <label className="qe-field">
          <span className="ef-l">Ended</span>
          <input
            type="text"
            placeholder="YYYY or 'ongoing'"
            value={value.end_time || ""}
            onChange={(e) => set({ end_time: e.target.value })}
          />
        </label>
        <label className="qe-field qe-field-grow">
          <span className="ef-l">Reason ended <span className="ef-hint">optional</span></span>
          <input
            type="text"
            placeholder='e.g. "his death", "divorced", "adoption"'
            value={value.end_reason || ""}
            onChange={(e) => set({ end_reason: e.target.value })}
          />
        </label>
      </div>
      {hint && <div className="qe-hint">{hint}</div>}
    </div>
  );
}

/* ============================================================
   RelationKindPicker — segmented options
   ============================================================ */
function RelationKindPicker({ value, onChange, kinds }) {
  const opts = kinds || REL_KINDS;
  return (
    <div className="rk">
      {opts.map(k => (
        <button
          key={k.id}
          type="button"
          className={"rk-opt" + (value === k.id ? " is-active" : "")}
          onClick={() => onChange(k.id)}
        >
          <span className="material-symbols-rounded">{k.icon}</span>
          {k.label}
        </button>
      ))}
    </div>
  );
}

/* ============================================================
   RelationEditCard — full Conclusion-shape editor for one relation
   ============================================================ */
function RelationEditCard({ entry, onChange, onDelete, kinds, locked, defaultLabel }) {
  const set = (patch) => onChange({ ...entry, ...patch });
  const other = PEOPLE_V2[entry.other];
  const reverseKind = KIND_PAIRS[entry.kind] || entry.kind;
  return (
    <article className={"rec fc-surety-" + (entry.surety || "medium") + (entry.staged ? " is-staged" : "")}>
      <header className="rec-h">
        <div className="rec-h-l">
          <span className="rec-id mono">{entry.id}</span>
          {entry.staged && <span className="rec-stage"><span className="material-symbols-rounded">auto_awesome</span>AI-staged</span>}
        </div>
        {onDelete && (
          <button type="button" className="rec-del" onClick={onDelete} title="Remove this link">
            <span className="material-symbols-rounded">delete</span>
          </button>
        )}
      </header>

      <div className="rec-body">
        <div className="rec-block">
          <div className="ef-l rec-block-l">{defaultLabel || "Linked person"}</div>
          <PersonPicker
            value={entry.other}
            onChange={(id) => set({ other: id })}
          />
        </div>

        {!locked && (
          <div className="rec-block">
            <div className="ef-l rec-block-l">Kind of relationship</div>
            <RelationKindPicker
              value={entry.kind}
              onChange={(k) => set({ kind: k })}
              kinds={kinds}
            />
          </div>
        )}

        <div className="rec-block">
          <div className="ef-l rec-block-l">
            Active period <span className="ef-hint">when the relationship held — optional</span>
          </div>
          <QualifierEditor
            value={entry.qualifier_obj || {}}
            onChange={(q) => set({ qualifier_obj: q })}
          />
        </div>

        <label className="rec-block">
          <span className="ef-l rec-block-l">
            <span className="material-symbols-rounded" style={{fontSize:14,marginRight:4,color:"var(--tertiary-50)",verticalAlign:-2}}>psychology</span>
            Reasoning <span className="ef-hint">required when surety differs from cited evidence</span>
          </span>
          <textarea
            value={entry.reasoning || ""}
            onChange={(e) => set({ reasoning: e.target.value })}
            placeholder="Why this link?"
          />
        </label>
      </div>

      <footer className="rec-f">
        <SuretyControl value={entry.surety || "medium"} onChange={(s) => set({ surety: s })}/>
        <EvidenceChips
          refs={entry.evidence || []}
          onRemove={(r) => set({ evidence: (entry.evidence || []).filter(x => x !== r) })}
        />
        <label className="rec-mirror">
          <input
            type="checkbox"
            checked={entry.mirror !== false}
            onChange={(e) => set({ mirror: e.target.checked })}
          />
          <span>
            <b>Auto-create reverse link</b>
            <span>
              Also record this on{" "}
              <b>{other ? `${other.given} ${other.surname}` : "the other person"}</b>{" "}
              as a <span className="rec-mirror-kind">"{reverseKind}"</span> relationship. Each direction keeps its own surety + provenance.
            </span>
          </span>
        </label>
        {entry.created && <ProvenanceFooter created={entry.created} updated={entry.updated}/>}
      </footer>
    </article>
  );
}

/* ============================================================
   RelEditSection — wraps a group with title + add button
   ============================================================ */
function RelEditSection({ icon, title, sub, kind, entries, onAdd, onChange, onDelete, kinds, locked }) {
  return (
    <section className="es">
      <header className="es-h">
        <div className="es-h-l">
          <span className="es-ic"><span className="material-symbols-rounded">{icon}</span></span>
          <div>
            <h2>{title}</h2>
            {sub && <p>{sub}</p>}
          </div>
        </div>
        <button type="button" className="btn btn-tonal" onClick={onAdd}>
          <span className="material-symbols-rounded">person_add</span>Add
        </button>
      </header>
      <div className="es-body">
        {entries.length === 0 ? (
          <div className="rec-empty">
            <span className="material-symbols-rounded">family_restroom</span>
            <p>None recorded yet. Add the first one to start building this part of the family.</p>
            <button type="button" className="rec-empty-btn" onClick={onAdd}>
              <span className="material-symbols-rounded">person_add</span>
              Add a {title.toLowerCase().replace(/s$/, "")}
            </button>
          </div>
        ) : (
          entries.map(e => (
            <RelationEditCard
              key={e.id}
              entry={e}
              onChange={(next) => onChange(e.id, next)}
              onDelete={() => onDelete(e.id)}
              kinds={kinds}
              locked={locked}
              defaultLabel={title.replace(/s$/, "")}
            />
          ))
        )}
      </div>
    </section>
  );
}

Object.assign(window, {
  REL_KINDS, KIND_PAIRS,
  PersonPicker, QualifierEditor, RelationKindPicker,
  RelationEditCard, RelEditSection,
});
