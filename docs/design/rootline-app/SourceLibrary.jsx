/* global React */
/* ============================================================
   Rootline · Source library
   Archives, registers and scans, with per-scan indexes, research
   questions and the negative evidence they leave behind.
   Spec: SOURCES_SPEC.md
   ============================================================ */
const { useState: uS, useMemo: uM, useEffect: uE, useRef: uR, useCallback: uC } = React;

/* ------------------------------------------------------------
   STATUS of a scan for the active research question
   ------------------------------------------------------------ */
// found       a matching name was read here
// withdrawn   a possible match was read, then ruled out on a closer look
// near        read; similar names seen and ruled out
// none        read; nothing relevant
// unavailable the archive's own image is missing
// blank       blank pages
// unread      not yet read for this question
function slStatus(scan, found) {
  if (found) return "found";
  if (scan.status === "unavailable") return "unavailable";
  if (scan.status === "blank") return "blank";
  if (scan.status === "unread") return "unread";
  if (scan.withdrawn) return "withdrawn";
  if (scan.near && scan.near.length) return "near";
  return "none";
}
const SL_STATUS = {
  found: "Match found", withdrawn: "Possible match withdrawn", near: "Read, similar names ruled out",
  none: "Read, nothing found", unavailable: "Image unavailable at the archive", blank: "Blank pages", unread: "Not read yet",
};

/* ------------------------------------------------------------
   SPELLING-VARIANT MATCHING
   Collapses the usual orthographic noise in German and Polish
   records of the period so one search finds every spelling.
   ------------------------------------------------------------ */
function slNorm(s) {
  return (" " + String(s).toLowerCase() + " ")
    .replace(/[?!"'„“()[\]]/g, "")
    .replace(/ß/g, "ss").replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u")
    .replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u")
    .replace(/(ey|ei|ej|ay|ai|aj|eij|eu)/g, "ei")
    .replace(/y/g, "i").replace(/ph/g, "f").replace(/th/g, "t").replace(/dt/g, "t")
    .replace(/ck/g, "k").replace(/tz/g, "z").replace(/c(?=[aou])/g, "k").replace(/w/g, "v")
    .replace(/([a-z])\1+/g, "$1")
    .replace(/([aeiou])h(?=[^aeiou])/g, "$1")
    .replace(/\s+/g, " ");
}
// What gets searched: the names as read, without the researcher's own commentary
// ("checked: not Rosenmeyer", "- not relevant"), which would otherwise match the very
// names it rules out. Results still show the full text.
function slSearchable(t) {
  return String(t)
    .replace(/\(([^()]*?)(not |checked|near-miss|zoom|same family|plain )[^()]*\)/gi, "")
    .replace(/[;,]\s*(checked|near-miss|not )[^;]*/gi, "")
    .replace(/\s+-\s+(not relevant|similar name|unrelated).*$/i, "")
    .replace(/\bnot\s+[a-zäöüß][\wäöüß-]*/gi, "")
    .replace(/\bNone\s+(R|Rosenmeyer)\b\.?/g, "");
}
function slMatcher(q, variants) {
  const raw = q.trim().toLowerCase();
  if (raw.length < 2) return null;
  if (!variants) return (t) => slSearchable(t).toLowerCase().includes(raw);
  const n = slNorm(raw).trim();
  return (t) => slNorm(slSearchable(t)).includes(n);
}

/* ------------------------------------------------------------
   LOCAL EDITS (readings, links, notes) layered over the source data
   ------------------------------------------------------------ */
const SL_STORE = "rootline.sources.edits.v1";
function slLoad() { try { return JSON.parse(localStorage.getItem(SL_STORE) || "{}"); } catch (e) { return {}; } }
function slSave(v) { try { localStorage.setItem(SL_STORE, JSON.stringify(v)); return true; } catch (e) { return false; } }
const slKey = (cid, n, ei, ii) => `${cid}#${n}#${ei}#${ii}`;

// People the prototype can link to. In the app this is the tree's person search.
const slRef = (c) => c.unit === c.fonds ? c.fonds : `${c.fonds} · ${c.unit.split("_")[0]}`;
const SL_PEOPLE = [
  { id: "p-jgr", name: "Johan Georg Rosenmeyer", life: "d. 1736, Stockholm", note: "Research subject" },
  { id: "p-new", name: "New person from this reading", life: "", note: "Creates a person marked for review" },
];

/* ------------------------------------------------------------
   SMALL PIECES
   ------------------------------------------------------------ */
function Reading({ text }) {
  // show uncertain readings ("Dirl?") with a dotted underline
  const parts = String(text).split(/(\S+\?)/g);
  return <>{parts.map((p, i) => /\S+\?$/.test(p) ? <span key={i} className="sl-unsure" title="Uncertain reading">{p.slice(0, -1)}</span> : p)}</>;
}
function CoverageBar({ scans, found, size = "sm" }) {
  const counts = {};
  scans.forEach(s => { const st = slStatus(s, found && found.has(s.n)); counts[st] = (counts[st] || 0) + 1; });
  const order = ["found", "withdrawn", "near", "none", "blank", "unavailable", "unread"];
  return (
    <span className={"sl-cov sl-cov-" + size} role="img"
      aria-label={order.filter(k => counts[k]).map(k => `${counts[k]} ${SL_STATUS[k].toLowerCase()}`).join(", ")}>
      {order.filter(k => counts[k]).map(k => <i key={k} className={"sl-st-" + k} style={{ flexGrow: counts[k] }}/>)}
    </span>
  );
}

/* ------------------------------------------------------------
   MAIN
   ------------------------------------------------------------ */
function SourceLibrary({ dataUrl = window.SOURCES_DATA_URL || "data/sources-data.json", embedded = false, searchRequest = null } = {}) {
  const [data, setData] = uS(null);
  const [error, setError] = uS(null);
  const [edits, setEdits] = uS(slLoad);
  const [colId, setColId] = uS("apg-10-354-0319");
  const [scanN, setScanN] = uS(163);
  const [mode, setMode] = uS("scan");                 // scan | question | search
  const [qId, setQId] = uS("q-rosenmeyer");
  const [query, setQuery] = uS("");
  const [variants, setVariants] = uS(true);
  const [files, setFiles] = uS(null);                  // Map filename -> File
  const [linking, setLinking] = uS(null);              // { key, text }
  const [toast, setToast] = uS(null);
  const [showProv, setShowProv] = uS(false);

  uE(() => {
    fetch(dataUrl).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(setData).catch(e => setError(String(e)));
  }, [dataUrl]);
  uE(() => { slSave(edits); }, [edits]);
  // the app shell's global search asks for a source search
  uE(() => { if (searchRequest && searchRequest.q.trim().length > 1) { setQuery(searchRequest.q); setMode("search"); } }, [searchRequest]);
  uE(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3000); return () => clearTimeout(t); }, [toast]);

  const question = data && data.questions.find(q => q.id === qId);
  const col = data && data.collections.find(c => c.id === colId);
  const scan = col && col.scans.find(s => s.n === scanN);

  // "found" = a reading linked to the question's subject as a positive match
  const foundBy = uM(() => {
    const m = {};
    Object.entries(edits).forEach(([k, v]) => {
      if (v.link && v.link.stance === "match") { const [c, n] = k.split("#"); (m[c] = m[c] || new Set()).add(+n); }
    });
    return m;
  }, [edits]);

  const go = (cid, n) => {
    const c = data.collections.find(x => x.id === cid);
    setColId(cid); setScanN(n ?? c.scans[0].n); setMode("scan");
  };
  const step = (d) => {
    if (!col) return;
    const i = col.scans.findIndex(s => s.n === scanN);
    const next = col.scans[Math.max(0, Math.min(col.scans.length - 1, i + d))];
    setScanN(next.n);
  };
  uE(() => {
    const onKey = (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "");
      if (typing || mode !== "scan" || linking) return;
      if (e.key === "ArrowRight" || e.key === "j") { e.preventDefault(); step(1); }
      if (e.key === "ArrowLeft" || e.key === "k") { e.preventDefault(); step(-1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onFolder = (e) => {
    const m = new Map();
    [...e.target.files].forEach(f => { if (/\.(jpe?g|png|tiff?|webp)$/i.test(f.name)) m.set(f.name, f); });
    setFiles(m);
    const known = data ? data.collections.reduce((t, c) => t + c.scans.filter(s => m.has(s.file)).length, 0) : 0;
    setToast(`${known} scans matched on this computer`);
  };

  const setEdit = (key, patch) => setEdits(prev => ({ ...prev, [key]: { ...(prev[key] || {}), ...patch } }));

  if (error) return <div className="sl-empty-page">Couldn't load the source data ({error}).</div>;
  if (!data) return <div className="sl-empty-page">Loading the library…</div>;

  return (
    <div className={"sl-shell" + (embedded ? " is-embedded" : "")}>
      <header className="sl-top">
        {embedded ? (
          <div className="sl-tb">
            {mode === "search" ? (
              <span className="sl-qchip"><span className="material-symbols-rounded">search</span>Results for “{query.trim()}”
                <button type="button" aria-label="Clear search" title="Clear search" onClick={() => { setQuery(""); setMode("scan"); }}><span className="material-symbols-rounded">close</span></button></span>
            ) : <span className="sl-tb-hint">Search sources from the search box above. ← and → step through scans.</span>}
            <label className="sl-variants" title="Match spelling variants: ß/ss, ey/ei/ej/ay, y/i, doubled letters, ck/k, tz/z">
              <input type="checkbox" checked={variants} onChange={(e) => setVariants(e.target.checked)}/>
              Spelling variants
            </label>
          </div>
        ) : <>
        <a className="sl-brand" href="#"><img src="../../assets/logo-mark.svg" alt="" width="26" height="26"/>Rootline</a>
        <span className="sl-divider"/>
        <span className="sl-section">Sources</span>
        <div className="sl-search">
          <span className="material-symbols-rounded">search</span>
          <input value={query} placeholder="Search every index: name, place, year"
            aria-label="Search every index"
            onChange={(e) => { setQuery(e.target.value); setMode(e.target.value.trim().length > 1 ? "search" : "scan"); }}/>
          <label className="sl-variants" title="Match spelling variants: ß/ss, ey/ei/ej/ay, y/i, doubled letters, ck/k, tz/z">
            <input type="checkbox" checked={variants} onChange={(e) => setVariants(e.target.checked)}/>
            Spelling variants
          </label>
        </div>
        </>}
        <label className={"sl-folder" + (files ? " is-on" : "")}>
          <input type="file" webkitdirectory="" directory="" multiple onChange={onFolder}/>
          <span className="material-symbols-rounded">{files ? "folder_open" : "folder"}</span>
          {files ? `Scans folder open · ${files.size} images` : "Open scans folder"}
        </label>
      </header>

      <div className="sl-body">
        <aside className="sl-side">
          <div className="overline">Library</div>
          {data.archives.map(a => (
            <div key={a.id} className="sl-arch">
              <div className="sl-arch-h"><span className="material-symbols-rounded">account_balance</span>
                <span><b>{a.name}</b><span className="sl-muted">{a.short} · {a.city}</span></span></div>
              <ul className="sl-cols">
                {data.collections.filter(c => c.archive === a.id).map(c => (
                  <li key={c.id}>
                    <button type="button" className={"sl-col" + (c.id === colId && mode === "scan" ? " is-on" : "")} onClick={() => go(c.id)}>
                      <span className="sl-col-t">{c.title}</span>
                      <span className="sl-col-m">{c.kind} · {c.years} · {c.fonds}{c.unit !== c.fonds ? " · " + c.unit.split("_")[0] : ""}</span>
                      <CoverageBar scans={c.scans} found={foundBy[c.id]}/>
                      <span className="sl-col-n">{c.scans.length} scans · {c.subtitle}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="overline sl-side-h2">Research questions</div>
          {data.questions.map(q => {
            const read = data.collections.reduce((t, c) => t + c.scans.filter(s => s.status === "read" || s.status === "blank").length, 0);
            const near = data.collections.reduce((t, c) => t + c.scans.filter(s => s.near && s.near.length).length, 0);
            return (
              <button key={q.id} type="button" className={"sl-q" + (mode === "question" && q.id === qId ? " is-on" : "")} onClick={() => { setQId(q.id); setMode("question"); }}>
                <span className="sl-q-t"><span className="material-symbols-rounded">quiz</span>{q.label}</span>
                <span className="sl-q-m">{read} scans read · {near} with near-misses · {Object.values(foundBy).reduce((t, s) => t + s.size, 0)} found</span>
              </button>
            );
          })}
          <div className="sl-legend">
            {["found", "withdrawn", "near", "none", "unavailable", "unread"].map(k => <span key={k}><i className={"sl-st-" + k}/>{SL_STATUS[k]}</span>)}
          </div>
        </aside>

        <main className="sl-main">
          {mode === "search" && <SearchResults data={data} query={query} variants={variants} edits={edits}
            onOpen={(cid, n) => { go(cid, n); setQuery(""); }}
            onQuestion={(id) => { setQId(id); setMode("question"); setQuery(""); }}/>}
          {mode === "question" && question && <QuestionView data={data} q={question} foundBy={foundBy} edits={edits} onOpen={go}/>}
          {mode === "scan" && col && scan && (
            <>
              <section className="sl-reg">
                <div className="sl-reg-h">
                  <div>
                    <div className="sl-crumb">{data.archives.find(a => a.id === col.archive).short} · fonds {col.fonds}{col.unit !== col.fonds ? " · " + col.unit : ""}</div>
                    <h1 className="sl-reg-t">{col.title}</h1>
                    <div className="sl-reg-m">{col.subtitle} · {col.kind} · {col.years} · read {col.readYears}</div>
                  </div>
                  <div className="sl-reg-a">
                    <a className="btn btn-outlined btn-sm" href={col.online.url} target="_blank" rel="noopener noreferrer">
                      <span className="material-symbols-rounded">open_in_new</span>{col.online.site}
                    </a>
                    <span className={"sl-access" + (col.online.access === "Free" ? " is-free" : "")}>{col.online.access}</span>
                    <button type="button" className="sl-link" aria-expanded={showProv} onClick={() => setShowProv(v => !v)}>
                      {showProv ? "Hide provenance" : "Provenance"}</button>
                  </div>
                </div>
                {showProv && (
                  <dl className="sl-prov">
                    <dt>Archive</dt><dd>{data.archives.find(a => a.id === col.archive).name}</dd>
                    <dt>Reference</dt><dd className="mono">{col.ref || `fonds ${col.fonds}, unit ${col.unit}`}</dd>
                    <dt>Arrangement</dt><dd>{col.arrangement}</dd>
                    <dt>Language</dt><dd>{col.language}</dd>
                    <dt>Scans</dt><dd>{col.scans.length} saved{col.pageNote ? ` · ${col.pageNote}` : ""}</dd>
                    <dt>Viewed</dt><dd>{col.viewed} on {col.online.site} ({col.online.access.toLowerCase()})</dd>
                    <dt>Folder</dt><dd className="mono">{col.folder}</dd>
                    {col.note && <><dt>Note</dt><dd>{col.note}</dd></>}
                  </dl>
                )}
                <ScanStrip col={col} current={scanN} found={foundBy[col.id]} onPick={setScanN}/>
              </section>
              <Workspace key={col.id + scanN} data={data} col={col} scan={scan} question={question} files={files} edits={edits}
                found={foundBy[col.id] && foundBy[col.id].has(scan.n)}
                onStep={step} onEdit={setEdit} onLink={(key, text) => setLinking({ key, text })}/>
            </>
          )}
        </main>
      </div>

      {linking && <LinkDialog reading={linking.text} current={edits[linking.key]?.link} question={question}
        onClose={() => setLinking(null)}
        onSave={(link) => { setEdit(linking.key, { link }); setLinking(null); setToast(link ? `Linked to ${link.name}` : "Link removed"); }}/>}
      {toast && <div className="toast sl-toast" role="status"><span className="material-symbols-rounded toast-icon">check</span><span>{toast}</span></div>}
    </div>
  );
}

/* ------------------------------------------------------------
   SCAN STRIP: one cell per scan, coloured by research status
   ------------------------------------------------------------ */
function ScanStrip({ col, current, found, onPick }) {
  const ref = uR(null);
  uE(() => { const el = ref.current?.querySelector(".is-current"); el && el.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [current]);
  const dense = col.scans.length > 120;
  return (
    <div className={"sl-strip" + (dense ? " is-dense" : "")} ref={ref} role="listbox" aria-label="Scans">
      {col.scans.map(s => {
        const st = slStatus(s, found && found.has(s.n));
        const label = `Scan ${s.n}${s.pages.length ? ", pp. " + [...new Set(s.pages)].join(", ") : ""}${s.entries[0]?.dates ? ", " + s.entries[0].dates : s.section ? ", " + s.section : ""}: ${SL_STATUS[st]}`;
        return (
          <button key={s.n} type="button" role="option" aria-selected={s.n === current} title={label} aria-label={label}
            className={"sl-cell sl-st-" + st + (s.n === current ? " is-current" : "")} onClick={() => onPick(s.n)}>
            {!dense && <span>{s.n}</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------
   WORKSPACE: the scan and what has been read from it
   ------------------------------------------------------------ */
function Workspace({ data, col, scan, question, files, edits, found, onStep, onEdit, onLink }) {
  const st = slStatus(scan, found);
  const file = files && files.get(scan.file);
  const [adding, setAdding] = uS("");
  const extraKey = `${col.id}#${scan.n}#extra`;
  const extra = edits[extraKey]?.items || [];
  return (
    <section className="sl-ws">
      <ScanViewer file={file} scan={scan} col={col} hasFolder={!!files} onStep={onStep}/>
      <aside className="sl-read" aria-label={`Scan ${scan.n} readings`}>
        <div className="sl-read-h">
          <div>
            <div className="sl-read-t">Scan {scan.n}</div>
            <div className="sl-read-m">
              {scan.pages.length ? "pp. " + [...new Set(scan.pages)].join(", ") : scan.section || "No page data"}
            </div>
          </div>
          <span className={"sl-pill sl-st-" + st}>{SL_STATUS[st]}</span>
        </div>

        {question && (
          <div className={"sl-qbox sl-qbox-" + st}>
            <div className="sl-qbox-t"><span className="material-symbols-rounded">quiz</span>{question.label}</div>
            {st === "unread" && <p>Not read for this question yet.</p>}
            {st === "unavailable" && <p>The archive's own image is missing (PLIK NIEDOSTĘPNY). This is a gap in coverage, not a negative result.</p>}
            {st === "blank" && <p>Blank pages.</p>}
            {(st === "none" || st === "near" || st === "withdrawn" || st === "found") && <p>{st === "found" ? "A reading here is linked as a match." : "Read: no " + question.label.split(",")[0] + " in any spelling."}</p>}
            {scan.withdrawn && <p className="sl-withdrawn"><span className="material-symbols-rounded">undo</span>{scan.withdrawn}</p>}
            {scan.near && scan.near.length > 0 && (
              <div className="sl-near">
                <div className="sl-near-h">Similar names ruled out</div>
                <ul>{scan.near.map((n, i) => <li key={i}><Reading text={n}/></li>)}</ul>
              </div>
            )}
          </div>
        )}

        {scan.entries.length === 0 && extra.length === 0 && (
          <p className="sl-noindex">{scan.status === "read" ? "Read, but not indexed name by name. Add readings below as you transcribe." : "No index for this scan yet."}</p>
        )}
        {scan.entries.map((e, ei) => (
          <div key={ei} className="sl-entry">
            <div className="sl-entry-h"><span className="mono">p. {e.page}</span>{e.dates && <span>{e.dates}</span>}</div>
            {e.blank ? <p className="sl-muted">Blank pages.</p> : (
              <ol className="sl-items">
                {e.items.map((it, ii) => (
                  <ReadingRow key={ii} k={slKey(col.id, scan.n, ei, ii)} item={it} edit={edits[slKey(col.id, scan.n, ei, ii)]} onEdit={onEdit} onLink={onLink}/>
                ))}
              </ol>
            )}
          </div>
        ))}
        {extra.length > 0 && (
          <div className="sl-entry">
            <div className="sl-entry-h"><span>Added readings</span></div>
            <ol className="sl-items">
              {extra.map((t, i) => <ReadingRow key={i} k={`${extraKey}#${i}`} item={{ text: t, uncertain: t.includes("?"), near: false }}
                edit={edits[`${extraKey}#${i}`]} onEdit={onEdit} onLink={onLink}/>)}
            </ol>
          </div>
        )}
        <form className="sl-add" onSubmit={(e) => { e.preventDefault(); if (!adding.trim()) return; onEdit(extraKey, { items: [...extra, adding.trim()] }); setAdding(""); }}>
          <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add a reading, e.g. Johann Georg ex Gottfried Dirl? & Maria"
            aria-label="Add a reading"/>
          <IconButton icon="add" title="Add reading" type="submit"/>
        </form>
        <p className="sl-hint">Mark an uncertain reading with ? after the word.</p>
      </aside>
    </section>
  );
}

function ReadingRow({ k, item, edit, onEdit, onLink }) {
  const [editing, setEditing] = uS(false);
  const text = edit?.text ?? item.text;
  const [draft, setDraft] = uS(text);
  const link = edit?.link;
  return (
    <li className={"sl-item" + (item.near ? " is-near" : "") + (link ? " is-linked" : "")}>
      {editing ? (
        <form className="sl-item-edit" onSubmit={(e) => { e.preventDefault(); onEdit(k, { text: draft.trim() || item.text }); setEditing(false); }}>
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={2} autoFocus aria-label="Reading"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form.requestSubmit(); } if (e.key === "Escape") setEditing(false); }}/>
          <div className="sl-item-edit-a">
            {edit?.text && <button type="button" className="sl-link" onClick={() => { onEdit(k, { text: undefined }); setEditing(false); }}>Restore original</button>}
            <Button variant="text" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
            <Button variant="filled" size="sm" type="submit">Save</Button>
          </div>
        </form>
      ) : (
        <>
          <span className="sl-item-t"><Reading text={text}/>{edit?.text && <span className="sl-edited" title={`Originally: ${item.text}`}>edited</span>}</span>
          {item.near && <span className="sl-tag-near" title="Similar to a researched name">similar</span>}
          {link && <span className={"sl-linkchip sl-stance-" + link.stance}><span className="material-symbols-rounded">person</span>{link.name}</span>}
          <span className="sl-item-a">
            <button type="button" onClick={() => { setDraft(text); setEditing(true); }} title="Edit reading" aria-label="Edit reading"><span className="material-symbols-rounded">edit</span></button>
            <button type="button" onClick={() => onLink(k, text)} title="Link to a person or use as evidence" aria-label="Link to a person or use as evidence"><span className="material-symbols-rounded">person_add</span></button>
          </span>
        </>
      )}
    </li>
  );
}

/* ------------------------------------------------------------
   SCAN VIEWER: images stay on the researcher's computer
   ------------------------------------------------------------ */
function ScanViewer({ file, scan, col, hasFolder, onStep }) {
  const [url, setUrl] = uS(null);
  const [z, setZ] = uS(1);
  const [pan, setPan] = uS({ x: 0, y: 0 });
  const drag = uR(null);
  uE(() => {
    if (!file) { setUrl(null); return; }
    const u = URL.createObjectURL(file); setUrl(u); setZ(1); setPan({ x: 0, y: 0 });
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const zoom = (d) => setZ(v => Math.min(6, Math.max(1, +(v * d).toFixed(2))));
  return (
    <div className="sl-view">
      <div className="sl-view-bar">
        <IconButton icon="chevron_left" title="Previous scan (←)" onClick={() => onStep(-1)}/>
        <span className="sl-view-f mono" title={scan.file}>{scan.file}</span>
        <IconButton icon="chevron_right" title="Next scan (→)" onClick={() => onStep(1)}/>
        <span className="sl-view-sp"/>
        {url && <>
          <IconButton icon="zoom_out" title="Zoom out" onClick={() => zoom(1 / 1.4)}/>
          <span className="sl-view-z mono">{Math.round(z * 100)}%</span>
          <IconButton icon="zoom_in" title="Zoom in" onClick={() => zoom(1.4)}/>
          <IconButton icon="fit_screen" title="Fit" onClick={() => { setZ(1); setPan({ x: 0, y: 0 }); }}/>
        </>}
      </div>
      <div className={"sl-canvas" + (url ? " has-img" : "")}
        onWheel={(e) => { if (url && (e.ctrlKey || e.metaKey)) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15); } }}
        onPointerDown={(e) => { if (!url) return; drag.current = { x: e.clientX, y: e.clientY, p: pan }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { const d = drag.current; if (!d) return; setPan({ x: d.p.x + (e.clientX - d.x), y: d.p.y + (e.clientY - d.y) }); }}
        onPointerUp={() => { drag.current = null; }}>
        {url ? (
          <img src={url} alt={`Scan ${scan.n} of ${col.title}`} draggable="false"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${z})` }}/>
        ) : (
          <div className="sl-noimg">
            <span className="material-symbols-rounded">image</span>
            {scan.status === "unavailable" ? (
              <><b>No image</b><p>The archive's own viewer shows this scan as unavailable.</p></>
            ) : hasFolder ? (
              <><b>Not in the open folder</b><p className="mono">{scan.file}</p><p>Open the folder that holds this register's scans.</p></>
            ) : (
              <><b>This scan is on your computer</b>
                <p>Scans aren't uploaded. Open your scans folder to view them here.</p>
                <p className="mono sl-muted">{col.folder}/{scan.file}</p></>
            )}
            <a className="btn btn-text btn-sm" href={col.online.url} target="_blank" rel="noopener noreferrer">View the register on {col.online.site}</a>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------
   SEARCH across every index, every near-miss note, every added reading
   ------------------------------------------------------------ */
function SearchResults({ data, query, variants, edits, onOpen, onQuestion }) {
  const match = slMatcher(query, variants);
  const nq = slNorm(query).trim();
  const asked = data.questions.find(q => q.variants.some(v => slNorm(v).trim() === nq || slNorm(v).includes(nq) && nq.length > 4));
  const groups = uM(() => {
    if (!match) return [];
    return data.collections.map(c => {
      const hits = [];
      c.scans.forEach(s => {
        s.entries.forEach((e, ei) => { if (e.dates && /\d/.test(query) && match(e.dates)) hits.push({ n: s.n, where: `p. ${e.page}`, text: `${e.dates}: ${e.items.length} readings`, kind: "page" }); });
        s.entries.forEach((e, ei) => e.items.forEach((it, ii) => {
          const t = edits[slKey(c.id, s.n, ei, ii)]?.text ?? it.text;
          if (match(t)) hits.push({ n: s.n, where: `p. ${e.page}${e.dates ? " · " + e.dates : ""}`, text: t, kind: "reading" });
        }));
        // near-miss notes from read logs only where there is no index (indexed scans already searched above)
        if (!s.entries.length) (s.near || []).forEach(t => { if (match(t)) hits.push({ n: s.n, where: s.section || "", text: t, kind: "ruled out" }); });
        (edits[`${c.id}#${s.n}#extra`]?.items || []).forEach(t => { if (match(t)) hits.push({ n: s.n, where: "added reading", text: t, kind: "reading" }); });
      });
      return { c, hits };
    }).filter(g => g.hits.length);
  }, [data, query, variants, edits]);
  const total = groups.reduce((t, g) => t + g.hits.length, 0);
  return (
    <section className="sl-results">
      <h1 className="sl-h1">{total} {total === 1 ? "match" : "matches"} for “{query.trim()}”</h1>
      {asked && (
        <button type="button" className="sl-askedcard" onClick={() => onQuestion(asked.id)}>
          <span className="material-symbols-rounded">quiz</span>
          <span><b>This is a research question: {asked.label}</b>
            <span className="sl-muted">{asked.conclusion} Open it to see what was read and what was ruled out.</span></span>
          <span className="material-symbols-rounded">chevron_right</span>
        </button>
      )}
      <p className="sl-sub">{variants ? "Including spelling variants. " : "Exact spelling only. "}Searches index readings, added readings and the near-miss notes in your read logs.</p>
      {groups.length === 0 && <p className="sl-sub">Nothing in the indexes. Registers read without a name-by-name index (the Bürgerbuch volumes) are covered only by their read-log notes.</p>}
      {groups.map(g => (
        <div key={g.c.id} className="sl-rgroup">
          <h2 className="sl-h2">{g.c.title} <span className="sl-muted">{slRef(g.c)} · {g.hits.length}</span></h2>
          <ul className="sl-rlist">
            {g.hits.slice(0, 200).map((h, i) => (
              <li key={i}>
                <button type="button" onClick={() => onOpen(g.c.id, h.n)}>
                  <span className="sl-r-n mono">Scan {h.n}</span>
                  <span className="sl-r-w">{h.where}</span>
                  <span className="sl-r-t"><Reading text={h.text}/></span>
                  {h.kind === "ruled out" && <span className="sl-tag-near">ruled out</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/* ------------------------------------------------------------
   RESEARCH QUESTION: coverage and negative evidence
   ------------------------------------------------------------ */
function QuestionView({ data, q, foundBy, edits, onOpen }) {
  const rows = data.collections.map(c => {
    const st = {}; c.scans.forEach(s => { const k = slStatus(s, foundBy[c.id] && foundBy[c.id].has(s.n)); st[k] = (st[k] || 0) + 1; });
    return { c, st };
  });
  const near = [];
  data.collections.forEach(c => c.scans.forEach(s => (s.near || []).forEach(t => near.push({ c, s, t }))));
  const links = Object.entries(edits).filter(([, v]) => v.link).map(([k, v]) => { const [cid, n] = k.split("#"); return { c: data.collections.find(x => x.id === cid), n: +n, link: v.link, text: v.text }; });
  return (
    <section className="sl-results">
      <div className="sl-crumb">{q.project}</div>
      <h1 className="sl-h1">{q.label}</h1>
      <p className="sl-concl"><span className="material-symbols-rounded">rule</span>{q.conclusion}</p>
      <div className="sl-variants-list">{q.variants.map(v => <span key={v} className="chip">{v}</span>)}</div>

      <h2 className="sl-h2">Coverage</h2>
      <div className="sl-covtable">
        {rows.map(({ c, st }) => (
          <button key={c.id} type="button" className="sl-covrow" onClick={() => onOpen(c.id)}>
            <span className="sl-covrow-t"><b>{c.title}</b><span className="sl-muted">{slRef(c)} · read {c.readYears}</span></span>
            <CoverageBar scans={c.scans} found={foundBy[c.id]} size="lg"/>
            <span className="sl-covrow-n">{(st.none || 0) + (st.near || 0) + (st.withdrawn || 0) + (st.found || 0) + (st.blank || 0)} of {c.scans.length} read{st.unavailable ? ` · ${st.unavailable} unavailable` : ""}</span>
          </button>
        ))}
      </div>

      {links.length > 0 && <>
        <h2 className="sl-h2">Linked readings</h2>
        <ul className="sl-rlist">{links.map((l, i) => (
          <li key={i}><button type="button" onClick={() => onOpen(l.c.id, l.n)}>
            <span className="sl-r-n mono">Scan {l.n}</span><span className="sl-r-w">{l.c.unit.split("_")[0]}</span>
            <span className="sl-r-t">{l.link.name}: {l.link.stance === "match" ? "match" : l.link.stance === "against" ? "evidence against" : "mention"}{l.link.note ? ` (${l.link.note})` : ""}</span>
          </button></li>))}</ul>
      </>}

      <h2 className="sl-h2">Ruled out ({near.length + q.withdrawn.length})</h2>
      <p className="sl-sub">Names that looked close and were checked. Kept so nobody has to check them again.</p>
      <ul className="sl-rlist">
        {q.withdrawn.map((w, i) => {
          const c = data.collections.find(x => x.id === w.collection);
          return <li key={"w" + i}><button type="button" onClick={() => onOpen(c.id, w.scan)}>
            <span className="sl-r-n mono">Scan {w.scan}</span><span className="sl-r-w">{c.unit.split("_")[0]}</span>
            <span className="sl-r-t">{w.text}</span><span className="sl-tag-with">withdrawn</span></button></li>;
        })}
        {near.map((x, i) => (
          <li key={i}><button type="button" onClick={() => onOpen(x.c.id, x.s.n)}>
            <span className="sl-r-n mono">Scan {x.s.n}</span><span className="sl-r-w">{x.c.unit.split("_")[0]}</span>
            <span className="sl-r-t"><Reading text={x.t}/></span></button></li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------
   LINK a reading to a person, as a match, a mention or evidence against
   ------------------------------------------------------------ */
function LinkDialog({ reading, current, question, onClose, onSave }) {
  const [pid, setPid] = uS(current?.id || SL_PEOPLE[0].id);
  const [stance, setStance] = uS(current?.stance || "mention");
  const [note, setNote] = uS(current?.note || "");
  const ref = uR(null);
  uE(() => { ref.current?.focus(); }, []);
  const person = SL_PEOPLE.find(p => p.id === pid);
  return (
    <div className="sl-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="sl-dialog" role="dialog" aria-label="Link reading" tabIndex={-1} ref={ref}
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
        onSubmit={(e) => { e.preventDefault(); onSave({ id: pid, name: person.name, stance, note: note.trim() }); }}>
        <div className="sl-dialog-h"><div><div className="overline">Link reading</div><div className="sl-dialog-r"><Reading text={reading}/></div></div>
          <IconButton icon="close" title="Close" onClick={onClose}/></div>
        <fieldset className="sl-fs"><legend className="overline">Person</legend>
          {SL_PEOPLE.map(p => (
            <label key={p.id} className={"sl-opt" + (pid === p.id ? " is-on" : "")}>
              <input type="radio" name="sl-p" checked={pid === p.id} onChange={() => setPid(p.id)}/>
              <span><b>{p.name}</b>{p.life && <span className="sl-muted"> · {p.life}</span>}<br/><span className="sl-muted">{p.note}</span></span>
            </label>
          ))}
        </fieldset>
        <fieldset className="sl-fs"><legend className="overline">This reading is</legend>
          {[["match", "A record of this person", "Counts as found for the research question"],
            ["mention", "A mention to keep in view", "A relative, sponsor or namesake"],
            ["against", "Evidence against a hypothesis", "Attach to a candidate parent set in the tree"]].map(([v, t, d]) => (
            <label key={v} className={"sl-opt" + (stance === v ? " is-on" : "")}>
              <input type="radio" name="sl-s" checked={stance === v} onChange={() => setStance(v)}/>
              <span><b>{t}</b><br/><span className="sl-muted">{d}</span></span>
            </label>
          ))}
        </fieldset>
        <label className="sl-note"><span className="overline">Note</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Why, e.g. same father's name and parish"/></label>
        <div className="sl-dialog-a">
          {current && <button type="button" className="sl-link" onClick={() => onSave(undefined)}>Remove link</button>}
          <Button variant="text" onClick={onClose}>Cancel</Button>
          <Button variant="filled" type="submit" icon="link">Save link</Button>
        </div>
      </form>
    </div>
  );
}

Object.assign(window, { SourceLibrary, slNorm, slMatcher, slStatus, slSearchable });
