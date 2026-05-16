/* global React, PERSON_V2, PEOPLE_V2, PLACES, SOURCES_V2, PROVENANCE, SuretyMeter, ProvenanceTag, CitationPill, DateValueChip, PlacePill, IconButton, Button, Avatar */
/* ============================================================
   Person Profile · Edit view
   Edits the *Conclusion* shape behind each field — not flat strings.
   ============================================================ */
const { useState, useMemo } = React;

/* ============================================================
   SURETY CONTROL — clickable 5-bar selector
   ============================================================ */
const SURETY_LEVELS_C = ["negligible", "low", "medium", "high", "certain"];
function SuretyControl({ value = "medium", onChange, label = true }) {
  const idx = SURETY_LEVELS_C.indexOf(value) + 1;
  return (
    <div className="sc">
      {label && <span className="sc-l">Surety</span>}
      <div className="sc-meter" role="radiogroup">
        {SURETY_LEVELS_C.map((lvl, i) => (
          <button
            key={lvl}
            type="button"
            role="radio"
            aria-checked={lvl === value}
            className={"sc-bar" + (i < idx ? " is-on" : "") + (lvl === value ? " is-active" : "") + ` sc-tone-${lvl}`}
            style={{ height: 6 + i * 3 }}
            onClick={() => onChange(lvl)}
            title={lvl}
          />
        ))}
      </div>
      <span className={`sc-val sm-tone-${value}`}>{value}</span>
    </div>
  );
}

/* ============================================================
   DATE VALUE EDITOR
   ============================================================ */
const PRECISIONS = [
  { id: "exact",   label: "On",      icon: "event" },
  { id: "circa",   label: "Around",  icon: "blur_on" },
  { id: "before",  label: "Before",  icon: "arrow_back" },
  { id: "after",   label: "After",   icon: "arrow_forward" },
  { id: "between", label: "Between", icon: "compare_arrows" },
];

function DateValueEditor({ value = {}, onChange }) {
  const p = value.precision || "exact";
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div className="dve">
      <div className="dve-prec">
        {PRECISIONS.map(opt => (
          <button
            key={opt.id}
            type="button"
            className={"dve-prec-btn" + (p === opt.id ? " is-active" : "")}
            onClick={() => set({ precision: opt.id })}
          >
            <span className="material-symbols-rounded">{opt.icon}</span>
            {opt.label}
          </button>
        ))}
      </div>
      <div className="dve-inputs">
        {p === "between" ? (
          <>
            <label className="dve-field">
              <span className="dve-l">From</span>
              <input type="text" placeholder="YYYY or YYYY-MM-DD" value={value.from || ""} onChange={(e) => set({ from: e.target.value })}/>
            </label>
            <label className="dve-field">
              <span className="dve-l">To</span>
              <input type="text" placeholder="YYYY or YYYY-MM-DD" value={value.to || ""} onChange={(e) => set({ to: e.target.value })}/>
            </label>
          </>
        ) : (
          <>
            <label className="dve-field dve-field-grow">
              <span className="dve-l">{p === "exact" ? "Date" : p === "circa" ? "Around year" : "Year"}</span>
              <input
                type="text"
                placeholder={p === "exact" ? "YYYY-MM-DD or DD MMM YYYY" : "YYYY"}
                value={value.value || ""}
                onChange={(e) => set({ value: e.target.value })}
              />
            </label>
            {p === "circa" && (
              <label className="dve-field dve-field-sm">
                <span className="dve-l">± years</span>
                <input
                  type="number"
                  min="0"
                  placeholder="5"
                  value={value.tolerance_years || ""}
                  onChange={(e) => set({ tolerance_years: e.target.value ? parseInt(e.target.value, 10) : null })}
                />
              </label>
            )}
          </>
        )}
      </div>
      {value.value || value.from ? (
        <div className="dve-preview">
          Will display as <DateValueChip value={{ ...value, display: previewDisplay(value) }}/>
        </div>
      ) : null}
    </div>
  );
}

function previewDisplay(v) {
  if (v.precision === "between") return `${v.from || "?"} – ${v.to || "?"}`;
  return v.value || "—";
}

/* ============================================================
   PLACE EDITOR — text input with PL-id mock
   ============================================================ */
function PlaceEditor({ value, onChange }) {
  const place = PLACES[value];
  return (
    <div className="ple">
      <span className="material-symbols-rounded ple-ic">location_on</span>
      <input
        type="text"
        className="ple-input"
        placeholder="Search or enter a place…"
        value={place?.name || value || ""}
        onChange={(e) => onChange(e.target.value)}
      />
      {place && <span className="ple-id mono">{place.id}</span>}
    </div>
  );
}

/* ============================================================
   EVIDENCE CHIPS — show + add
   ============================================================ */
function EvidenceChips({ refs = [], onRemove, onAdd }) {
  return (
    <div className="ec">
      <span className="ec-l">Citations</span>
      <div className="ec-list">
        {refs.length === 0 && <span className="ec-empty">No citation yet — Rootline recommends ≥ 1 source per fact.</span>}
        {refs.map(r => {
          const [src, evId] = r.split("#");
          const source = SOURCES_V2.find(s => s.id === src);
          return (
            <span key={r} className="ec-pill">
              <span className={`ct-thumb ct-thumb-${source?.thumb || "doc"}`}>
                <span className="material-symbols-rounded">{
                  source?.thumb === "marriage" ? "favorite" :
                  source?.thumb === "census" ? "table_view" :
                  source?.thumb === "parish" ? "menu_book" :
                  source?.thumb === "ship" ? "directions_boat" : "local_florist"
                }</span>
              </span>
              <span className="ec-pill-l">{source?.title?.split(",")[0] || src}</span>
              <button type="button" className="ec-x" onClick={() => onRemove?.(r)}>
                <span className="material-symbols-rounded">close</span>
              </button>
            </span>
          );
        })}
        <button type="button" className="ec-add" onClick={onAdd}>
          <span className="material-symbols-rounded">add</span>Cite source
        </button>
      </div>
    </div>
  );
}

/* ============================================================
   PROVENANCE FOOTER (read-only on a Conclusion card)
   ============================================================ */
function ProvenanceFooter({ created, updated }) {
  return (
    <div className="pf">
      <span className="pf-l">Provenance</span>
      <span className="pf-row">
        <ProvenanceTag provenance={created.by}/>
        <span className="pf-sep">created</span>
        <span className="mono">{created.when}</span>
      </span>
      {updated && (
        <span className="pf-row">
          <ProvenanceTag provenance={updated.by}/>
          <span className="pf-sep">updated</span>
          <span className="mono">{updated.when}</span>
        </span>
      )}
    </div>
  );
}

/* ============================================================
   CONCLUSION CARD — wraps any single Conclusion under edit
   ============================================================ */
function ConclusionCard({
  id, label, preferred, onTogglePreferred, onDelete, surety, onSurety,
  children, evidence, onAddEvidence, onRemoveEvidence,
  reasoning, onReasoning, reasoningHint,
  created, updated, tone,
}) {
  return (
    <article className={"cc " + (preferred ? "is-preferred " : "") + (tone ? `cc-tone-${tone} ` : "") + `fc-surety-${surety}`}>
      <header className="cc-h">
        <div className="cc-h-l">
          <span className="cc-id mono">{id}</span>
          {label && <span className="cc-label">{label}</span>}
        </div>
        <div className="cc-h-r">
          <button
            type="button"
            className={"cc-pref" + (preferred ? " is-on" : "")}
            onClick={onTogglePreferred}
            aria-pressed={preferred}
          >
            <span className="material-symbols-rounded">{preferred ? "check_circle" : "radio_button_unchecked"}</span>
            Preferred
          </button>
          {onDelete && (
            <button type="button" className="cc-del" onClick={onDelete} title="Remove this interpretation">
              <span className="material-symbols-rounded">delete</span>
            </button>
          )}
        </div>
      </header>

      <div className="cc-body">{children}</div>

      <footer className="cc-f">
        <SuretyControl value={surety} onChange={onSurety}/>
        {reasoning != null && (
          <label className="cc-reason">
            <span className="cc-reason-l">
              <span className="material-symbols-rounded">psychology</span>
              Reasoning {reasoningHint && <span className="cc-reason-hint">{reasoningHint}</span>}
            </span>
            <textarea
              value={reasoning}
              onChange={(e) => onReasoning(e.target.value)}
              placeholder="Why this surety? Required when surety diverges from underlying evidence."
            />
          </label>
        )}
        <EvidenceChips refs={evidence} onAdd={onAddEvidence} onRemove={onRemoveEvidence}/>
        {created && <ProvenanceFooter created={created} updated={updated}/>}
      </footer>
    </article>
  );
}

/* ============================================================
   SECTION wrapper
   ============================================================ */
function EditSection({ icon, title, sub, children, action }) {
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
        {action && <div className="es-action">{action}</div>}
      </header>
      <div className="es-body">{children}</div>
    </section>
  );
}

/* ============================================================
   NAME-FORM CARD — single name conclusion
   ============================================================ */
const NAME_FORMS = [
  { id: "maiden",     label: "Maiden / birth" },
  { id: "married",    label: "Married" },
  { id: "anglicized", label: "Anglicized" },
  { id: "diminutive", label: "Diminutive" },
  { id: "religious",  label: "Religious" },
  { id: "other",      label: "Other" },
];

function NameFormCard({ entry, isOnly, onChange, onDelete, onTogglePreferred }) {
  const set = (patch) => onChange({ ...entry, ...patch });
  return (
    <ConclusionCard
      id={entry.id}
      label={NAME_FORMS.find(f => f.id === entry.form)?.label}
      preferred={entry.preferred}
      onTogglePreferred={onTogglePreferred}
      onDelete={isOnly ? null : onDelete}
      surety={entry.surety}
      onSurety={(s) => set({ surety: s })}
      evidence={entry.evidence}
      onAddEvidence={() => {}}
      onRemoveEvidence={(r) => set({ evidence: entry.evidence.filter(x => x !== r) })}
      created={entry.created}
      updated={entry.updated}
      tone={entry.form === "married" ? "amber" : entry.form === "maiden" ? "primary" : "neutral"}
    >
      <div className="nf-grid">
        <label className="ef-field">
          <span className="ef-l">Name</span>
          <input
            type="text"
            value={entry.value}
            onChange={(e) => set({ value: e.target.value })}
            placeholder="As you'd write it on this form"
          />
        </label>
        <label className="ef-field ef-field-sm">
          <span className="ef-l">Form</span>
          <select value={entry.form} onChange={(e) => set({ form: e.target.value })}>
            {NAME_FORMS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </label>
      </div>
      <div className="nf-when">
        <span className="ef-l">When in use</span>
        <DateValueEditor value={entry.date || { precision: "after" }} onChange={(d) => set({ date: d })}/>
      </div>
    </ConclusionCard>
  );
}

/* ============================================================
   SEX EDITOR — separate, with as-recorded preservation
   ============================================================ */
const SEX_OPTIONS = [
  { id: "female",  label: "Female",  icon: "female" },
  { id: "male",    label: "Male",    icon: "male" },
  { id: "other",   label: "Other",   icon: "transgender" },
  { id: "unknown", label: "Unknown", icon: "help" },
];

function SexEditor({ value, onChange }) {
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <article className={"cc fc-surety-" + value.surety}>
      <header className="cc-h">
        <div className="cc-h-l">
          <span className="cc-id mono">CO-SEX</span>
          <span className="cc-label">Recorded sex</span>
        </div>
      </header>
      <div className="cc-body">
        <div className="sx">
          {SEX_OPTIONS.map(opt => (
            <button
              key={opt.id}
              type="button"
              className={"sx-opt" + (value.value === opt.id ? " is-active" : "")}
              onClick={() => set({ value: opt.id })}
            >
              <span className="material-symbols-rounded">{opt.icon}</span>
              {opt.label}
            </button>
          ))}
        </div>
        <label className="ef-field">
          <span className="ef-l">As literally recorded
            <span className="ef-hint">Preserved verbatim — Rootline never silently autocorrects this</span>
          </span>
          <input
            type="text"
            value={value.as_recorded || ""}
            placeholder={'e.g. "F", "femme", "Female (1901 Census)"'}
            onChange={(e) => set({ as_recorded: e.target.value })}
          />
        </label>
      </div>
      <footer className="cc-f">
        <SuretyControl value={value.surety} onChange={(s) => set({ surety: s })}/>
        <EvidenceChips refs={value.evidence} onRemove={(r) => set({ evidence: value.evidence.filter(x => x !== r) })}/>
        <ProvenanceFooter created={value.created} updated={value.updated}/>
      </footer>
    </article>
  );
}

/* ============================================================
   VITAL CONCLUSION (born / died)
   ============================================================ */
function VitalConclusionCard({ entry, isOnly, onChange, onDelete, onTogglePreferred, kind }) {
  const set = (patch) => onChange({ ...entry, ...patch });
  return (
    <ConclusionCard
      id={entry.id}
      label={entry.source}
      preferred={entry.preferred}
      onTogglePreferred={onTogglePreferred}
      onDelete={isOnly ? null : onDelete}
      surety={entry.surety}
      onSurety={(s) => set({ surety: s })}
      evidence={entry.evidence}
      onAddEvidence={() => {}}
      onRemoveEvidence={(r) => set({ evidence: entry.evidence.filter(x => x !== r) })}
      reasoning={entry.reasoning}
      onReasoning={(t) => set({ reasoning: t })}
      reasoningHint="required when surety differs from cited evidence"
      created={entry.created}
      updated={entry.updated}
    >
      <DateValueEditor value={entry.date || { precision: "exact" }} onChange={(d) => set({ date: d })}/>
      <label className="ef-field" style={{ marginTop: 14 }}>
        <span className="ef-l">{kind === "born" ? "Birth place" : "Place"}</span>
        <PlaceEditor value={entry.place} onChange={(v) => set({ place: v })}/>
      </label>
      {kind === "died" && (
        <label className="ef-field" style={{ marginTop: 14 }}>
          <span className="ef-l">Cause / note <span className="ef-hint">free text</span></span>
          <input
            type="text"
            value={entry.note || ""}
            onChange={(e) => set({ note: e.target.value })}
            placeholder='e.g. "Carney Hospital · age 78"'
          />
        </label>
      )}
    </ConclusionCard>
  );
}

/* ============================================================
   LIVING TOGGLE
   ============================================================ */
function LivingToggle({ checked, onChange }) {
  return (
    <button
      type="button"
      className={"lt" + (checked ? " is-on" : "")}
      onClick={() => onChange(!checked)}
      role="switch"
      aria-checked={checked}
    >
      <span className="lt-thumb"/>
      <span className="lt-l">{checked ? "Currently living" : "Mark as still living"}</span>
      <span className="lt-hint">
        {checked
          ? "Death details hidden · profile shown as 'living' on public-tree exports."
          : "Toggle on if this person is alive — hides death fields and gates from public view."}
      </span>
    </button>
  );
}

/* ============================================================
   EDIT HEADER — breadcrumb + status
   ============================================================ */
function EditHeader({ person, saveStatus }) {
  return (
    <header className="eh">
      <div className="eh-inner">
        <a href="profile-v2.html" className="eh-back">
          <span className="material-symbols-rounded">arrow_back</span>
        </a>
        <div className="eh-bread">
          <a href="profile-v2.html" className="eh-bread-name">
            <Avatar initials={person.initials} size="xs" tone={person.tone}/>
            <span>{person.given} {person.surname}</span>
          </a>
          <span className="material-symbols-rounded eh-sep">chevron_right</span>
          <span className="eh-bread-here">Edit core profile</span>
        </div>
        <div className="eh-status">
          {saveStatus === "dirty" && (
            <span className="eh-status-dirty">
              <span className="eh-dot"/>
              Unsaved changes
            </span>
          )}
          {saveStatus === "saved" && (
            <span className="eh-status-saved">
              <span className="material-symbols-rounded">check_circle</span>
              All changes saved
            </span>
          )}
        </div>
      </div>
    </header>
  );
}

/* ============================================================
   SAVE BAR — sticky bottom
   ============================================================ */
function SaveBar({ changeCount, onSave, onDiscard, onPreview }) {
  return (
    <div className="sb">
      <div className="sb-inner">
        <div className="sb-l">
          <span className="sb-count">{changeCount}</span>
          <div>
            <div className="sb-msg">pending change{changeCount !== 1 ? "s" : ""}</div>
            <div className="sb-sub">Saved as <b>You (human)</b> · these will appear in Margaret's edit history</div>
          </div>
        </div>
        <div className="sb-r">
          <button type="button" className="sb-btn sb-btn-ghost" onClick={onPreview}>
            <span className="material-symbols-rounded">visibility</span>Preview
          </button>
          <button type="button" className="sb-btn sb-btn-ghost" onClick={onDiscard}>Discard</button>
          <button type="button" className="sb-btn sb-btn-primary" onClick={onSave}>
            <span className="material-symbols-rounded">save</span>Save changes
          </button>
        </div>
      </div>
    </div>
  );
}

Object.assign(window, {
  SuretyControl, DateValueEditor, PlaceEditor, EvidenceChips, ProvenanceFooter,
  ConclusionCard, EditSection, NameFormCard, SexEditor, VitalConclusionCard,
  LivingToggle, EditHeader, SaveBar, NAME_FORMS, SEX_OPTIONS,
});
