/* global React, PEOPLE_V2, PERSON_V2, PROVENANCE, Avatar, ProvenanceTag, SuretyControl */
/* ============================================================
   AddRelativeModal — quick-add for parent / child / sibling / spouse
   Reusable, parameterized by `kind`.
   - Two modes: pick from tree, or create new
   - Common: relationship details (surety, qualifier, reasoning, mirror)
   ============================================================ */
const { useState: useS_ARM, useMemo: useMem_ARM } = React;

const ADD_REL_CONFIG = {
  parent: {
    title: "Add a parent",
    sub: "A parent of Margaret — biological, adoptive, or step.",
    icon: "family_restroom",
    placeholderNew: 'Patrick · Walsh · 1862',
    qualifierHint: "When did this relationship hold? e.g. 1894 (Margaret's birth) → 1939 (his death).",
    mirrorKind: "child",
    mirrorVerb: "as Margaret's parent",
  },
  child: {
    title: "Add a child",
    sub: "A child of Margaret — biological, adopted, or step.",
    icon: "child_care",
    placeholderNew: "Catherine · Kelleher · 1918",
    qualifierHint: "Birth year onward. Auto-mirror records Margaret as this person's parent.",
    mirrorKind: "parent",
    mirrorVerb: "as Margaret's child",
  },
  sibling: {
    title: "Add a sibling",
    sub: "A brother, sister, half-sibling, or step-sibling.",
    icon: "groups",
    placeholderNew: "Thomas · Walsh · 1896",
    qualifierHint: "Qualifiers are optional for siblings — surety and citations matter most.",
    mirrorKind: "sibling",
    mirrorVerb: "as Margaret's sibling",
  },
};

function AddRelativeModal({ open, kind, onClose, onSave }) {
  const cfg = ADD_REL_CONFIG[kind] || ADD_REL_CONFIG.parent;
  const [mode, setMode] = useS_ARM("existing"); // existing | new
  const [query, setQuery] = useS_ARM("");
  const [selectedId, setSelectedId] = useS_ARM(null);

  // new-person fields
  const [given, setGiven] = useS_ARM("");
  const [surname, setSurname] = useS_ARM("");
  const [birth, setBirth] = useS_ARM("");
  const [death, setDeath] = useS_ARM("");
  const [sex, setSex] = useS_ARM("unknown");

  // relationship details
  const [surety, setSurety] = useS_ARM("medium");
  const [qStart, setQStart] = useS_ARM("");
  const [qEnd, setQEnd] = useS_ARM("");
  const [qReason, setQReason] = useS_ARM("");
  const [reasoning, setReasoning] = useS_ARM("");
  const [mirror, setMirror] = useS_ARM(true);

  const reset = () => {
    setMode("existing"); setQuery(""); setSelectedId(null);
    setGiven(""); setSurname(""); setBirth(""); setDeath(""); setSex("unknown");
    setSurety("medium"); setQStart(""); setQEnd(""); setQReason("");
    setReasoning(""); setMirror(true);
  };

  const candidates = useMem_ARM(() => {
    const q = query.trim().toLowerCase();
    return Object.entries(PEOPLE_V2)
      .filter(([k]) => k !== "P-MARGARET")
      .filter(([, p]) => !q || `${p.given} ${p.surname} ${p.lifespan}`.toLowerCase().includes(q))
      .slice(0, 6);
  }, [query]);

  if (!open) return null;

  const selectedPerson = selectedId ? PEOPLE_V2[selectedId] : null;
  const canSave = mode === "existing"
    ? !!selectedId
    : given.trim().length > 0;

  const close = () => { reset(); onClose?.(); };
  const save = () => {
    onSave?.({
      mode, kind,
      personId: selectedId,
      newPerson: mode === "new" ? { given, surname, birth, death, sex } : null,
      surety,
      qualifier: { start_time: qStart, end_time: qEnd, end_reason: qReason },
      reasoning,
      mirror,
    });
    reset();
  };

  return (
    <div className="scrim pum-scrim arm-scrim" onClick={close}>
      <div className="pum arm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <header className="pum-head arm-head">
          <div>
            <div className="pum-overline">
              <span className="material-symbols-rounded">{cfg.icon}</span>
              {cfg.title}
            </div>
            <h2>Who joins Margaret's family?</h2>
            <p>{cfg.sub}</p>
          </div>
          <button className="pum-close" onClick={close} aria-label="Close">
            <span className="material-symbols-rounded">close</span>
          </button>
        </header>

        {/* Mode toggle */}
        <div className="arm-mode">
          <button
            type="button"
            className={"arm-mode-btn" + (mode === "existing" ? " is-active" : "")}
            onClick={() => setMode("existing")}
          >
            <span className="material-symbols-rounded">person_search</span>
            From your tree
            <span className="arm-mode-hint">already recorded</span>
          </button>
          <button
            type="button"
            className={"arm-mode-btn" + (mode === "new" ? " is-active" : "")}
            onClick={() => setMode("new")}
          >
            <span className="material-symbols-rounded">person_add</span>
            Create new
            <span className="arm-mode-hint">add a person + this link</span>
          </button>
        </div>

        <div className="pum-body arm-body">
          {mode === "existing" && (
            <section className="arm-section">
              {!selectedPerson ? (
                <div className="pp-picker">
                  <div className="pp-input">
                    <span className="material-symbols-rounded">person_search</span>
                    <input
                      autoFocus
                      type="text"
                      placeholder="Search by name or year…"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    <span className="pp-input-hint mono">{candidates.length} match{candidates.length !== 1 ? "es" : ""}</span>
                  </div>
                  <div className="pp-list">
                    {candidates.map(([k, p]) => (
                      <button key={k} type="button" className="pp-item" onClick={() => setSelectedId(k)}>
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
                          <div>No one in this tree matches "{query}".</div>
                          <button type="button" className="pp-new" onClick={() => { setMode("new"); setGiven(query); }}>
                            Create "{query}" as a new person
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="pp-row arm-selected">
                  <Avatar initials={selectedPerson.initials} size="md" tone={selectedPerson.tone}/>
                  <div className="pp-row-body">
                    <div className="pp-row-name">
                      <span className="pp-row-given">{selectedPerson.given}</span>{" "}
                      <span className="pp-row-surname">{selectedPerson.surname}</span>
                    </div>
                    <div className="pp-row-dates mono">{selectedPerson.lifespan}</div>
                  </div>
                  <button type="button" className="pp-row-swap" onClick={() => setSelectedId(null)}>
                    <span className="material-symbols-rounded">swap_horiz</span>Change
                  </button>
                </div>
              )}
            </section>
          )}

          {mode === "new" && (
            <section className="arm-section arm-new">
              <div className="arm-new-grid">
                <label className="ef-field">
                  <span className="ef-l">Given name(s)</span>
                  <input type="text" value={given} onChange={(e) => setGiven(e.target.value)} placeholder="e.g. Patrick"/>
                </label>
                <label className="ef-field">
                  <span className="ef-l">Surname at birth</span>
                  <input type="text" value={surname} onChange={(e) => setSurname(e.target.value)} placeholder="e.g. Walsh"/>
                </label>
                <label className="ef-field">
                  <span className="ef-l">Birth year <span className="ef-hint">approximate is fine</span></span>
                  <input type="text" value={birth} onChange={(e) => setBirth(e.target.value)} placeholder="e.g. 1862 or c. 1860"/>
                </label>
                <label className="ef-field">
                  <span className="ef-l">Death year <span className="ef-hint">leave blank if living</span></span>
                  <input type="text" value={death} onChange={(e) => setDeath(e.target.value)} placeholder="e.g. 1939"/>
                </label>
              </div>
              <div className="arm-sex">
                <span className="ef-l">Sex as recorded</span>
                <div className="arm-sex-row">
                  {[
                    { id: "female",  label: "Female",  icon: "female" },
                    { id: "male",    label: "Male",    icon: "male" },
                    { id: "other",   label: "Other",   icon: "transgender" },
                    { id: "unknown", label: "Unknown", icon: "help" },
                  ].map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      className={"arm-sex-opt" + (sex === opt.id ? " is-active" : "")}
                      onClick={() => setSex(opt.id)}
                    >
                      <span className="material-symbols-rounded">{opt.icon}</span>
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="arm-new-hint">
                <span className="material-symbols-rounded">tips_and_updates</span>
                Rootline will create a new Person record with a fresh <span className="mono">P-…</span> ID. You can flesh out facts, sources, and other relationships from their profile later.
              </div>
            </section>
          )}

          {/* Relationship details */}
          <section className="arm-section arm-details">
            <header className="arm-section-h">
              <span className="material-symbols-rounded">link</span>
              <div>
                <h3>Relationship details</h3>
                <p>Saved with this link only — each direction keeps its own surety + provenance.</p>
              </div>
            </header>

            <div className="arm-detail-grid">
              <div>
                <span className="ef-l">Surety of this link</span>
                <SuretyControl value={surety} onChange={setSurety} label={false}/>
              </div>
            </div>

            <div className="arm-block">
              <div className="ef-l">Active period <span className="ef-hint">optional</span></div>
              <div className="arm-qualifier">
                <input type="text" value={qStart} onChange={(e) => setQStart(e.target.value)} placeholder="From"/>
                <span className="material-symbols-rounded">east</span>
                <input type="text" value={qEnd} onChange={(e) => setQEnd(e.target.value)} placeholder="To"/>
                <input type="text" value={qReason} onChange={(e) => setQReason(e.target.value)} placeholder='Reason ended (e.g. "his death")'/>
              </div>
              <div className="arm-qualifier-hint">{cfg.qualifierHint}</div>
            </div>

            <label className="arm-block">
              <span className="ef-l">
                <span className="material-symbols-rounded" style={{fontSize:14,color:"var(--tertiary-50)",verticalAlign:-2,marginRight:4}}>psychology</span>
                Reasoning <span className="ef-hint">optional · required when surety differs from cited evidence</span>
              </span>
              <textarea
                rows="2"
                value={reasoning}
                onChange={(e) => setReasoning(e.target.value)}
                placeholder="Why this link? Any context."
              />
            </label>

            <label className="rec-mirror arm-mirror">
              <input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)}/>
              <span>
                <b>Auto-create reverse link</b>
                <span>
                  Also record this on{" "}
                  <b>{mode === "existing" ? (selectedPerson ? `${selectedPerson.given} ${selectedPerson.surname}` : "the linked person") : (given || "the new person")}</b>{" "}
                  as a <span className="rec-mirror-kind">"{cfg.mirrorKind}"</span> relationship {cfg.mirrorVerb}.
                </span>
              </span>
            </label>
          </section>
        </div>

        <footer className="pum-foot arm-foot">
          <div className="pum-foot-l">
            <ProvenanceTag provenance={PROVENANCE.HUMAN}/>
            <span>added by you · joins Margaret's family</span>
          </div>
          <div className="pum-foot-r">
            <button type="button" className="pum-btn pum-btn-ghost" onClick={close}>Cancel</button>
            <button type="button" className="pum-btn pum-btn-primary" onClick={save} disabled={!canSave}>
              <span className="material-symbols-rounded">person_add</span>
              {mode === "new" ? "Create &amp; link" : "Add to family"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

Object.assign(window, { AddRelativeModal, ADD_REL_CONFIG });
