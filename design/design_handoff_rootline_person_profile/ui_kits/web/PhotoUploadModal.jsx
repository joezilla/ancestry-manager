/* global React, PERSON_V2, SOURCES_V2, PROVENANCE, Avatar, ProvenanceTag */
/* ============================================================
   Photo Upload Modal — drag/drop, preview, metadata, save
   Usage: <PhotoUploadModal open={open} onClose={...} onSave={...} person={...}/>
   ============================================================ */
const { useState: useState_PUM, useRef: useRef_PUM, useCallback } = React;

function PhotoUploadModal({ open, onClose, onSave, person }) {
  const [dataUrl, setDataUrl] = useState_PUM(null);
  const [fileName, setFileName] = useState_PUM("");
  const [fileSize, setFileSize] = useState_PUM(0);
  const [caption, setCaption] = useState_PUM("");
  const [year, setYear] = useState_PUM("");
  const [primary, setPrimary] = useState_PUM(true);
  const [linkSource, setLinkSource] = useState_PUM("");
  const [dragOver, setDragOver] = useState_PUM(false);
  const [error, setError] = useState_PUM(null);
  const inputRef = useRef_PUM(null);

  const reset = () => {
    setDataUrl(null);
    setFileName("");
    setFileSize(0);
    setCaption("");
    setYear("");
    setPrimary(true);
    setLinkSource("");
    setDragOver(false);
    setError(null);
  };

  const handleFile = useCallback((file) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("That doesn't look like an image. Try JPG, PNG, HEIC, or TIFF.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError("That file is over 25 MB. Try compressing it first.");
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = (e) => {
      setDataUrl(e.target.result);
      setFileName(file.name);
      setFileSize(file.size);
    };
    reader.readAsDataURL(file);
  }, []);

  const onDrop = useCallback((e) => {
    e.preventDefault();
    setDragOver(false);
    handleFile(e.dataTransfer.files?.[0]);
  }, [handleFile]);

  const close = () => { reset(); onClose?.(); };
  const save = () => {
    onSave?.({ dataUrl, caption, year, primary, linkSource, fileName });
    reset();
  };

  if (!open) return null;

  const sizeKB = Math.round(fileSize / 1024);

  return (
    <div className="scrim pum-scrim" onClick={close}>
      <div className="pum" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <header className="pum-head">
          <div>
            <div className="pum-overline">Portrait</div>
            <h2>{dataUrl ? "Confirm new photo" : `A photo of ${person?.given || "Margaret"}`}</h2>
            <p>Portraits appear on the tree node, profile header, and family cards. You can replace it later — every version is kept in history.</p>
          </div>
          <button className="pum-close" onClick={close} aria-label="Close">
            <span className="material-symbols-rounded">close</span>
          </button>
        </header>

        <div className="pum-body">
          {!dataUrl ? (
            <>
              <div
                className={"pum-drop" + (dragOver ? " is-over" : "")}
                onClick={() => inputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
                role="button"
                tabIndex={0}
              >
                <span className="pum-drop-ic">
                  <span className="material-symbols-rounded">cloud_upload</span>
                </span>
                <div className="pum-drop-l">Drag a photo here</div>
                <div className="pum-drop-or">or</div>
                <button type="button" className="pum-drop-btn">
                  <span className="material-symbols-rounded">folder_open</span>
                  Choose a file
                </button>
                <div className="pum-drop-s">JPG, PNG, HEIC, TIFF · up to 25 MB · scans welcome</div>
              </div>
              {error && <div className="pum-err"><span className="material-symbols-rounded">error</span>{error}</div>}

              <div className="pum-tips">
                <div className="pum-tip">
                  <span className="material-symbols-rounded">crop_portrait</span>
                  <div>
                    <b>Portrait orientation works best.</b>
                    Rootline crops to a square for the tree node and a circle for avatars.
                  </div>
                </div>
                <div className="pum-tip">
                  <span className="material-symbols-rounded">history_edu</span>
                  <div>
                    <b>Scans of old photos are welcome.</b>
                    Tintypes, cabinet cards, photocopies — keep the originals safe and upload a clean scan.
                  </div>
                </div>
                <div className="pum-tip">
                  <span className="material-symbols-rounded">groups</span>
                  <div>
                    <b>One person per portrait.</b>
                    Group photos go in the gallery — set the portrait as a closer crop.
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="pum-stage">
                <div className="pum-stage-img">
                  <img src={dataUrl} alt="Preview"/>
                  <button className="pum-stage-replace" onClick={() => inputRef.current?.click()} type="button">
                    <span className="material-symbols-rounded">restart_alt</span>
                    Replace
                  </button>
                </div>
                <div className="pum-stage-meta">
                  <div className="pum-stage-meta-l">How it will appear</div>
                  <div className="pum-mocks">
                    <div className="pum-mock">
                      <div className="pum-mock-tree">
                        <img src={dataUrl} alt=""/>
                      </div>
                      <div className="pum-mock-l">Tree node</div>
                    </div>
                    <div className="pum-mock">
                      <div className="pum-mock-profile">
                        <img src={dataUrl} alt=""/>
                      </div>
                      <div className="pum-mock-l">Profile header</div>
                    </div>
                    <div className="pum-mock">
                      <div className="pum-mock-avatar">
                        <img src={dataUrl} alt=""/>
                      </div>
                      <div className="pum-mock-l">Avatar / list</div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pum-fields">
                <div className="pum-fields-row">
                  <label className="ef-field" style={{ flex: 2 }}>
                    <span className="ef-l">Caption</span>
                    <input
                      type="text"
                      value={caption}
                      onChange={(e) => setCaption(e.target.value)}
                      placeholder="e.g. Tintype portrait, Skibbereen"
                    />
                  </label>
                  <label className="ef-field" style={{ flex: 1 }}>
                    <span className="ef-l">Year taken <span className="ef-hint">approximate is fine</span></span>
                    <input
                      type="text"
                      value={year}
                      onChange={(e) => setYear(e.target.value)}
                      placeholder="e.g. c. 1912"
                    />
                  </label>
                </div>

                <label className="ef-field">
                  <span className="ef-l">Link to a source <span className="ef-hint">optional · if this scan is part of a documented source</span></span>
                  <select value={linkSource} onChange={(e) => setLinkSource(e.target.value)}>
                    <option value="">— Don't link to a source —</option>
                    {SOURCES_V2.map(s => <option key={s.id} value={s.id}>{s.title} · {s.id}</option>)}
                  </select>
                </label>

                <label className="pum-primary">
                  <input
                    type="checkbox"
                    checked={primary}
                    onChange={(e) => setPrimary(e.target.checked)}
                  />
                  <span>
                    <b>Use as primary portrait</b>
                    <span>Shows on the tree, profile header, and family cards. Existing portrait moves to the gallery.</span>
                  </span>
                </label>
              </div>

              <div className="pum-file">
                <span className="material-symbols-rounded">image</span>
                <span className="pum-file-name">{fileName}</span>
                <span className="pum-file-size mono">{sizeKB.toLocaleString()} KB</span>
                <button className="pum-file-x" onClick={() => { setDataUrl(null); setFileName(""); setFileSize(0); }} type="button" aria-label="Remove">
                  <span className="material-symbols-rounded">close</span>
                </button>
              </div>
            </>
          )}

          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
        </div>

        <footer className="pum-foot">
          <div className="pum-foot-l">
            <span className="material-symbols-rounded">shield</span>
            Stored privately · only visible to your tree's collaborators
          </div>
          <div className="pum-foot-r">
            <button type="button" className="pum-btn pum-btn-ghost" onClick={close}>Cancel</button>
            <button
              type="button"
              className="pum-btn pum-btn-primary"
              onClick={save}
              disabled={!dataUrl}
            >
              <span className="material-symbols-rounded">check</span>
              {primary ? "Set as primary" : "Save to gallery"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

Object.assign(window, { PhotoUploadModal });
