/* global React, IOSFrame */
const { useState } = React;

function MobileApp() {
  const [tab, setTab] = useState("tree");
  const [open, setOpen] = useState(null); // person sheet

  const PEOPLE = [
    { initials: "MO", given: "Margaret", surname: "O'Sullivan", years: "1894 – 1972", place: "Cork → New York", tone: "amber", status: "verified" },
    { initials: "JK", given: "James", surname: "Kelleher", years: "1889 – 1956", place: "Brooklyn, NY", tone: "primary", status: "conflict" },
    { initials: "DO", given: "Daniel", surname: "O'Sullivan", years: "1890 – 1965", place: "Cork, IE", tone: "primary", status: "verified" },
    { initials: "CK", given: "Catherine", surname: "Kelleher", years: "1893 – 1971", place: "Cork, IE", tone: "amber", status: "verified" },
    { initials: "PO", given: "Patrick", surname: "O'Sullivan", years: "1862 – 1934", place: "Cork, IE", tone: "primary", status: "verified" },
  ];

  return (
    <div className="m-app">
      <div className="m-topbar">
        <span className="m-tree-name">O'Sullivan family</span>
        <div className="m-top-actions">
          <button className="m-ib"><span className="material-symbols-rounded">search</span></button>
          <button className="m-ib"><span className="material-symbols-rounded">filter_list</span></button>
        </div>
      </div>

      <div className="m-content">
        {tab === "tree" && <MobileTree people={PEOPLE} onOpen={setOpen}/>}
        {tab === "discover" && <MobileMatchList/>}
        {tab === "activity" && <MobileActivity/>}
        {tab === "you" && <MobileYou/>}
      </div>

      <nav className="m-tabbar">
        {[
          { id: "tree", icon: "park", label: "Tree" },
          { id: "discover", icon: "auto_awesome", label: "Discover" },
          { id: "activity", icon: "notifications", label: "Activity" },
          { id: "you", icon: "person", label: "You" },
        ].map((t) => (
          <button
            key={t.id}
            className={"m-tab" + (tab === t.id ? " is-active" : "")}
            onClick={() => setTab(t.id)}
          >
            <span className="material-symbols-rounded">{t.icon}</span>
            <span className="m-tab-lbl">{t.label}</span>
          </button>
        ))}
      </nav>

      {open && <MobilePerson person={open} onClose={() => setOpen(null)}/>}
    </div>
  );
}

function MobileTree({ people, onOpen }) {
  return (
    <div className="m-list">
      <div className="m-section-h">
        <span className="m-overline">Generation 4 · great-grandparents</span>
      </div>
      {people.slice(4).map((p, i) => <MobileRow key={i} p={p} onOpen={onOpen}/>)}
      <div className="m-section-h">
        <span className="m-overline">Generation 3 · grandparents</span>
      </div>
      {people.slice(2,4).map((p, i) => <MobileRow key={i} p={p} onOpen={onOpen}/>)}
      <div className="m-section-h">
        <span className="m-overline">Generation 2 · focal</span>
      </div>
      {people.slice(0,2).map((p, i) => <MobileRow key={i} p={p} onOpen={onOpen} highlight={i === 0}/>)}
    </div>
  );
}

function MobileRow({ p, onOpen, highlight }) {
  return (
    <button className={"m-row" + (highlight ? " is-highlight" : "")} onClick={() => onOpen?.(p)}>
      <span className={`m-av m-av-${p.tone}`}>{p.initials}</span>
      <div className="m-row-body">
        <div className="m-row-name">{p.given} <span className="m-row-surname">{p.surname}</span></div>
        <div className="m-row-meta">{p.years}</div>
        <div className="m-row-place"><span className="material-symbols-rounded">location_on</span>{p.place}</div>
      </div>
      <span className={`m-dot m-dot-${p.status}`}/>
    </button>
  );
}

function MobileMatchList() {
  return (
    <div className="m-list">
      <div className="m-section-h"><span className="m-overline">3 new record matches</span></div>
      <MobileMatch
        title="1901 Irish Census"
        sub="Margaret O'Sullivan · Ballincollig"
        confidence={92}
      />
      <MobileMatch
        title="GRO Birth Record"
        sub="James Kelleher · Tralee, 1889"
        confidence={78}
      />
      <MobileMatch
        title="NY Passenger List"
        sub="SS Celtic · arr. 1912"
        confidence={86}
      />
    </div>
  );
}

function MobileMatch({ title, sub, confidence }) {
  return (
    <div className="m-card">
      <div className="m-card-head">
        <span className="material-symbols-rounded m-card-ic">collections_bookmark</span>
        <div>
          <div className="m-card-title">{title}</div>
          <div className="m-card-sub">{sub}</div>
        </div>
        <span className="m-pill">{confidence}%</span>
      </div>
      <div className="m-card-actions">
        <button className="m-btn m-btn-tonal">Review</button>
        <button className="m-btn m-btn-filled">Accept</button>
      </div>
    </div>
  );
}

function MobileActivity() {
  return (
    <div className="m-list">
      <div className="m-section-h"><span className="m-overline">Today</span></div>
      <ActivityRow icon="person_add" who="You" what="added Catherine Kelleher" when="4m ago"/>
      <ActivityRow icon="attach_file" who="Liam K." what="attached a baptism record" when="1h ago"/>
      <div className="m-section-h"><span className="m-overline">Yesterday</span></div>
      <ActivityRow icon="auto_awesome" who="Rootline" what="found 3 new matches" when="Wed"/>
      <ActivityRow icon="edit" who="Áine O." what="edited birth date for Margaret" when="Tue"/>
    </div>
  );
}
function ActivityRow({ icon, who, what, when }) {
  return (
    <div className="m-row m-act">
      <span className="m-act-ic"><span className="material-symbols-rounded">{icon}</span></span>
      <div className="m-row-body">
        <div className="m-row-name"><b>{who}</b> {what}</div>
        <div className="m-row-meta">{when}</div>
      </div>
    </div>
  );
}

function MobileYou() {
  return (
    <div className="m-you">
      <div className="m-you-hero">
        <span className="m-av m-av-amber" style={{ width: 72, height: 72, fontSize: 24 }}>DK</span>
        <div className="m-you-name">Daniel Kelleher</div>
        <div className="m-you-sub">Keeper of 1,284 people</div>
      </div>
      <div className="m-you-stats">
        <div><b>1,284</b><span>People</span></div>
        <div><b>412</b><span>Sources</span></div>
        <div><b>7</b><span>Trees</span></div>
      </div>
      <div className="m-you-list">
        <YouRow icon="groups" label="Collaborators" badge="4"/>
        <YouRow icon="share" label="Share tree"/>
        <YouRow icon="cloud_done" label="Backup & sync"/>
        <YouRow icon="settings" label="Settings"/>
      </div>
    </div>
  );
}
function YouRow({ icon, label, badge }) {
  return (
    <button className="m-row">
      <span className="m-act-ic"><span className="material-symbols-rounded">{icon}</span></span>
      <div className="m-row-body"><div className="m-row-name">{label}</div></div>
      {badge && <span className="m-pill">{badge}</span>}
      <span className="material-symbols-rounded m-chev">chevron_right</span>
    </button>
  );
}

function MobilePerson({ person, onClose }) {
  return (
    <div className="m-sheet" onClick={onClose}>
      <div className="m-sheet-card" onClick={(e) => e.stopPropagation()}>
        <div className="m-sheet-grab"/>
        <div className="m-sheet-hero">
          <span className={`m-av m-av-${person.tone}`} style={{ width: 72, height: 72, fontSize: 24 }}>{person.initials}</span>
          <div className="m-sheet-given">{person.given}</div>
          <div className="m-sheet-surname">{person.surname}</div>
          <div className="m-sheet-years">{person.years}</div>
        </div>
        <div className="m-sheet-facts">
          <FactRowM icon="cake" label="Born" value={"1894 · " + person.place}/>
          <FactRowM icon="favorite" label="Married" value="James Kelleher, 1916"/>
          <FactRowM icon="history_edu" label="Died" value="1972 · Brooklyn, NY"/>
          <FactRowM icon="collections_bookmark" label="Sources" value="9 attached"/>
        </div>
        <div className="m-sheet-actions">
          <button className="m-btn m-btn-tonal">View in tree</button>
          <button className="m-btn m-btn-filled">Edit</button>
        </div>
      </div>
    </div>
  );
}
function FactRowM({ icon, label, value }) {
  return (
    <div className="m-fact">
      <span className="material-symbols-rounded">{icon}</span>
      <div>
        <div className="m-fact-l">{label}</div>
        <div className="m-fact-v">{value}</div>
      </div>
    </div>
  );
}

Object.assign(window, { MobileApp });
