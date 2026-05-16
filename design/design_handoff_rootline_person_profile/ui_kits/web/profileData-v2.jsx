/* global React */
/* ===========================================================
   profileData-v2 — Person-centric data following the schema:
   - Surety scale per Conclusion
   - Provenance (human / AI agent) per write
   - DateValue precision (exact / circa / before / between)
   - Multiple Conclusions per fact (conflicts preserved)
   - Three-layer Evidence chain (Source → Evidence → Region)
   - Time-bounded qualifiers (start_time, end_time)
   - Places with temporal validity
   - Artifacts with custody chain
   - Staged writes (AI-proposed, awaiting approval)
   - Categories + SmartGroup membership
   - Inline-citation aware body / notes
   =========================================================== */

const PROVENANCE = {
  HUMAN: { kind: "human", label: "You", who: "DK", icon: "person" },
  CLAUDE: { kind: "agent", label: "Claude Haiku", model: "claude-haiku-4-5", version: "2026-05-10", prompt_template_id: "research-v1", icon: "auto_awesome" },
  TRANSCRIBE: { kind: "agent", label: "Transcribe agent", model: "claude-sonnet-4-7", version: "2026-05-01", prompt_template_id: "transcribe-v2", icon: "auto_awesome" },
};

/* ----- People for relations + lineage ----- */
const PEOPLE_V2 = {
  "P-MARGARET":  { id: "P-01HZA9G4WPMARGARET00000001", given: "Margaret", surname: "O'Sullivan", maiden: "Walsh", initials: "MO", tone: "amber", sex: "female", lifespan: "1894–1972" },
  "P-DANIEL":    { id: "P-01HZA9G4WPDANIEL00000000002", given: "Daniel",  surname: "Walsh",      initials: "DW", tone: "primary", sex: "male",   lifespan: "1862–1939" },
  "P-BRIGID":    { id: "P-01HZA9G4WPBRIGID00000000003", given: "Brigid",  surname: "Walsh",      maiden: "O'Donovan", initials: "BO", tone: "amber",   sex: "female", lifespan: "1868–1941" },
  "P-JAMES":     { id: "P-01HZA9G4WPJAMES000000000004", given: "James",   surname: "Kelleher",   initials: "JK", tone: "primary", sex: "male",   lifespan: "1889–1956" },
  "P-CATHERINE": { id: "P-01HZA9G4WPCATHERINE00000005", given: "Catherine", surname: "Kelleher", initials: "CK", tone: "amber",   sex: "female", lifespan: "1918–2001" },
  "P-PATRICKJR": { id: "P-01HZA9G4WPPATRICKJR00000006", given: "Patrick", surname: "Kelleher",   initials: "PK", tone: "primary", sex: "male",   lifespan: "1921–1995" },
  "P-EILEEN":    { id: "P-01HZA9G4WPEILEEN00000000007", given: "Eileen",  surname: "Kelleher",   initials: "EK", tone: "amber",   sex: "female", lifespan: "1924–2010" },
  "P-THOMAS":    { id: "P-01HZA9G4WPTHOMAS00000000008", given: "Thomas",  surname: "Walsh",      initials: "TW", tone: "primary", sex: "male",   lifespan: "1896–1962" },
  "P-MARYW":     { id: "P-01HZA9G4WPMARYW000000000009", given: "Mary",    surname: "Walsh",      initials: "MW", tone: "amber",   sex: "female", lifespan: "1898–1979" },
  "P-JOHNW":     { id: "P-01HZA9G4WPJOHNW000000000010", given: "John",    surname: "Walsh",      initials: "JW", tone: "neutral", sex: "male",   lifespan: "1900–1918" },
  "P-MARGARET2": { id: "P-01HZA9G4WPMARGARET200000011", given: "Margaret", surname: "Walsh",     initials: "MW", tone: "amber",   sex: "female", lifespan: "1902–1989", isMergeCandidate: true },
};

const PERSON_V2 = {
  ...PEOPLE_V2["P-MARGARET"],
  rel: "great-grandmother",
  ancestry_record_id: "@I1456@",
  visibility: "family_only",
  hints: 4,
};

/* ----- Places with temporal validity ----- */
const PLACES = {
  "PL-SKIB":  { id: "PL-SKIB", name: "Skibbereen, Co. Cork", historical: [
    { from: 1602, to: 1922, name: "Skibbereen, Co. Cork, United Kingdom of Great Britain and Ireland" },
    { from: 1922, to: null, name: "Skibbereen, Co. Cork, Ireland" },
  ]},
  "PL-BOSTON": { id: "PL-BOSTON", name: "Boston, Massachusetts" },
  "PL-DORCHESTER": { id: "PL-DORCHESTER", name: "Dorchester, Suffolk, MA" },
  "PL-QTOWN":   { id: "PL-QTOWN", name: "Queenstown, Co. Cork", historical: [
    { from: 1849, to: 1920, name: "Queenstown, Co. Cork, UKGBI" },
    { from: 1920, to: null, name: "Cobh, Co. Cork, Ireland" },
  ]},
  "PL-ELLIS":   { id: "PL-ELLIS", name: "Ellis Island, NY" },
};

/* ----- Sources, each with Evidence (and a Region for the image) ----- */
const SOURCES_V2 = [
  { id: "S-MAR1916", thumb: "marriage",
    title: "Massachusetts Marriage Records, 1916",
    coll:  "Massachusetts Vital Records",
    captured: "1916-09-04", repo: "Massachusetts Archives",
    evidence: [
      { id: "EV-MR-1", subject_refs: ["P-MARGARET","P-JAMES"], statement: "Margaret O'Sullivan, age 22, marries James Kelleher, age 27, on 04 Sep 1916 at St. Brigid's, Boston.", region: "REG-MR-1" },
    ],
  },
  { id: "S-CEN1901", thumb: "census",
    title: "Census of Ireland, 1901",
    coll:  "Public Record Office of Ireland",
    captured: "1901-03-31", repo: "National Archives of Ireland",
    evidence: [
      { id: "EV-CN1-1", subject_refs: ["P-MARGARET"], statement: "Margaret Walsh, daughter, age 7, born Cork, RC, scholar.", region: "REG-CN1-1" },
      { id: "EV-CN1-2", subject_refs: ["P-DANIEL"],   statement: "Daniel Walsh, head, age 39, farmer, born Cork.",        region: "REG-CN1-2" },
    ],
  },
  { id: "S-CEN1911", thumb: "census",
    title: "Census of Ireland, 1911",
    coll:  "Public Record Office of Ireland",
    captured: "1911-04-02", repo: "National Archives of Ireland",
    evidence: [
      { id: "EV-CN2-1", subject_refs: ["P-MARGARET"], statement: "Margaret Walsh, daughter, age 17, born Cork, RC, dressmaker.", region: "REG-CN2-1" },
    ],
  },
  { id: "S-PAR1894", thumb: "parish",
    title: "Catholic Parish Registers — Skibbereen",
    coll:  "Diocese of Cork &amp; Ross",
    captured: "1894-03-19", repo: "Diocese of Cork &amp; Ross archives",
    evidence: [
      { id: "EV-PA-1", subject_refs: ["P-MARGARET"], statement: "Margaret Walsh, baptised 19 Mar 1894, born 14 Mar 1894, parents Daniel Walsh &amp; Brigid O'Donovan.", region: "REG-PA-1" },
    ],
  },
  { id: "S-SHIP1914", thumb: "ship",
    title: "New York Passenger Lists, 1914",
    coll:  "U.S. National Archives",
    captured: "1914-06-12", repo: "Ellis Island Foundation",
    evidence: [
      { id: "EV-SH-1", subject_refs: ["P-MARGARET"], statement: "Margaret Walsh, age 20, single, occupation 'servant', last residence Skibbereen — arrived S.S. Cymric 12 Jun 1914.", region: "REG-SH-1" },
    ],
  },
  { id: "S-DTH1972", thumb: "death",
    title: "Massachusetts Death Index, 1972",
    coll:  "Massachusetts Vital Records",
    captured: "1972-11-08", repo: "Massachusetts Archives",
    evidence: [
      { id: "EV-DT-1", subject_refs: ["P-MARGARET"], statement: "Margaret Kelleher (née Walsh), died 08 Nov 1972 at Carney Hospital, Dorchester, age 78.", region: "REG-DT-1" },
    ],
  },
  { id: "S-CEN1930", thumb: "census",
    title: "U.S. Federal Census, 1930",
    coll:  "U.S. Census Bureau",
    captured: "1930-04-08", repo: "U.S. National Archives",
    evidence: [
      { id: "EV-US1-1", subject_refs: ["P-MARGARET","P-JAMES"], statement: "Margaret Kelleher, wife, age 36, immigrated 1914, naturalized; household at 12 Mt Vernon St, Dorchester.", region: "REG-US1-1" },
    ],
  },
];

/* ----- The Conclusion-level facts (with conflicts, surety, provenance) ----- */
const FACTS_V2 = [
  {
    id: "F-NAME",
    fact: "name",
    type: "Name",
    icon: "badge",
    primary: { value: "Margaret Walsh", note: "Name at birth (maiden)", date: { precision: "exact", value: "1894-03-14" } },
    alternates: [
      { value: "Maggie Walsh",        note: "Diminutive · school records (1901)", surety: "low",    provenance: PROVENANCE.HUMAN },
      { value: "Margaret O'Sullivan", note: "Anglicised after emigration · 1914+", surety: "high",   provenance: PROVENANCE.HUMAN },
      { value: "Margaret Kelleher",   note: "Married name · 1916+",                surety: "certain",provenance: PROVENANCE.HUMAN },
    ],
    surety: "certain",
    provenance: PROVENANCE.HUMAN,
    evidence: [],
    preferred: true,
  },
  {
    id: "F-BORN",
    fact: "born",
    type: "Birth",
    icon: "child_care",
    primary: { value: { precision: "exact", display: "14 Mar 1894" }, place: "PL-SKIB" },
    conflicts: [
      { value: { precision: "exact", display: "14 Mar 1894" }, place: "PL-SKIB",
        surety: "high", source: "Parish register",
        provenance: PROVENANCE.HUMAN, evidence: ["S-PAR1894#EV-PA-1"], preferred: true,
        reasoning: "Closest to event; recorded 5 days after." },
      { value: { precision: "exact", display: "12 Mar 1894" }, place: "PL-SKIB",
        surety: "medium", source: "1901 Census (age 7)",
        provenance: PROVENANCE.HUMAN, evidence: ["S-CEN1901#EV-CN1-1"],
        reasoning: "Census ages were often rounded; date inferred from age + enumeration date." },
    ],
    year: 1894, age: 0,
  },
  {
    id: "F-BAPT",
    fact: "baptized",
    type: "Baptism",
    icon: "water_drop",
    primary: { value: "Roman Catholic, St Patrick's", date: { precision: "exact", display: "19 Mar 1894" }, place: "PL-SKIB" },
    surety: "certain",
    provenance: PROVENANCE.HUMAN,
    evidence: ["S-PAR1894#EV-PA-1"],
    year: 1894, age: 0,
  },
  {
    id: "F-RES1",
    fact: "residence",
    type: "Residence",
    icon: "home",
    primary: { value: "North Street, Skibbereen", place: "PL-SKIB", date: { precision: "between", from: "1894", to: "1914", display: "1894 – 1914" } },
    surety: "high",
    provenance: PROVENANCE.HUMAN,
    evidence: ["S-CEN1901#EV-CN1-1","S-CEN1911#EV-CN2-1"],
    year: 1901, age: 7,
    timebound: { start: 1894, end: 1914 },
  },
  {
    id: "F-OCC1",
    fact: "occupation",
    type: "Occupation",
    icon: "work",
    primary: { value: "Dressmaker", date: { precision: "between", from: "1911", to: "1914", display: "by 1911 – 1914" } },
    surety: "medium",
    provenance: PROVENANCE.HUMAN,
    evidence: ["S-CEN1911#EV-CN2-1"],
    year: 1911, age: 17,
    timebound: { start: 1911, end: 1914 },
  },
  {
    id: "F-EMIG",
    fact: "event",
    type: "Emigration",
    icon: "directions_boat",
    primary: {
      value: "S.S. Cymric · Queenstown → Ellis Island",
      date: { precision: "exact", display: "12 Jun 1914" },
      place: "PL-QTOWN",
    },
    surety: "certain",
    provenance: PROVENANCE.HUMAN,
    evidence: ["S-SHIP1914#EV-SH-1"],
    year: 1914, age: 20,
    gated: true,
  },
  {
    id: "F-MAR",
    fact: "married",
    type: "Marriage",
    icon: "favorite",
    primary: { value: "James Kelleher", date: { precision: "exact", display: "04 Sep 1916" }, place: "PL-BOSTON", spouseId: "P-JAMES" },
    surety: "certain",
    provenance: PROVENANCE.HUMAN,
    evidence: ["S-MAR1916#EV-MR-1"],
    year: 1916, age: 22,
    timebound: { start: 1916, end: 1956, note: "until his death" },
  },
  {
    id: "F-RES2",
    fact: "residence",
    type: "Residence",
    icon: "home",
    primary: { value: "12 Mt Vernon St, Dorchester", place: "PL-DORCHESTER", date: { precision: "between", from: "1916", to: "1972", display: "1916 – 1972" } },
    surety: "high",
    provenance: PROVENANCE.HUMAN,
    evidence: ["S-CEN1930#EV-US1-1"],
    year: 1916, age: 22,
    timebound: { start: 1916, end: 1972 },
  },
  {
    id: "F-OCC2",
    fact: "occupation",
    type: "Occupation",
    icon: "work",
    primary: { value: "Housewife · seamstress at home", date: { precision: "between", from: "1916", to: "c. 1965", display: "1916 – c. 1965" } },
    surety: "medium",
    provenance: PROVENANCE.CLAUDE,
    evidence: ["S-CEN1930#EV-US1-1"],
    reasoning: "Census occupation 'none'; family oral history recorded by note 2024-08-12 says she took in mending.",
    year: 1916, age: 22,
    timebound: { start: 1916, end: 1965 },
    staged: true,
  },
  {
    id: "F-CHILD1",
    fact: "event",
    type: "Birth of child",
    icon: "stroller",
    primary: { value: "Catherine Kelleher", date: { precision: "exact", display: "22 Apr 1918" }, place: "PL-BOSTON", relatedPersonId: "P-CATHERINE" },
    surety: "high",
    provenance: PROVENANCE.HUMAN,
    evidence: [],
    year: 1918, age: 24,
    family: true,
  },
  {
    id: "F-CHILD2",
    fact: "event",
    type: "Birth of child",
    icon: "stroller",
    primary: { value: "Patrick Kelleher", date: { precision: "exact", display: "11 Jan 1921" }, place: "PL-BOSTON", relatedPersonId: "P-PATRICKJR" },
    surety: "high",
    provenance: PROVENANCE.HUMAN,
    evidence: [],
    year: 1921, age: 27,
    family: true,
  },
  {
    id: "F-DTH",
    fact: "died",
    type: "Death",
    icon: "local_florist",
    primary: { value: { precision: "exact", display: "08 Nov 1972" }, place: "PL-DORCHESTER", note: "Carney Hospital · age 78" },
    surety: "certain",
    provenance: PROVENANCE.HUMAN,
    evidence: ["S-DTH1972#EV-DT-1"],
    year: 1972, age: 78,
  },
];

/* ----- Time-bounded fact bars (drawn down the timeline gutter) ----- */
const TIMEBANDS = FACTS_V2.filter(f => f.timebound).map(f => ({
  id: f.id, type: f.type, icon: f.icon, value: f.primary.value,
  start: f.timebound.start, end: f.timebound.end,
}));

/* ----- Relations (with surety + evidence + qualifiers) ----- */
const RELATIONS_V2 = {
  parents: [
    { id: "R-FATHER", kind: "parent", other: "P-DANIEL", role: "Father", surety: "certain", evidenceCount: 3, provenance: PROVENANCE.HUMAN, qualifier: null, asymmetric: false },
    { id: "R-MOTHER", kind: "parent", other: "P-BRIGID", role: "Mother", surety: "high",    evidenceCount: 2, provenance: PROVENANCE.HUMAN, qualifier: null, asymmetric: true },
  ],
  siblings: [
    { id: "R-S1", kind: "sibling", other: "P-THOMAS", surety: "high",   evidenceCount: 2, provenance: PROVENANCE.HUMAN },
    { id: "R-S2", kind: "sibling", other: "P-MARYW",  surety: "high",   evidenceCount: 2, provenance: PROVENANCE.HUMAN },
    { id: "R-S3", kind: "sibling", other: "P-JOHNW",  surety: "medium", evidenceCount: 1, provenance: PROVENANCE.CLAUDE, staged: true },
  ],
  union: {
    spouse: { id: "R-SPOUSE", kind: "spouse", other: "P-JAMES", surety: "certain", evidenceCount: 4, provenance: PROVENANCE.HUMAN, qualifier: "1916 – 1956 (his death)" },
    children: [
      { id: "R-C1", kind: "child", other: "P-CATHERINE", surety: "certain", evidenceCount: 3, provenance: PROVENANCE.HUMAN },
      { id: "R-C2", kind: "child", other: "P-PATRICKJR", surety: "high",    evidenceCount: 2, provenance: PROVENANCE.HUMAN },
      { id: "R-C3", kind: "child", other: "P-EILEEN",    surety: "medium",  evidenceCount: 1, provenance: PROVENANCE.HUMAN },
    ],
  },
};

/* ----- Lineage path: how the user descends from this person ----- */
const LINEAGE = [
  { id: "P-MARGARET",  rel: "Your great-grandmother", initials: "MO", tone: "amber" },
  { id: "P-CATHERINE", rel: "her daughter, your grandmother", initials: "CK", tone: "amber" },
  { id: "P-MOTHER",    rel: "her daughter, your mother", initials: "EM", tone: "amber" },
  { id: "P-YOU",       rel: "you", initials: "DK", tone: "primary" },
];

/* ----- Categories + SmartGroup membership ----- */
const CATEGORIES = [
  { id: "C-MAT", label: "Matrilineal line", kind: "category" },
  { id: "C-IRE", label: "Irish emigrants 1900–1925", kind: "category" },
  { id: "C-CATH", label: "Catholic Boston", kind: "category" },
];
const SMARTGROUPS = [
  { id: "SG-EMIG", label: "Walsh emigrants of West Cork", count: 12 },
  { id: "SG-DOR",  label: "Dorchester · 1920s",            count: 28 },
];

/* ----- Artifacts in/from Margaret's custody ----- */
const ARTIFACTS = [
  {
    id: "A-BIBLE",
    title: "Walsh family bible",
    icon: "menu_book",
    tint: "primary",
    summary: "Leather-bound, marked in pencil with Margaret's hand.",
    chain: [
      { person: "P-BRIGID",    from: 1898, to: 1941, note: "from her mother" },
      { person: "P-MARGARET",  from: 1941, to: 1972, note: "kept on the parlor shelf" },
      { person: "P-CATHERINE", from: 1972, to: 2001, note: "" },
      { person: "P-YOU",       from: 2001, to: null, note: "currently held" },
    ],
  },
  {
    id: "A-RING",
    title: "Gold claddagh ring",
    icon: "circle",
    tint: "secondary",
    summary: "Engraved 'M.W. 1916' inside band.",
    chain: [
      { person: "P-MARGARET", from: 1916, to: 1972, note: "wedding gift from James" },
      { person: "P-CATHERINE", from: 1972, to: 2001, note: "" },
      { person: "P-YOU",      from: 2001, to: null, note: "currently held" },
    ],
  },
  {
    id: "A-PHOTO",
    title: "Tintype portrait, c. 1912",
    icon: "photo_camera",
    tint: "tertiary",
    summary: "Sepia tintype, slightly faded. Stamped 'Murray Studio, Skibbereen.'",
    chain: [
      { person: "P-MARGARET", from: 1912, to: 1972, note: "" },
      { person: "P-CATHERINE", from: 1972, to: 2001, note: "" },
      { person: "P-YOU",      from: 2001, to: null, note: "scanned 2024" },
    ],
  },
];

/* ----- Staged AI writes pending review ----- */
const STAGED = [
  { id: "ST-1", fact: "F-OCC2",  field: "Occupation",
    before: "— (blank)", after: "Housewife · seamstress at home",
    provenance: PROVENANCE.CLAUDE, surety: "medium",
    reasoning: "Census occupation 'none'; family oral history note 2024-08-12 mentions she took in mending." },
  { id: "ST-2", fact: "F-BORN", field: "Place qualifier",
    before: "Skibbereen, Co. Cork, Ireland",
    after:  "Skibbereen, Co. Cork, UKGBI (1894-era jurisdiction)",
    provenance: PROVENANCE.CLAUDE, surety: "high",
    reasoning: "Place's temporal validity in 1894 was UKGBI; Republic of Ireland was 1922." },
  { id: "ST-3", fact: "rel", field: "Sibling: John Walsh (1900–1918)",
    before: "—", after: "Sibling, surety medium, cites 1901 Census",
    provenance: PROVENANCE.CLAUDE, surety: "medium",
    reasoning: "1901 Census shows additional child 'John, age 1' in Walsh household; not yet linked." },
];

/* ----- Notes feed (with inline citation pills) ----- */
const NOTES = [
  {
    id: "N-1", when: "2024-08-12", by: PROVENANCE.HUMAN,
    body: 'Aunt Catherine told me on the phone that Margaret took in mending after the children were born — "she could turn an old curtain into a wedding dress." Mentioned that the [[artifact:A-BIBLE|family bible]] sat on a shelf above the radio in Dorchester.',
  },
  {
    id: "N-2", when: "2024-09-03", by: PROVENANCE.CLAUDE,
    body: 'Checked the 1911 Census image again — listed occupation reads "dressmaker," not "seamstress," matching the [[source:S-CEN1911|Census of Ireland, 1911]] entry. Updated [[conclusion:P-MARGARET#F-OCC1|the occupation conclusion]].',
  },
];

/* ----- Sources mentioning this person, not yet cited as Conclusions ----- */
const UNCITED_SOURCES = [
  { id: "S-DRAFT-1", title: "1920 U.S. Federal Census", coll: "U.S. Census Bureau",
    hint: "Subject match: 1 evidence statement", thumb: "census" },
];

Object.assign(window, {
  PROVENANCE, PEOPLE_V2, PERSON_V2, PLACES, SOURCES_V2, FACTS_V2, TIMEBANDS,
  RELATIONS_V2, LINEAGE, CATEGORIES, SMARTGROUPS, ARTIFACTS, STAGED, NOTES, UNCITED_SOURCES,
});
