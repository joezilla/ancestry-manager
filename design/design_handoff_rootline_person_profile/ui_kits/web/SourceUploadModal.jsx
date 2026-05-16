/* global React, PEOPLE_V2, PERSON_V2, PROVENANCE, Avatar, ProvenanceTag, SuretyControl */
/* ============================================================
   Source Upload Modal — add a Source to the archive
   Captures: title, collection, repo, kind, captured date, file
   Optional first Evidence statement linking to people
   ============================================================ */
const { useState: useState_SUM, useRef: useRef_SUM, useCallback: useCallback_SUM, useMemo: useMemo_SUM } = React;

const SOURCE_KINDS = [
  { id: "parish",   label: "Parish register", icon: "menu_book" },
  { id: "census",   label: "Census",          icon: "table_view" },
  { id: "marriage", label: "Marriage record", icon: "favorite" },
  { id: "death",    label: "Death record",    icon: "local_florist" },
  { id: "ship",     label: "Passenger list",  icon: "directions_boat" },
  { id: "newspaper",label: "Newspaper",       icon: "newspaper" },
  { id: "letter",   label: "Letter / diary",  icon: "mail" },
  { id: "photo",    label: "Photograph",      icon: "photo_camera" },
  { id: "other",    label: "Other",           icon: "description" },
];

function SourceUploadModal({ open, onClose, onSave, person }) {
  const [step, setStep] = useState_SUM(1);
  const [dataUrl, setDataUrl] = useState_SUM(null);
  const [fileName, setFileName] = useState_SUM("");
  const [fileSize, setFileSize] = useState_SUM(0);
  const [fileType, setFileType] = useState_SUM("");
  const [title, setTitle] = useState_SUM("");
  const [collection, setCollection] = useState_SUM("");
  const [repo, setRepo] = useState_SUM("");
  const [kind, setKind] = useState_SUM("parish");
  const [captured, setCaptured] = useState_SUM("");
  const [eventDate, setEventDate] = useState_SUM("");
  const [callNumber, setCallNumber] = useState_SUM("");
  const [evStatement, setEvStatement] = useState_SUM("");
  const [evSubjects, setEvSubjects] = useState_SUM(person ? ["P-MARGARET"] : []);
  const [dragOver, setDragOver] = useState_SUM(false);
  const [error, setError] = useState_SUM(null);
  const inputRef = useRef_SUM(null);

  const reset = () => {
    setStep(1);
    setDataUrl(null); setFileName(""); setFileSize(0); setFileType("");
    setTitle(""); setCollection(""); setRepo(""); setKind("parish");
    setCaptured(""); setEventDate(""); setCallNumber("");
    setEvStatement(""); setEvSubjects(person ? ["P-MARGARET"] : []);
    setDragOver(false); setError(null);
  };

  const handleFile = useCallback_SUM((file) => {
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      setError("That file is over 50 MB. Try compressing or splitting into parts.");
      return;
    }
    setError(null);
    setFileName(file.name);
    setFileSize(file.size);
    setFileType(file.type);
    if (file.type.startsWith("image/")) {
      const reader = new FileReader();
      reader.onload = (e) => setDataUrl(e.target.result);
      reader.readAsDataURL(file);
    } else {
      setDataUrl(null);
    }
    // Best-effort: prefill title from filename
    if (!title) {
      const guess = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
      setTitle(guess.charAt(0).toUpperCase() + guess.slice(1));
    }
  }, [title]);

  const onDrop = useCallback_SUM((e) => {
    e.preventDefault();
    setDragOver(false);
    handleFile(e.dataTransfer.files?.[0]);
  }, [handleFile]);

  const close = () => { reset(); onClose?.(); };
  const save = () => {
    onSave?.({
      title, collection, repo, kind, captured, eventDate, callNumber,
      file: { dataUrl, name: fileName, size: fileSize, type: fileType },
      evidence: evStatement ? [{ statement: evStatement, subject_refs: evSubjects }] : [],
    });
    reset();
  };

  const canContinue = title.trim().length > 0;
  const sizeKB = Math.round(fileSize / 1024);
  const kindMeta = SOURCE_KINDS.find(k => k.id === kind);

  if (!open) return null;

  return (
    <div className="scrim pum-scrim sum-scrim" onClick={close}>
      <div className="pum sum" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <header className="pum-head sum-head">
          <div>
            <div className="pum-overline">Add source</div>
            <h2>Cite a new piece of evidence</h2>
            <p>Sources are the foundation of every claim. Upload the original (scan, PDF, photo), tell Rootline what it is, and optionally extract a first <b>evidence statement</b> linking it to people.</p>
          </div>
          <button className="pum-close" onClick={close} aria-label="Close">
            <span className="material-symbols-rounded">close</span>
          </button>
        </header>

        {/* Stepper */}
        <div className="sum-steps">
          <button className={"sum-step" + (step >= 1 ? " is-on" : "") + (step === 1 ? " is-active" : "")} onClick={() => setStep(1)}>
            <span className="sum-step-n">1</span>
            <span className="sum-step-l">Upload &amp; classify</span>
          </button>
          <span className="sum-step-sep"/>
          <button className={"sum-step" + (step >= 2 ? " is-on" : "") + (step === 2 ? " is-active" : "")} onClick={() => canContinue && setStep(2)} disabled={!canContinue}>
            <span className="sum-step-n">2</span>
            <span className="sum-step-l">First evidence <span className="sum-step-opt">optional</span></span>
          </button>
        </div>

        <div className="pum-body sum-body">
          {step === 1 && (
            <>
              {/* file zone */}
              {!fileName ? (
                <div
                  className={"pum-drop sum-drop" + (dragOver ? " is-over" : "")}
                  onClick={() => inputRef.current?.click()}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={onDrop}
                  role="button" tabIndex={0}
                >
                  <span className="pum-drop-ic"><span className="material-symbols-rounded">upload_file</span></span>
                  <div className="pum-drop-l">Drop the source here</div>
                  <div className="pum-drop-or">or</div>
                  <button type="button" className="pum-drop-btn">
                    <span className="material-symbols-rounded">folder_open</span>
                    Choose a file
                  </button>
                  <div className="pum-drop-s">JPG, PNG, PDF, TIFF · up to 50 MB · scans of multi-page documents welcome</div>
                </div>
              ) : (
                <div className="sum-file-row">
                  <div className={`sv-thumb sv-thumb-${kind} sum-file-thumb`}>
                    {dataUrl ? <img src={dataUrl} alt=""/> : <span className="material-symbols-rounded">{fileType.includes("pdf") ? "picture_as_pdf" : kindMeta?.icon || "description"}</span>}
                  </div>
                  <div className="sum-file-meta">
                    <div className="sum-file-name">{fileName}</div>
                    <div className="sum-file-info mono">{sizeKB.toLocaleString()} KB · {fileType || "unknown"}</div>
                  </div>
                  <button type="button" className="sum-file-replace" onClick={() => inputRef.current?.click()}>
                    <span className="material-symbols-rounded">restart_alt</span>Replace
                  </button>
                  <button type="button" className="pum-file-x" onClick={() => { setDataUrl(null); setFileName(""); setFileSize(0); setFileType(""); }} aria-label="Remove">
                    <span className="material-symbols-rounded">close</span>
                  </button>
                </div>
              )}
              {error && <div className="pum-err"><span className="material-symbols-rounded">error</span>{error}</div>}

              {/* kind picker */}
              <div className="sum-kinds">
                <div className="ef-l sum-kinds-l">Source type</div>
                <div className="sum-kinds-grid">
                  {SOURCE_KINDS.map(k => (
                    <button
                      key={k.id}
                      type="button"
                      className={"sum-kind" + (kind === k.id ? " is-active" : "")}
                      onClick={() => setKind(k.id)}
                    >
                      <span className="material-symbols-rounded">{k.icon}</span>
                      {k.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* metadata */}
              <div className="sum-fields">
                <label className="ef-field">
                  <span className="ef-l">Title <span className="ef-hint">how Rootline will list it</span></span>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder='e.g. "Massachusetts Marriage Records, 1916"'
                  />
                </label>
                <div className="sum-row-2">
                  <label className="ef-field">
                    <span className="ef-l">Collection</span>
                    <input
                      type="text"
                      value={collection}
                      onChange={(e) => setCollection(e.target.value)}
                      placeholder='e.g. "Massachusetts Vital Records"'
                    />
                  </label>
                  <label className="ef-field">
                    <span className="ef-l">Repository / archive</span>
                    <input
                      type="text"
                      value={repo}
                      onChange={(e) => setRepo(e.target.value)}
                      placeholder='e.g. "Massachusetts State Archives"'
                    />
                  </label>
                </div>
                <div className="sum-row-2">
                  <label className="ef-field">
                    <span className="ef-l">Date of the event <span className="ef-hint">when it happened</span></span>
                    <input
                      type="text"
                      value={eventDate}
                      onChange={(e) => setEventDate(e.target.value)}
                      placeholder="YYYY or YYYY-MM-DD"
                    />
                  </label>
                  <label className="ef-field">
                    <span className="ef-l">Date captured / filed <span className="ef-hint">when this record was made</span></span>
                    <input
                      type="text"
                      value={captured}
                      onChange={(e) => setCaptured(e.target.value)}
                      placeholder="YYYY or YYYY-MM-DD"
                    />
                  </label>
                </div>
                <label className="ef-field">
                  <span className="ef-l">Call number / accession <span className="ef-hint">optional — how it's filed in the archive</span></span>
                  <input
                    type="text"
                    value={callNumber}
                    onChange={(e) => setCallNumber(e.target.value)}
                    placeholder='e.g. "Vol. 5, p. 412"'
                  />
                </label>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="sum-step2-intro">
                <span className="material-symbols-rounded">format_quote</span>
                <div>
                  <b>Evidence is the claim "as observed in" the source.</b>
                  Add one short, faithful transcription. Surety stays inherent — you can add the Conclusion (your interpretation) later.
                </div>
              </div>

              {dataUrl && (
                <div className="sum-step2-preview">
                  <img src={dataUrl} alt={fileName}/>
                  <div className="sum-step2-region">
                    <span className="material-symbols-rounded">crop_free</span>
                    Click an area later to anchor this evidence to a region
                  </div>
                </div>
              )}

              <label className="ef-field">
                <span className="ef-l">Evidence statement <span className="ef-hint">transcribe verbatim — Rootline keeps both the literal and your normalized interpretation</span></span>
                <textarea
                  rows="4"
                  value={evStatement}
                  onChange={(e) => setEvStatement(e.target.value)}
                  placeholder='e.g. "Margaret Walsh, daughter of Daniel Walsh and Brigid née O&apos;Donovan, baptised 19 March 1894…"'
                />
              </label>

              <div className="sum-subjects">
                <div className="ef-l">People this evidence concerns</div>
                <div className="sum-subjects-chips">
                  {evSubjects.map(id => {
                    const p = PEOPLE_V2[id] || { given: "Margaret", surname: "O'Sullivan", initials: "MO", tone: "amber" };
                    return (
                      <span key={id} className="sum-subj-chip">
                        <Avatar initials={p.initials} size="xs" tone={p.tone}/>
                        <span>{p.given} {p.surname}</span>
                        <button type="button" className="sum-subj-x" onClick={() => setEvSubjects(evSubjects.filter(s => s !== id))}>
                          <span className="material-symbols-rounded">close</span>
                        </button>
                      </span>
                    );
                  })}
                  <button type="button" className="sum-subj-add">
                    <span className="material-symbols-rounded">add</span>Tag a person
                  </button>
                </div>
              </div>

              <div className="sum-skip">
                <span className="material-symbols-rounded">tips_and_updates</span>
                Skip this step and Rootline will add the source unanchored — you can extract evidence statements any time from the Evidence tab.
              </div>
            </>
          )}

          <input ref={inputRef} type="file" accept="image/*,application/pdf,.tiff" style={{ display: "none" }} onChange={(e) => handleFile(e.target.files?.[0])}/>
        </div>

        <footer className="pum-foot sum-foot">
          <div className="pum-foot-l">
            <ProvenanceTag provenance={PROVENANCE.HUMAN}/>
            <span>added by you · will join Margaret's source list</span>
          </div>
          <div className="pum-foot-r">
            {step === 2 && <button type="button" className="pum-btn pum-btn-ghost" onClick={() => setStep(1)}>← Back</button>}
            <button type="button" className="pum-btn pum-btn-ghost" onClick={close}>Cancel</button>
            {step === 1 ? (
              <button
                type="button"
                className="pum-btn pum-btn-primary"
                onClick={() => setStep(2)}
                disabled={!canContinue}
              >
                Continue
                <span className="material-symbols-rounded">arrow_forward</span>
              </button>
            ) : (
              <button type="button" className="pum-btn pum-btn-primary" onClick={save}>
                <span className="material-symbols-rounded">check</span>
                {evStatement ? "Save source &amp; evidence" : "Save source"}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

Object.assign(window, { SourceUploadModal, SOURCE_KINDS });
