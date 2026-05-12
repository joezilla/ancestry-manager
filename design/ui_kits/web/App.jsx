/* global React */
const { useState } = React;

const SEED_PEOPLE = [
  // gen 0: great-grandparents (row 0)
  { id: "p1", given: "Patrick", surname: "O'Sullivan", initials: "PO", birth: "1862", death: "1934", place: "Cork, IE", row: 0, col: 0, status: "verified", tone: "primary", sources: 4 },
  { id: "p2", given: "Ellen",   surname: "Murphy",     initials: "EM", birth: "1865", death: "1928", place: "Cork, IE", row: 0, col: 2, status: "verified", tone: "amber", sources: 3 },
  { id: "p3", given: "John",    surname: "Kelleher",   initials: "JK", birth: "1858", death: "1921", place: "Kerry, IE", row: 0, col: 5, status: "verified", tone: "primary", sources: 2 },
  { id: "p4", given: "Mary",    surname: "Burke",      initials: "MB", birth: "1860", death: "1939", place: "Kerry, IE", row: 0, col: 7, status: "conflict", tone: "amber", sources: 5 },
  // gen 1: grandparents (row 1)
  { id: "p5", given: "Daniel",    surname: "O'Sullivan", initials: "DO", birth: "1890", death: "1965", place: "Cork, IE",   row: 2, col: 1, status: "verified", tone: "primary", sources: 6 },
  { id: "p6", given: "Catherine", surname: "Kelleher",   initials: "CK", birth: "1893", death: "1971", place: "Cork, IE",   row: 2, col: 6, status: "verified", tone: "amber",   sources: 4 },
  // gen 2: focal (row 2)
  { id: "p7", given: "Margaret", surname: "O'Sullivan", initials: "MO", birth: "1894", death: "1972", place: "Cork → New York", row: 3, col: 3, status: "verified", tone: "amber", sources: 9,
    spouse: "James Kelleher", marriage: "1916", baptised: "St. Finbarr's, Cork · 1894", deathPlace: "Brooklyn, NY", migration: "Cork → New York, 1912" },
  { id: "p8", given: "James",    surname: "Kelleher",   initials: "JK", birth: "1889", death: "1956", place: "Brooklyn, NY",   row: 3, col: 5, status: "conflict", tone: "primary", sources: 7 },
];

const SEED_EDGES = [
  { from: "p1", to: "p5", kind: "parent" },
  { from: "p2", to: "p5", kind: "parent" },
  { from: "p3", to: "p6", kind: "parent" },
  { from: "p4", to: "p6", kind: "parent" },
  { from: "p5", to: "p7", kind: "parent" },
  { from: "p6", to: "p7", kind: "parent" },
  { from: "p1", to: "p2", kind: "spouse" },
  { from: "p3", to: "p4", kind: "spouse" },
  { from: "p5", to: "p6", kind: "spouse" },
  { from: "p7", to: "p8", kind: "spouse" },
];

function App() {
  const [view, setView] = useState("tree");
  const [people, setPeople] = useState(SEED_PEOPLE);
  const [edges, setEdges] = useState(SEED_EDGES);
  const [focusId, setFocusId] = useState("p7");
  const [query, setQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [toast, setToast] = useState(null);

  const focal = people.find((p) => p.id === focusId);

  const handleAdd = (data) => {
    const id = "p" + (people.length + 1);
    const initials = (data.given[0] + (data.surname[0] || "")).toUpperCase();
    const newPerson = {
      id, given: data.given, surname: data.surname,
      initials, birth: data.birth || "?", death: data.living ? "" : "?",
      place: data.place, living: data.living,
      row: data.relation === "parent" ? Math.max(0, (focal?.row ?? 3) - 1) : (focal?.row ?? 3) + 1,
      col: Math.min(7, (focal?.col ?? 3) + 2),
      status: "draft", tone: "primary", sources: 0,
    };
    setPeople([...people, newPerson]);
    if (focal) {
      const kind = data.relation === "spouse" ? "spouse" : "parent";
      const edge = data.relation === "parent"
        ? { from: id, to: focal.id, kind: "parent" }
        : data.relation === "child"
        ? { from: focal.id, to: id, kind: "parent" }
        : { from: focal.id, to: id, kind };
      setEdges([...edges, edge]);
    }
    setAddOpen(false);
    setFocusId(id);
    setToast(`Added ${data.given} ${data.surname}`.trim());
    setTimeout(() => setToast(null), 4000);
  };

  return (
    <div className="app">
      <Topbar onSearch={setQuery} query={query}/>
      <div className="shell">
        <Sidebar active={view} onChange={setView}/>
        <main className="main">
          {view === "tree" ? (
            <TreeCanvas people={people} edges={edges} focusId={focusId} onSelect={(p) => setFocusId(p.id)}/>
          ) : (
            <div className="empty-view">
              <span className="material-symbols-rounded empty-ic">construction</span>
              <div className="empty-title">{view} view</div>
              <div className="empty-sub">Demo limited to the tree canvas. The rest is sketched in the kit's component library.</div>
            </div>
          )}
        </main>
        <PersonDrawer person={focal} onClose={() => setFocusId(null)}/>
      </div>

      <div className="fab-pos">
        <Fab icon="person_add" label="Add person" onClick={() => setAddOpen(true)}/>
      </div>

      <AddPersonDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onSubmit={handleAdd}
        anchorPerson={focal}
      />

      {toast && (
        <div className="toast-pos">
          <Toast message={toast} action="Undo" onAction={() => setToast(null)} onDismiss={() => setToast(null)}/>
        </div>
      )}
    </div>
  );
}

Object.assign(window, { App });
