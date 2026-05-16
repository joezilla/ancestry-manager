/* global React, PEOPLE_V2, PERSON_V2, PROVENANCE, Avatar, ProvenanceTag */
/* ============================================================
   Artifact Upload Modal — add a physical heirloom with custody
   Fields: title, kind, photo, summary, inscription,
   first custody entry, optional pass-on entry
   ============================================================ */
const { useState: useS_AUM, useRef: useR_AUM, useCallback: useC_AUM } = React;

const ARTIFACT_KINDS = [
  { id: "book",     label: "Book / bible",  icon: "menu_book",      tint: "primary" },
  { id: "photo",    label: "Photo / image", icon: "photo_camera",   tint: "tertiary" },
  { id: "jewelry",  label: "Jewelry",       icon: "circle",         tint: "secondary" },
  { id: "letter",   label: "Letter / doc",  icon: "mail",           tint: "neutral" },
  { id: "medal",    label: "Medal / award", icon: "military_tech",  tint: "secondary" },
  { id: "clothing", label: "Clothing",      icon: "checkroom",      tint: "primary" },
  { id: "tool",     label: "Tool / craft",  icon: "build",          tint: "neutral" },
  { id: "furniture",label: "Furniture",     icon: "chair",          tint: "primary" },
  { id: "other",    label: "Other",         icon: "inventory_2",    tint: "neutral" },
];

function ArtifactUploadModal({ open, onClose, onSave, person }) {
  const [title, setTitle] = useS_AUM("");
  const [kind, setKind] = useS_AUM("book");
  const [summary, setSummary] = useS_AUM("");
  const [inscription, setInscription] = useS_AUM("");
  const [dataUrl, setDataUrl] = useS_AUM(null);
  const [fileName, setFileName] = useS_AUM("");
  const [acquiredYear, setAcquiredYear] = useS_AUM("");
  const [acquiredFrom, setAcquiredFrom] = useS_AUM("");
  const [acquiredHow, setAcquiredHow] = useS_AUM("inherited");
  const [currentlyHeld, setCurrentlyHeld] = useS_AUM(true);
  const [passedYear, setPassedYear] = useS_AUM("");
  const [passedTo, setPassedTo] = useS_AUM("");
  const [dragOver, setDragOver] = useS_AUM(false);
  const inputRef = useR_AUM(null);

  const reset = () => {
    setTitle(""); setKind("book"); setSummary(""); setInscription("");
    setDataUrl(null); setFileName("");
    setAcquiredYear(""); setAcquiredFrom(""); setAcquiredHow("inherited");
    setCurrentlyHeld(true); setPassedYear(""); setPassedTo("");
    setDragOver(false);
  };

  const handleFile = useC_AUM((file) => {
    if (!file || !file.type.startsWith("image/")) return;
    setFileName(file.name);
    const r = new FileReader();
    r.onload = (e) => setDataUrl(e.target.result);
    r.readAsDataURL(file);
  }, []);

  const onDrop = useC_AUM((e) => {
    e.preventDefault(); setDragOver(false);
    handleFile(e.dataTransfer.files?.[0]);
  }, [handleFile]);

  const close = () => { reset(); onClose?.(); };
  const save = () => {
    onSave?.({ title, kind, summary, inscription, dataUrl, fileName, acquiredYear, acquiredFrom, acquiredHow, currentlyHeld, passedYear, passedTo });
    reset();
  };

  if (!open) return null;

  const canSave = title.trim().length > 0;
  const kindMeta = ARTIFACT_KINDS.find(k => k.id === kind) || ARTIFACT_KINDS[0];

  // candidate people for custody pickers (everyone except focal)
  const peopleOpts = Object.entries(PEOPLE_V2).filter(([k]) => k !== "P-MARGARET");

  return (
    <div className="scrim pum-scrim aum-scrim" onClick={close}>
      <div className="pum aum" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <header className="pum-head aum-head">
          <div>
            <div className="pum-overline">Add heirloom</div>
            <h2>What did Margaret keep?</h2>
            <p>An <b>Artifact</b> is a physical object with a custody chain — who held it, when, and why. Add one, then trace where it came from and where it's gone since.</p>
          </div>
          <button className="pum-close" onClick={close} aria-label="Close">
            <span className="material-symbols-rounded">close</span>
          </button>
        </header>

        <div className="pum-body aum-body">
          {/* ===== TOP ROW: photo + identity ===== */}
          <div className="aum-top">
            <div
              className={"aum-photo" + (dragOver ? " is-over" : "") + (dataUrl ? " has-img" : "") + ` aum-tint-${kindMeta.tint}`}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              role="button" tabIndex={0}
            >
              {dataUrl ? (
                <img src={dataUrl} alt={title || "Heirloom"}/>
              ) : (
                <>
                  <span className="material-symbols-rounded aum-photo-bg">{kindMeta.icon}</span>
                  <div className="aum-photo-label">
                    <span className="material-symbols-rounded">add_a_photo</span>
                    <span>Add a photo of it</span>
                    <span className="aum-photo-hint">drag or click</span>
                  </div>
                </>
              )}
            </div>
            <div className="aum-identity">
              <label className="ef-field">
                <span className="ef-l">Name the heirloom <span className="ef-hint">how it's known in the family</span></span>
                <input
                  type="text"
                  className="aum-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder='e.g. "Walsh family bible" · "Gold claddagh ring"'
                />
              </label>
              <div className="aum-kinds">
                <div className="ef-l aum-kinds-l">What kind of object</div>
                <div className="aum-kinds-grid">
                  {ARTIFACT_KINDS.map(k => (
                    <button
                      key={k.id}
                      type="button"
                      className={"aum-kind aum-tint-" + k.tint + (kind === k.id ? " is-active" : "")}
                      onClick={() => setKind(k.id)}
                    >
                      <span className="material-symbols-rounded">{k.icon}</span>
                      {k.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* ===== DESCRIPTION + INSCRIPTION ===== */}
          <div className="aum-row-2">
            <label className="ef-field">
              <span className="ef-l">Short description</span>
              <textarea
                rows="2"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder='e.g. "Leather-bound, marked in pencil with Margaret&apos;s hand."'
              />
            </label>
            <label className="ef-field">
              <span className="ef-l">Inscription or marking <span className="ef-hint">optional</span></span>
              <input
                type="text"
                value={inscription}
                onChange={(e) => setInscription(e.target.value)}
                placeholder={'e.g. "M.W. 1916" inside band'}
              />
            </label>
          </div>

          {/* ===== CUSTODY CHAIN ===== */}
          <section className="aum-custody">
            <header className="aum-custody-h">
              <span className="material-symbols-rounded">timeline</span>
              <div>
                <h3>Custody chain</h3>
                <p>The trail of who held this object across time. Start with how Margaret got it.</p>
              </div>
            </header>

            <div className="aum-chain">
              {/* origin */}
              <div className="aum-step">
                <span className="aum-step-marker"/>
                <div className="aum-step-body">
                  <div className="aum-step-label">How Margaret came to have it</div>
                  <div className="aum-step-fields">
                    <label className="ef-field aum-narrow">
                      <span className="ef-l">In year</span>
                      <input type="text" value={acquiredYear} onChange={(e) => setAcquiredYear(e.target.value)} placeholder="e.g. 1916"/>
                    </label>
                    <label className="ef-field">
                      <span className="ef-l">From</span>
                      <select value={acquiredFrom} onChange={(e) => setAcquiredFrom(e.target.value)}>
                        <option value="">— Pick a person —</option>
                        {peopleOpts.map(([k, p]) => <option key={k} value={k}>{p.given} {p.surname} ({p.lifespan})</option>)}
                      </select>
                    </label>
                    <label className="ef-field aum-narrow">
                      <span className="ef-l">How</span>
                      <select value={acquiredHow} onChange={(e) => setAcquiredHow(e.target.value)}>
                        <option value="inherited">Inherited</option>
                        <option value="gifted">Gifted</option>
                        <option value="bought">Bought</option>
                        <option value="made">Made / received</option>
                        <option value="unknown">Unknown</option>
                      </select>
                    </label>
                  </div>
                </div>
              </div>

              {/* hold span */}
              <div className="aum-step aum-step-hold">
                <span className="aum-step-marker aum-step-marker-margaret"/>
                <div className="aum-step-body">
                  <div className="aum-step-label aum-step-focal">
                    <Avatar initials={(person || PERSON_V2).initials} size="xs" tone={(person || PERSON_V2).tone}/>
                    Margaret held it
                    <span className="aum-step-span mono">{acquiredYear || "?"} – {currentlyHeld ? "1972 (her death)" : (passedYear || "?")}</span>
                  </div>
                </div>
              </div>

              {/* destination */}
              <div className={"aum-step" + (currentlyHeld ? " is-current" : "")}>
                <span className="aum-step-marker"/>
                <div className="aum-step-body">
                  <div className="aum-step-label">Where it went next</div>
                  <div className="aum-toggle-row">
                    <button
                      type="button"
                      className={"aum-toggle" + (!currentlyHeld ? " is-active" : "")}
                      onClick={() => setCurrentlyHeld(false)}
                    >
                      <span className="material-symbols-rounded">arrow_forward</span>
                      Passed on to someone
                    </button>
                    <button
                      type="button"
                      className={"aum-toggle" + (currentlyHeld ? " is-active" : "")}
                      onClick={() => setCurrentlyHeld(true)}
                    >
                      <span className="material-symbols-rounded">help</span>
                      Don't know yet
                    </button>
                  </div>
                  {!currentlyHeld && (
                    <div className="aum-step-fields">
                      <label className="ef-field aum-narrow">
                        <span className="ef-l">In year</span>
                        <input type="text" value={passedYear} onChange={(e) => setPassedYear(e.target.value)} placeholder="e.g. 1972"/>
                      </label>
                      <label className="ef-field">
                        <span className="ef-l">To</span>
                        <select value={passedTo} onChange={(e) => setPassedTo(e.target.value)}>
                          <option value="">— Pick a person —</option>
                          {peopleOpts.map(([k, p]) => <option key={k} value={k}>{p.given} {p.surname} ({p.lifespan})</option>)}
                          <option value="P-YOU">You (current holder)</option>
                        </select>
                      </label>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="aum-chain-hint">
              <span className="material-symbols-rounded">tips_and_updates</span>
              You can extend the chain further (e.g. "then your grandmother, then you") from the heirloom's detail page after saving.
            </div>
          </section>

          <input ref={inputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => handleFile(e.target.files?.[0])}/>
        </div>

        <footer className="pum-foot aum-foot">
          <div className="pum-foot-l">
            <ProvenanceTag provenance={PROVENANCE.HUMAN}/>
            <span>added by you · joins Margaret's heirloom shelf</span>
          </div>
          <div className="pum-foot-r">
            <button type="button" className="pum-btn pum-btn-ghost" onClick={close}>Cancel</button>
            <button type="button" className="pum-btn pum-btn-primary" onClick={save} disabled={!canSave}>
              <span className="material-symbols-rounded">check</span>
              Save heirloom
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

Object.assign(window, { ArtifactUploadModal, ARTIFACT_KINDS });
