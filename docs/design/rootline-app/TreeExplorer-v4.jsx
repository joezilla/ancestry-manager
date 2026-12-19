/* global React */
/* ============================================================
   Rootline · Tree explorer v4
   A research view that grows from a center person. You reveal relatives
   in any direction, the layout reflows without moving what you were
   looking at, and the whole view can be saved and reopened later.
   Spec: TREE_VIEW_V4_SPEC.md
   ============================================================ */
const { useState: useS4, useMemo: useM4, useEffect: useE4, useRef: useR4, useLayoutEffect: useLE4, useCallback: useC4 } = React;

/* ------------------------------------------------------------
   SAMPLE DATA
   people: facts about a person
   unions: a couple (either side may be null)
   links:  child-to-union, with a kind: birth | adoptive | candidate
   ------------------------------------------------------------ */
const V4_PEOPLE = [
  { id: "cw-dw",  given: "Denis",     surname: "Walsh",      birth: "c. 1800", death: 1861, sex: "m", surety: "low", sources: 1, birthPlace: "Kilmurry, Cork" },
  { id: "cw-hl",  given: "Honora",    surname: "Lynch",      birth: "c. 1805", death: null, sex: "f", surety: "low", sources: 0 },
  { id: "cw-mw",  given: "Michael",   surname: "Walsh",      birth: "c. 1796", death: 1870, sex: "m", surety: "low", sources: 1, birthPlace: "Macroom, Cork" },
  { id: "cw-eb",  given: "Ellen",     surname: "Barry",      birth: "c. 1801", death: 1866, sex: "f", surety: "negligible", sources: 0 },
  { id: "ggm-pw", given: "Patrick",   surname: "Walsh",      birth: 1832, death: 1908, sex: "m", surety: "medium", hints: 1, sources: 1, birthPlace: "Kilmurry, Cork", deathPlace: "Cork city" },
  { id: "ggf-mq", given: "Mary",      surname: "Quirke",     birth: 1836, death: 1898, sex: "f", surety: "low", sources: 0, birthPlace: "Macroom, Cork" },
  { id: "ggm-jd", given: "John",      surname: "O'Donovan",  birth: 1840, death: 1912, sex: "m", surety: "medium", hints: 2, sources: 1, birthPlace: "Skibbereen, Cork" },
  { id: "ggm-cf", given: "Catherine", surname: "Fitzgerald", birth: 1844, death: 1903, sex: "f", surety: "medium", sources: 1 },
  { id: "ggm-tm", given: "Thomas",    surname: "Murphy",     birth: 1836, death: 1899, sex: "m", surety: "medium", sources: 1 },
  { id: "ggm-em", given: "Ellen",     surname: "McCarthy",   birth: 1840, death: 1905, sex: "f", surety: "low", sources: 0 },
  { id: "ggm-mk", given: "Michael",   surname: "Kelleher",   birth: 1828, death: 1894, sex: "m", surety: "low", sources: 0, birthPlace: "Bandon, Cork" },
  { id: "ggm-ah", given: "Anne",      surname: "Hurley",     birth: 1832, death: 1910, sex: "f", surety: "medium", hints: 1, sources: 1 },
  { id: "gp-dw",  given: "Daniel",    surname: "Walsh",      birth: 1862, death: 1939, sex: "m", surety: "high", hints: 3, sources: 4, birthPlace: "Cork city", deathPlace: "Cork city" },
  { id: "gp-bo",  given: "Brigid",    surname: "O'Donovan",  birth: 1868, death: 1941, sex: "f", surety: "high", sources: 3, birthPlace: "Skibbereen, Cork" },
  { id: "gp-jk",  given: "John",      surname: "Kelleher",   birth: 1859, death: 1928, sex: "m", surety: "high", hints: 1, sources: 3, birthPlace: "Bandon, Cork", deathPlace: "Boston, MA" },
  { id: "gp-mm",  given: "Margaret",  surname: "Murphy",     birth: 1864, death: 1933, sex: "f", surety: "high", sources: 2 },
  { id: "gp-sw",  given: "SeondWife", surname: "Jones",      birth: 1871, death: 1945, sex: "f", surety: "low", sources: 0 },
  { id: "s-tw",   given: "Thomas",    surname: "Walsh",      birth: 1896, death: 1962, sex: "m", surety: "high", sources: 2 },
  { id: "s-mw",   given: "Mary",      surname: "Walsh",      birth: 1898, death: 1979, sex: "f", surety: "high", sources: 2 },
  { id: "p-mo",   given: "Margaret",  surname: "O'Sullivan", maiden: "Walsh", birth: 1894, death: 1972, sex: "f", surety: "certain", hints: 2, sources: 9, birthPlace: "Cork city", deathPlace: "Boston, MA" },
  { id: "p-jk",   given: "James",     surname: "Kelleher",   birth: 1889, death: 1956, sex: "m", surety: "high", hints: 1, sources: 7, birthPlace: "Bandon, Cork", deathPlace: "Boston, MA" },
  { id: "s-pk",   given: "Patrick",   surname: "Kelleher",   birth: 1891, death: 1957, sex: "m", surety: "medium", sources: 1 },
  { id: "s-ek",   given: "Eileen",    surname: "Kelleher",   birth: 1893, death: 1980, sex: "f", surety: "medium", sources: 1 },
  { id: "s-bk",   given: "Bartholomew", surname: "Kelleher", birth: 1903, death: 1971, sex: "m", surety: "low", sources: 0, birthPlace: "Boston, MA" },
  { id: "x-bkw",  given: "Unknown",   surname: "", unknown: true, sex: "f", surety: "negligible", sources: 0 },
  { id: "c-ck",   given: "Catherine", surname: "Kelleher",   birth: 1918, death: 2001, sex: "f", surety: "certain", sources: 3, birthPlace: "Boston, MA" },
  { id: "c-pk",   given: "Patrick",   surname: "Kelleher",   birth: 1921, death: 1995, sex: "m", surety: "high", hints: 1, sources: 2 },
  { id: "c-eik",  given: "Eileen",    surname: "Kelleher",   birth: 1924, death: 2010, sex: "f", surety: "medium", sources: 1 },
  { id: "c-bk2",  given: "Nora",      surname: "Kelleher",   birth: 1931, death: 2004, sex: "f", surety: "low", sources: 0, added: "2026-12-15T10:00:00Z" },
];

const V4_UNIONS = [
  { id: "u-c1",  a: "cw-dw",  b: "cw-hl" },
  { id: "u-c2",  a: "cw-mw",  b: "cw-eb" },
  { id: "u-wq",  a: "ggm-pw", b: "ggf-mq" },
  { id: "u-of",  a: "ggm-jd", b: "ggm-cf" },
  { id: "u-kh",  a: "ggm-mk", b: "ggm-ah" },
  { id: "u-mm",  a: "ggm-tm", b: "ggm-em" },
  { id: "u-wd",  a: "gp-dw",  b: "gp-bo" },
  { id: "u-km",  a: "gp-jk",  b: "gp-mm" },
  { id: "u-kj",  a: "gp-jk",  b: "gp-sw" },
  { id: "u-mjk", a: "p-jk",   b: "p-mo" },
  { id: "u-bku", a: "s-bk",   b: "x-bkw" },
];

const V4_LINKS = [
  { id: "l-pw-c1", child: "ggm-pw", union: "u-c1", kind: "candidate", note: "Kilmurry baptism, 1832: son Patrick of Denis Walsh and Honora Lynch" },
  { id: "l-pw-c2", child: "ggm-pw", union: "u-c2", kind: "candidate", note: "Griffith's Valuation: a Patrick in Michael Walsh's household, same townland" },
  { id: "l-dw",  child: "gp-dw",  union: "u-wq",  kind: "birth" },
  { id: "l-bo",  child: "gp-bo",  union: "u-of",  kind: "birth" },
  { id: "l-jk",  child: "gp-jk",  union: "u-kh",  kind: "birth" },
  { id: "l-mm",  child: "gp-mm",  union: "u-mm",  kind: "birth" },
  { id: "l-tw",  child: "s-tw",   union: "u-wd",  kind: "birth" },
  { id: "l-mw",  child: "s-mw",   union: "u-wd",  kind: "birth" },
  { id: "l-mo",  child: "p-mo",   union: "u-wd",  kind: "birth" },
  { id: "l-pjk", child: "p-jk",   union: "u-km",  kind: "birth" },
  { id: "l-spk", child: "s-pk",   union: "u-km",  kind: "birth" },
  { id: "l-sek", child: "s-ek",   union: "u-km",  kind: "birth" },
  { id: "l-sbk", child: "s-bk",   union: "u-kj",  kind: "birth" },
  { id: "l-ck",  child: "c-ck",   union: "u-mjk", kind: "birth" },
  { id: "l-cpk", child: "c-pk",   union: "u-mjk", kind: "birth" },
  { id: "l-cek", child: "c-eik",  union: "u-mjk", kind: "birth" },
  { id: "l-nk",  child: "c-bk2",  union: "u-bku", kind: "adoptive", note: "Adopted 1933, St. Mary's register" },
];

/* ------------------------------------------------------------
   INDEX: one pass over the data
   ------------------------------------------------------------ */
const v4Year = (p) => { const m = String(p?.birth ?? "").match(/\d{4}/); return m ? +m[0] : 9999; };
const v4ByBirth = (ix) => (x, y) => v4Year(ix.byId[x]) - v4Year(ix.byId[y]);

function v4Index(people, unions, links) {
  const byId = {}, unionById = {}, partnerIn = {}, parentLinks = {}, childLinksOf = {};
  people.forEach(p => { byId[p.id] = p; partnerIn[p.id] = []; parentLinks[p.id] = []; });
  unions.forEach(u => { unionById[u.id] = u; childLinksOf[u.id] = []; [u.a, u.b].forEach(id => id && partnerIn[id] && partnerIn[id].push(u)); });
  links.forEach(l => { if (byId[l.child] && unionById[l.union]) { parentLinks[l.child].push(l); childLinksOf[l.union].push(l); } });
  const order = { birth: 0, adoptive: 1, candidate: 2 };
  Object.values(parentLinks).forEach(arr => arr.sort((x, y) => order[x.kind] - order[y.kind]));
  return { byId, unionById, partnerIn, parentLinks, childLinksOf };
}

// The parent link a view follows for a child: the view's choice, else birth, else adoptive, else the first candidate.
function v4ChosenLink(ix, view, id) {
  const ls = ix.parentLinks[id] || [];
  return ls.find(l => l.id === view.parentChoice[id]) || ls[0] || null;
}
const v4Partners = (ix, u) => [u.a, u.b].filter(id => id && ix.byId[id]);
function v4FatherFirst(ix, u) {
  const ps = v4Partners(ix, u);
  if (ps.length === 2 && (ix.byId[ps[0]].sex === "f" || ix.byId[ps[1]].sex === "m")) ps.reverse();
  return ps;
}

// All relatives by direction, following the chosen parent link.
function v4Relatives(ix, view, id) {
  const link = v4ChosenLink(ix, view, id);
  const parents = link ? v4FatherFirst(ix, ix.unionById[link.union]) : [];
  const partners = [], children = [];
  ix.partnerIn[id].forEach(u => {
    const other = u.a === id ? u.b : u.a;
    if (other && ix.byId[other]) partners.push(other);
    ix.childLinksOf[u.id].forEach(l => { if (!children.includes(l.child)) children.push(l.child); });
  });
  const siblings = link ? ix.childLinksOf[link.union].map(l => l.child).filter(c => c !== id) : [];
  return { parents, partners, children: children.sort(v4ByBirth(ix)), siblings: siblings.sort(v4ByBirth(ix)) };
}

/* ------------------------------------------------------------
   VISIBLE GRAPH: generations by breadth-first search from the center.
   Parent = one row up, child = one row down, partner and sibling = same row.
   The first path found sets a person's row; later paths become cross-links.
   ------------------------------------------------------------ */
function v4Graph(ix, view) {
  const vis = new Set(view.visible.filter(id => ix.byId[id]));
  vis.add(view.center);
  const gen = { [view.center]: 0 }, via = { [view.center]: null }, order = [view.center];
  for (let i = 0; i < order.length; i++) {
    const id = order[i], r = v4Relatives(ix, view, id);
    const visit = (q, dg, rel) => {
      if (!vis.has(q) || q in gen) return;
      gen[q] = gen[id] + dg; via[q] = { from: id, rel }; order.push(q);
    };
    r.partners.forEach(q => visit(q, 0, "partner"));
    r.parents.forEach(q => visit(q, -1, "parent"));
    r.children.forEach(q => visit(q, 1, "child"));
    r.siblings.forEach(q => visit(q, 0, "sibling"));
  }
  return { gen, via, order };
}

// After hiding, drop anyone no longer connected to the center.
function v4Prune(ix, view) {
  const g = v4Graph(ix, view);
  return { ...view, visible: view.visible.filter(id => id in g.gen) };
}

/* ------------------------------------------------------------
   LAYOUT: rows by generation, x placed next to the person a card was
   revealed from, overlaps removed with the least total movement.
   People already on screen keep their x (stability over neatness).
   ------------------------------------------------------------ */
const V4 = { W: 184, H: 78, GX: 30, FAMILY_GAP: 34, ROW: 150, PAD: 900 }; // big padding so the canvas can grow without the screen jumping
V4.S = V4.W + V4.GX;

function v4Resolve(ids, desired, orderKey = desired, tight = () => false) {
  // Order the row, then merge overlapping blocks; each block sits at the mean of its
  // members' wishes. Couples ("tight" neighbours) sit closer than unrelated cards.
  const sorted = ids.slice().sort((a, b) => orderKey[a] - orderKey[b] || desired[a] - desired[b]);
  const step = (a, b) => V4.W + (tight(a, b) ? V4.GX : V4.GX + V4.FAMILY_GAP);
  const left = (b) => b.sum / b.ids.length;
  const blocks = [];
  sorted.forEach(id => {
    blocks.push({ ids: [id], off: [0], sum: desired[id] });
    for (;;) {
      const n = blocks.length; if (n < 2) break;
      const a = blocks[n - 2], b = blocks[n - 1];
      const gap = step(a.ids[a.ids.length - 1], b.ids[0]);
      if (left(a) + a.off[a.off.length - 1] + gap <= left(b) + 0.5) break;
      const base = a.off[a.off.length - 1] + gap;
      const ids2 = a.ids.concat(b.ids), off2 = a.off.concat(b.off.map(o => o + base));
      let sum = 0; ids2.forEach((q, i) => { sum += desired[q] - off2[i]; });
      blocks.splice(n - 2, 2, { ids: ids2, off: off2, sum });
    }
  });
  const x = {};
  blocks.forEach(b => b.ids.forEach((id, i) => { x[id] = left(b) + b.off[i]; }));
  return x;
}

function v4Layout(ix, view, graph, prevX) {
  const { gen, via, order } = graph;
  const rows = {};
  order.forEach(id => { (rows[gen[id]] = rows[gen[id]] || []).push(id); });
  const gens = Object.keys(rows).map(Number).sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);

  // Two passes: rows are placed outward from the center, so in pass 1 a card can be
  // placed before the people it hangs from (a child whose parents are further from the
  // center). Pass 2 reads every anchor from pass 1.
  const pass = (prev) => {
    const x = {}, desired = {}, key = {};
    const at = (id) => (id in x ? x[id] : prev && id in prev ? prev[id] : id in desired ? desired[id] : 0);
    const anchorWish = (id) => {
      const v = via[id]; if (!v) return 0;
      const a = at(v.from), r = v4Relatives(ix, view, v.from);
      if (v.rel === "parent") {
        const shown = r.parents.filter(p => p in gen);
        key[id] = a + (shown.indexOf(id) === 0 ? -0.001 : 0.001); // order comes from the child, never from old positions
        return shown.length === 2 ? a + (shown.indexOf(id) === 0 ? -1 : 1) * V4.S / 2 : a;
      }
      if (v.rel === "partner") return a + V4.S; // the couple ordering below decides the side
      if (v.rel === "sibling") {
        // siblings go on the side away from the anchor's partner, in birth order
        const sibs = r.siblings.filter(q => q in gen);
        const i = sibs.indexOf(id), k = sibs.length;
        const partnerLeft = r.partners.some(p => p in gen && at(p) < a);
        return partnerLeft ? a + (i + 1) * V4.S : a - (k - i) * V4.S;
      }
      // child: centered under the couple that has this child
      const link = (ix.parentLinks[id] || []).find(l => v4Partners(ix, ix.unionById[l.union]).includes(v.from));
      const u = link && ix.unionById[link.union];
      const ps = u ? v4Partners(ix, u).filter(p => p in gen && gen[p] === gen[v.from]) : [v.from];
      const base = ps.reduce((t, p) => t + at(p), 0) / ps.length;
      const kids = u ? ix.childLinksOf[u.id].map(l => l.child).filter(c => c in gen && gen[c] === gen[id]).sort(v4ByBirth(ix)) : [id];
      key[id] = base + kids.indexOf(id) * 0.001; // keep each couple's children together, in birth order
      return base + (kids.indexOf(id) - (kids.length - 1) / 2) * V4.S;
    };
    gens.forEach(g => {
      rows[g].forEach(id => {
        const wish = anchorWish(id);
        desired[id] = id in view.pinned ? view.pinned[id] : prevX && id in prevX ? prevX[id] : wish;
        const structural = via[id] && (via[id].rel === "parent" || via[id].rel === "child");
        if (!(id in key) || id in view.pinned || (!structural && prevX && id in prevX)) key[id] = desired[id];
        // Anyone whose parents are on screen is ordered under those parents, however they
        // were revealed (as a child, a sibling or a partner), in birth order.
        const pl = v4ChosenLink(ix, view, id);
        const pu = pl && ix.unionById[pl.union];
        const ups = pu ? v4Partners(ix, pu).filter(p => p in gen && gen[p] === g - 1) : [];
        if (ups.length && !(id in view.pinned)) {
          const sibs = ix.childLinksOf[pu.id].map(l => l.child).filter(c => c in gen && gen[c] === g).sort(v4ByBirth(ix));
          key[id] = ups.reduce((t, p) => t + at(p), 0) / ups.length + sibs.indexOf(id) * 0.001;
        }
      });
      // Couples are a unit: partners in this row share one sort key, so nothing lands between them.
      const inRow = new Set(rows[g]), group = {};
      const find = (q) => (group[q] === q ? q : (group[q] = find(group[q])));
      rows[g].forEach(id => { group[id] = id; });
      const partnersInRow = (id) => v4Relatives(ix, view, id).partners.filter(q => inRow.has(q));
      rows[g].forEach(id => partnersInRow(id).forEach(q => { group[find(q)] = find(id); }));
      const members = {};
      rows[g].forEach(id => { (members[find(id)] = members[find(id)] || []).push(id); });
      Object.values(members).forEach(ms => {
        if (ms.length < 2) return;
        const k = ms.reduce((t, q) => t + key[q], 0) / ms.length;
        let ordered = ms.slice().sort((a, b) => desired[a] - desired[b]);
        // Someone with several partners: the partner on the path to the center stays beside
        // them, and further marriages extend outward, away from the center person.
        const hub = ms.find(q => partnersInRow(q).length > 1);
        if (hub) {
          const ps = partnersInRow(hub), v = via[hub];
          let main = null;
          if (v && v.rel === "partner" && ps.includes(v.from)) main = v.from;
          if (!main && v && v.rel === "parent") {
            const l = v4ChosenLink(ix, view, v.from);
            main = l ? v4Partners(ix, ix.unionById[l.union]).find(q => q !== hub && ps.includes(q)) : null;
          }
          main = main || ps[0];
          const others = ps.filter(q => q !== main);
          const outward = (at(hub) - at(view.center)) >= 0;
          const core = outward ? [main, hub, ...others] : [...others.reverse(), hub, main];
          ordered = [...core, ...ordered.filter(q => !core.includes(q))];
        }
        ordered.forEach((q, i) => { key[q] = k + i * 0.001; });
      });
      const tight = (a, b) => find(a) === find(b);
      Object.assign(x, v4Resolve(rows[g], desired, key, tight));
    });
    return x;
  };
  const x = pass(pass(null));
  const pos = {};
  order.forEach(id => { pos[id] = { x: x[id], y: gen[id] * V4.ROW }; });
  return pos;
}

/* ------------------------------------------------------------
   EDGES, from laid-out positions (center of card = x, top = y)
   ------------------------------------------------------------ */
function v4Edges(ix, view, graph, pos) {
  const { gen, via } = graph, out = [], buses = [];
  const seenUnion = new Set();
  Object.keys(pos).forEach(pid => ix.partnerIn[pid].forEach(u => {
    if (seenUnion.has(u.id)) return; seenUnion.add(u.id);
    const ps = v4Partners(ix, u).filter(p => pos[p]);
    if (!ps.length) return;
    let ux, uy;
    if (ps.length === 2 && gen[ps[0]] === gen[ps[1]]) {
      const [l, r] = ps.slice().sort((a, b) => pos[a].x - pos[b].x);
      const y = pos[l].y + V4.H / 2;
      const x1 = pos[l].x + V4.W / 2, x2 = pos[r].x - V4.W / 2;
      out.push({ key: "p" + u.id, kind: "partner", d: `M${x1} ${y - 3} H${x2} M${x1} ${y + 3} H${x2}` }); // "=" marks a marriage
      ux = (pos[l].x + pos[r].x) / 2; uy = y;
      out.push({ key: "m" + u.id, kind: "dot", cx: ux, cy: uy });
    } else { const p = ps[0]; ux = pos[p].x; uy = pos[p].y + V4.H; }
    const kids = ix.childLinksOf[u.id].filter(l => pos[l.child] && gen[l.child] === gen[ps[0]] + 1);
    if (kids.length) {
      const xs = [ux, ...kids.map(l => pos[l.child].x)];
      buses.push({ ux, uy, kids, y: pos[kids[0].child].y, lo: Math.min(...xs), hi: Math.max(...xs) });
    }
  }));
  // Each family's horizontal gets its own lane when it would overlap another family's in
  // the same gap, so lines may cross but never merge into one rail.
  const lanesByRow = {};
  buses.sort((a, b) => a.lo - b.lo).forEach(bus => {
    const lanes = (lanesByRow[bus.y] = lanesByRow[bus.y] || []);
    let lane = lanes.findIndex(end => end < bus.lo - 12);
    if (lane < 0) { lane = lanes.length; lanes.push(bus.hi); } else lanes[lane] = bus.hi;
    const busY = bus.y - 22 - lane * 10;
    bus.kids.forEach(l => {
      const c = pos[l.child];
      const chosen = v4ChosenLink(ix, view, l.child)?.id === l.id;
      out.push({ key: "c" + l.id, kind: l.kind + (chosen ? "" : " is-alt"), d: `M${bus.ux} ${bus.uy} V${busY} H${c.x} V${c.y}` });
    });
  });
  // siblings shown without their parents: a light bracket over their tops
  Object.keys(pos).forEach(id => {
    const v = via[id];
    if (!v || v.rel !== "sibling") return;
    const link = v4ChosenLink(ix, view, id);
    const ps = link ? v4Partners(ix, ix.unionById[link.union]).filter(p => pos[p]) : [];
    if (ps.length) return;
    const a = pos[v.from], b = pos[id], y = a.y - 16;
    out.push({ key: "s" + id, kind: "sib", d: `M${a.x} ${a.y} V${y} H${b.x} V${b.y}` });
  });
  return out;
}

/* ------------------------------------------------------------
   VIEW STATE and SAVED VIEWS
   A view records what you chose to show, not where things were drawn.
   ------------------------------------------------------------ */
function v4Neighborhood(ix, view, id) {
  const r = v4Relatives(ix, view, id);
  return [...r.parents, ...r.partners, ...r.children, ...r.siblings];
}
function v4StartView(ix, center) {
  const base = { center, visible: [center], parentChoice: {}, pinned: {}, zoom: 0.9, notes: "" };
  return { ...base, visible: [center, ...v4Neighborhood(ix, base, center)] };
}
// Relatives one step from anything on screen that were added to the tree after the view was saved.
// A real backend answers this from record creation dates; here people carry an optional "added" date.
const V4_EPOCH = "2026-01-01T00:00:00Z";
function v4NewSince(ix, view, savedAt) {
  const s = new Set();
  view.visible.forEach(id => ix.byId[id] && v4Neighborhood(ix, view, id).forEach(q => {
    if (!view.visible.includes(q) && (ix.byId[q].added || V4_EPOCH) > savedAt) s.add(q);
  }));
  return s;
}
const V4_STORE = "rootline.tree.views.v1";
function v4LoadStored() { try { return JSON.parse(localStorage.getItem(V4_STORE) || "[]"); } catch (e) { return []; } }
function v4Store(list) { try { localStorage.setItem(V4_STORE, JSON.stringify(list)); return true; } catch (e) { return false; } }

function v4SampleViews(ix) {
  const mk = (id, name, center, visible, extra, notes, savedAt) =>
    ({ id, name, savedAt, view: { center, visible, parentChoice: {}, pinned: {}, zoom: 0.9, notes, ...extra } });
  return [
    mk("sv-margaret", "Margaret's family", "p-mo", v4StartView(ix, "p-mo").visible, {},
      "Start here. Margaret is the best-sourced person in the tree.", "2026-12-02T15:10:00Z"),
    mk("sv-patrick", "Who were Patrick Walsh's parents?", "ggm-pw",
      ["ggm-pw", "ggf-mq", "gp-dw", "cw-dw", "cw-hl"], { parentChoice: { "ggm-pw": "l-pw-c1" } },
      "Two candidate couples. Kilmurry baptism fits the date; Griffith's fits the place. Next: 1841 census fragments for Kilmurry.", "2026-12-10T20:42:00Z"),
    mk("sv-kelleher", "Kelleher of Cork and Boston", "gp-jk",
      ["gp-jk", "gp-mm", "gp-sw", "p-jk", "s-pk", "s-ek", "s-bk", "x-bkw", "ggm-mk", "ggm-ah"], {},
      "John's two marriages. Bartholomew's mother is still unknown.", "2026-11-28T18:05:00Z"),
  ];
}

/* ------------------------------------------------------------
   ANIMATED POSITIONS: cards and lines move together; new cards grow
   out of the card they came from. Snaps when reduced motion is on.
   ------------------------------------------------------------ */
function useV4Animated(target, origins) {
  const [shown, setShown] = useS4(target);
  const fromRef = useR4(target), rafRef = useR4(0), shownRef = useR4(target);
  useLE4(() => {
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    cancelAnimationFrame(rafRef.current);
    if (reduce) { shownRef.current = target; setShown(target); return; }
    const from = {};
    Object.keys(target).forEach(id => { from[id] = shownRef.current[id] || origins[id] || target[id]; });
    fromRef.current = from;
    const t0 = performance.now(), dur = 260;
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const step = (now) => {
      const k = ease(Math.min(1, (now - t0) / dur)), cur = {};
      Object.keys(target).forEach(id => { const a = from[id], b = target[id]; cur[id] = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }; });
      shownRef.current = cur; setShown(cur);
      if (k < 1) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [target]);
  return shown;
}

/* ------------------------------------------------------------
   PRESENTATION HELPERS
   ------------------------------------------------------------ */
const v4Name = (p) => !p ? "" : p.unknown ? "Unknown partner" : `${p.given} ${p.surname}`.trim();
const v4Years = (p) => p.unknown ? "" : `${p.birth ?? "?"} – ${p.death || "living"}`;
const v4Initials = (p) => p.unknown ? "?" : ((p.given || "?")[0] + ((p.surname || "")[0] || "")).toUpperCase();
const V4_SURETY = { certain: "Certain", high: "High", medium: "Medium", low: "Low", negligible: "Negligible" };
const V4_KIND = { birth: "Birth parents", adoptive: "Adoptive parents", candidate: "Candidate parents" };
const v4Ago = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }); } catch (e) { return ""; } };

// A reveal handle. `side` is where on the card it sits, which is also where those
// relatives appear. The arrow says what a click does: outward = show them there,
// back toward the card = fold them away.
const V4_ARROW = {
  up:    { show: "expand_less",   hide: "expand_more" },
  down:  { show: "expand_more",   hide: "expand_less" },
  left:  { show: "chevron_left",  hide: "chevron_right" },
  right: { show: "chevron_right", hide: "chevron_left" },
};
const V4_TYPE_ICON = { partners: "favorite", siblings: "group" };
function Handle4({ side, type, total, hidden, isNew, sets, stacked, linkKind, onClick, label }) {
  if (!total) return null;
  const allShown = hidden === 0;
  const arrow = <span className="material-symbols-rounded x4-h-arrow" aria-hidden="true">{V4_ARROW[side][allShown ? "hide" : "show"]}</span>;
  const kind = V4_TYPE_ICON[type] && <span className="material-symbols-rounded x4-h-type" aria-hidden="true">{V4_TYPE_ICON[type]}</span>;
  const count = <span className="x4-h-n">{allShown ? total : hidden}</span>;
  return (
    <button type="button" className={`x4-h x4-h-${side}` + (stacked ? " is-stacked" : "") + (linkKind && linkKind !== "birth" ? " is-" + linkKind : "") + (allShown ? " is-shown" : " is-hidden") + (isNew ? " is-new" : "")}
      onClick={(e) => { e.stopPropagation(); onClick(); }} onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      title={label} aria-label={label}>
      {side === "left" ? <>{arrow}{kind}{count}</> : <>{kind}{count}{arrow}</>}
      {sets > 1 && <span className="x4-h-sets">{sets} sets</span>}
    </button>
  );
}

// Which side of a card partners and siblings are on (or would go): read from the layout.
function v4Sides(r, me, target) {
  const firstShown = (ids) => ids.find(q => target[q]);
  const p = firstShown(r.partners), sb = firstShown(r.siblings);
  const partners = p ? (target[p].x < me ? "left" : "right") : "right";
  const siblings = sb ? (target[sb].x < me ? "left" : "right") : (partners === "left" ? "right" : "left");
  return { partners, siblings };
}

/* ------------------------------------------------------------
   MAIN COMPONENT
   ------------------------------------------------------------ */
function TreeExplorerV4({ embedded = false, jumpRequest = null } = {}) {
  const ix = useM4(() => v4Index(V4_PEOPLE, V4_UNIONS, V4_LINKS), []);
  const samples = useM4(() => v4SampleViews(ix), [ix]);
  const [saved, setSaved] = useS4(() => {
    const stored = v4LoadStored(); const ids = new Set(stored.map(s => s.id));
    return [...stored, ...samples.filter(s => !ids.has(s.id))];
  });
  const [persisted, setPersisted] = useS4(true);
  const [activeId, setActiveId] = useS4("sv-margaret");
  const active = saved.find(s => s.id === activeId) || null;
  const [view, setView] = useS4(() => samples[0].view);
  const [selected, setSelected] = useS4(samples[0].view.center);
  const [quick, setQuick] = useS4(null);          // { id, x, y }
  const [naming, setNaming] = useS4(null);        // string while naming a new view
  const [toast, setToast] = useS4(null);
  const [drag, setDrag] = useS4(null);            // { id, startX, dx }
  const prevX = useR4(null);
  const suppressClick = useR4(false);
  const scrollRef = useR4(null), shellRef = useR4(null), offsetRef = useR4(null);

  const graph = useM4(() => v4Graph(ix, view), [ix, view]);
  const target = useM4(() => {
    const pos = v4Layout(ix, view, graph, prevX.current);
    prevX.current = Object.fromEntries(Object.entries(pos).map(([id, p]) => [id, p.x]));
    return pos;
  }, [ix, view, graph]);
  const origins = useM4(() => {
    const o = {};
    Object.keys(target).forEach(id => { const v = graph.via[id]; if (v && target[v.from]) o[id] = target[v.from]; });
    return o;
  }, [target]);
  const shown = useV4Animated(target, origins);
  const pos = useM4(() => {
    if (!drag) return shown;
    return { ...shown, [drag.id]: { ...shown[drag.id], x: shown[drag.id].x + drag.dx } };
  }, [shown, drag]);
  const edges = useM4(() => v4Edges(ix, view, graph, pos), [ix, view, graph, pos]);

  // canvas bounds (from the target layout so the canvas doesn't flicker while animating)
  const bounds = useM4(() => {
    const xs = Object.values(target).map(p => p.x), ys = Object.values(target).map(p => p.y);
    const minX = Math.min(...xs) - V4.W / 2 - V4.PAD, maxX = Math.max(...xs) + V4.W / 2 + V4.PAD;
    const minY = Math.min(...ys) - V4.PAD, maxY = Math.max(...ys) + V4.H + V4.PAD;
    return { minX, minY, w: maxX - minX, h: maxY - minY };
  }, [target]);

  // keep what you were looking at still when the canvas grows to the left or top
  useLE4(() => {
    const el = scrollRef.current, prev = offsetRef.current;
    if (el && prev) {
      el.scrollLeft += (prev.minX - bounds.minX) * view.zoom;
      el.scrollTop += (prev.minY - bounds.minY) * view.zoom;
    }
    offsetRef.current = bounds;
  }, [bounds]);

  const scrollToPerson = useC4((id, smooth = true) => {
    const el = scrollRef.current, p = target[id]; if (!el || !p) return;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({
      left: (p.x - bounds.minX) * view.zoom - el.clientWidth / 2,
      top: (p.y + V4.H / 2 - bounds.minY) * view.zoom - el.clientHeight / 2,
      behavior: smooth && !reduce ? "smooth" : "auto",
    });
  }, [target, bounds, view.zoom]);

  useE4(() => { scrollToPerson(view.center, false); }, [activeId]);
  useE4(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t); }, [toast]);

  /* ---------- view changes ---------- */
  const newNow = useM4(() => active ? v4NewSince(ix, view, active.savedAt) : new Set(), [ix, view, active]);
  const isNew = (q) => newNow.has(q);
  const dirty = !active || JSON.stringify(active.view) !== JSON.stringify(view);

  const reveal = (id, dir) => {
    const r = v4Relatives(ix, view, id), ids = { up: r.parents, down: r.children, right: r.partners, left: r.siblings }[dir];
    const hidden = ids.filter(q => !view.visible.includes(q));
    if (hidden.length) { setView(v => ({ ...v, visible: [...v.visible, ...hidden] })); return; }
    // hide: never remove the path back to the center
    const path = new Set(); let cur = id;
    while (cur && graph.via[cur]) { path.add(graph.via[cur].from); cur = graph.via[cur].from; }
    const drop = new Set(ids.filter(q => !path.has(q) && q !== view.center));
    if (!drop.size) { setToast("These relatives connect this person to the center, so they stay"); return; }
    setView(v => v4Prune(ix, { ...v, visible: v.visible.filter(q => !drop.has(q)), pinned: Object.fromEntries(Object.entries(v.pinned).filter(([k]) => !drop.has(k))) }));
  };
  const chooseParents = (childId, linkId) => {
    setView(v => {
      const before = v4ChosenLink(ix, v, childId);
      const old = before ? v4Partners(ix, ix.unionById[before.union]) : [];
      const next = { ...v, parentChoice: { ...v.parentChoice, [childId]: linkId } };
      const now = v4Relatives(ix, next, childId).parents;
      const showing = old.some(p => v.visible.includes(p));
      const visible = v.visible.filter(q => !old.includes(q) || q === v.center);
      return v4Prune(ix, { ...next, visible: showing ? [...visible, ...now] : visible });
    });
  };
  const center = (id) => {
    setQuick(null); setSelected(id);
    setView(v => ({ ...v, center: id, visible: v.visible.includes(id) ? v.visible : [...v.visible, id] }));
    setTimeout(() => scrollToPerson(id), 30);
  };
  const jumpTo = (id) => { // from search: start from this person if they aren't on screen
    if (view.visible.includes(id)) { center(id); return; }
    const start = v4StartView(ix, id);
    setView(v => ({ ...start, zoom: v.zoom, notes: v.notes }));
    prevX.current = null; setSelected(id); setQuick(null);
    setToast(`Started from ${v4Name(ix.byId[id])}`);
    setTimeout(() => scrollToPerson(id, false), 30);
  };
  // the app shell's global search asks for a person
  useE4(() => { if (jumpRequest && ix.byId[jumpRequest.id]) jumpTo(jumpRequest.id); }, [jumpRequest]);
  const resetLayout = () => { prevX.current = null; setView(v => ({ ...v, pinned: {} })); };
  const setZoom = (z) => setView(v => ({ ...v, zoom: Math.round(Math.min(1.4, Math.max(0.4, z)) * 100) / 100 }));

  /* ---------- saved views ---------- */
  const persist = (list) => { setSaved(list); setPersisted(v4Store(list)); };
  const openView = (s) => { prevX.current = null; setActiveId(s.id); setView(s.view); setSelected(s.view.center); setQuick(null); };
  const updateActive = () => {
    if (!active) return;
    const list = saved.map(s => s.id === active.id ? { ...s, view, savedAt: new Date().toISOString(), edited: true } : s);
    persist(list); setToast(`Saved "${active.name}"`);
  };
  const saveAs = (name) => {
    const s = { id: "sv-" + Date.now().toString(36), name: name.trim() || "Untitled view", savedAt: new Date().toISOString(), view, edited: true };
    persist([s, ...saved]); setActiveId(s.id); setNaming(null); setToast(`Saved "${s.name}"`);
  };
  const removeView = (id) => { persist(saved.filter(s => s.id !== id)); if (id === activeId) setActiveId(null); };
  const newCount = (s) => v4NewSince(ix, s.view, s.savedAt).size;

  /* ---------- keyboard: the compass ---------- */
  const onCardKey = (e, id) => {
    const dirs = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
    if (e.key === "Enter") { e.preventDefault(); center(id); return; }
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10") || e.key === " ") {
      e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(), s = shellRef.current.getBoundingClientRect();
      setQuick({ id, x: r.right - s.left + 8, y: r.top - s.top }); return;
    }
    const dir = dirs[e.key]; if (!dir) return;
    e.preventDefault();
    const r = v4Relatives(ix, view, id), me = target[id];
    let candidates;
    if (dir === "up") candidates = r.parents; else if (dir === "down") candidates = r.children;
    else candidates = Object.keys(target).filter(q => target[q].y === me.y && (dir === "left" ? target[q].x < me.x : target[q].x > me.x))
      .sort((a, b) => Math.abs(target[a].x - me.x) - Math.abs(target[b].x - me.x));
    const onScreen = candidates.filter(q => target[q]);
    if (onScreen.length) { focusCard(onScreen[0]); return; }
    if ((dir === "up" || dir === "down") && candidates.length) { reveal(id, dir); setTimeout(() => focusCard(candidates[0]), 320); }
  };
  const focusCard = (id) => { setSelected(id); const el = scrollRef.current?.querySelector(`[data-id="${id}"]`); el && el.focus({ preventScroll: false }); };

  /* ---------- pointer: pan the canvas, drag a card sideways ---------- */
  const panRef = useR4(null);
  const onCanvasDown = (e) => {
    if (e.button !== 0 || e.target.closest(".x4-card, .x4-quick")) return;
    setQuick(null);
    panRef.current = { x: e.clientX, y: e.clientY, l: scrollRef.current.scrollLeft, t: scrollRef.current.scrollTop };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onCanvasMove = (e) => {
    const p = panRef.current; if (!p) return;
    scrollRef.current.scrollLeft = p.l - (e.clientX - p.x); scrollRef.current.scrollTop = p.t - (e.clientY - p.y);
  };
  const onCanvasUp = () => { panRef.current = null; };
  const onWheel = (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(view.zoom - Math.sign(e.deltaY) * 0.05); } };
  useE4(() => {
    const el = scrollRef.current; if (!el) return;
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  const cardDown = (e, id) => {
    if (e.button !== 0) return;
    const start = { id, sx: e.clientX, moved: false };
    const move = (ev) => {
      const dx = (ev.clientX - start.sx) / view.zoom;
      if (!start.moved && Math.abs(dx) < 6) return;
      start.moved = true; setDrag({ id, dx });
    };
    const up = (ev) => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      if (start.moved) {
        const dx = (ev.clientX - start.sx) / view.zoom;
        setDrag(null);
        setView(v => ({ ...v, pinned: { ...v.pinned, [id]: Math.round(target[id].x + dx) } }));
        suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 0);
      }
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };

  const openQuick = (e, id) => {
    e.preventDefault();
    const s = shellRef.current.getBoundingClientRect();
    setSelected(id); setQuick({ id, x: e.clientX - s.left + 6, y: e.clientY - s.top + 6 });
  };

  /* ---------- render ---------- */
  const people = Object.keys(pos);
  const centerP = ix.byId[view.center];
  const z = view.zoom;

  return (
    <div className={"x4-shell" + (embedded ? " is-embedded" : "")} ref={shellRef} onKeyDown={(e) => { if (e.key === "Escape") { setQuick(null); setNaming(null); } }}>
      <header className="x4-top">
        {!embedded && <a className="x4-brand" href="index.html"><img src="../../assets/logo-mark.svg" alt="" width="26" height="26"/><span>Rootline</span></a>}
        {!embedded && <span className="x4-divider"/>}
        <div className="x4-title">
          <span className="x4-title-l">{active ? "Saved view" : "Unsaved view"}</span>
          <span className="x4-title-n">{active ? active.name : `Around ${v4Name(centerP)}`}{dirty && active && <span className="x4-dirty" title="Changed since saved">Edited</span>}</span>
        </div>
        {!embedded && <Search4 people={V4_PEOPLE} onPick={jumpTo}/>}
        <div className="x4-top-r">
          {active && dirty && <Button variant="tonal" size="sm" icon="save" onClick={updateActive}>Update view</Button>}
          <Button variant="filled" size="sm" icon="bookmark_add" onClick={() => setNaming("")}>Save as new</Button>
        </div>
      </header>

      <div className="x4-body">
        <aside className="x4-side" aria-label="Saved views">
          <div className="overline x4-side-h">Saved views</div>
          {naming !== null && (
            <form className="x4-name" onSubmit={(e) => { e.preventDefault(); saveAs(naming); }}>
              <input autoFocus value={naming} placeholder="Name this view" aria-label="Name this view" onChange={(e) => setNaming(e.target.value)}/>
              <div className="x4-name-a">
                <Button variant="text" size="sm" onClick={() => setNaming(null)}>Cancel</Button>
                <Button variant="filled" size="sm" type="submit">Save</Button>
              </div>
            </form>
          )}
          <ul className="x4-views">
            {saved.map(s => {
              const n = newCount(s);
              return (
                <li key={s.id} className={"x4-view" + (s.id === activeId ? " is-active" : "")}>
                  <button type="button" className="x4-view-b" onClick={() => openView(s)}>
                    <span className="x4-view-n">{s.name}</span>
                    <span className="x4-view-m">{v4Name(ix.byId[s.view.center])} · {s.view.visible.length} people · {v4Ago(s.savedAt)}</span>
                    {n > 0 && <span className="x4-view-new"><span className="material-symbols-rounded">fiber_new</span>{n} new {n === 1 ? "relative" : "relatives"} since saved</span>}
                  </button>
                  <button type="button" className="x4-view-x" title={`Remove "${s.name}"`} aria-label={`Remove "${s.name}"`} onClick={() => removeView(s.id)}><span className="material-symbols-rounded">close</span></button>
                </li>
              );
            })}
          </ul>
          {!persisted && <p className="x4-side-note">Views can't be stored in this browser, so they last until you close the page.</p>}
          <div className="x4-notes">
            <label className="overline" htmlFor="x4-notes">Research notes</label>
            <textarea id="x4-notes" value={view.notes} placeholder="What are you trying to find out?"
              onChange={(e) => { const t = e.target.value; setView(v => ({ ...v, notes: t })); }}/>
          </div>
          <div className="x4-legend" aria-label="Line styles">
            <span><i className="x4-lg x4-lg-birth"/>Birth</span>
            <span><i className="x4-lg x4-lg-adoptive"/>Adoptive</span>
            <span><i className="x4-lg x4-lg-candidate"/>Candidate</span>
          </div>
        </aside>

        <main className="x4-main" ref={scrollRef} onPointerDown={onCanvasDown} onPointerMove={onCanvasMove} onPointerUp={onCanvasUp}>
          <div className="x4-sizer" style={{ width: bounds.w * z, height: bounds.h * z }}>
            <div className="x4-canvas" style={{ width: bounds.w, height: bounds.h, transform: `scale(${z})` }}>
              <svg className="x4-svg" width={bounds.w} height={bounds.h} aria-hidden="true">
                <g transform={`translate(${-bounds.minX} ${-bounds.minY})`}>
                  {edges.map(e => e.kind === "dot"
                    ? <circle key={e.key} className="x4-dot" cx={e.cx} cy={e.cy} r="4"/>
                    : <path key={e.key} className={"x4-e x4-e-" + e.kind.split(" ").join(" x4-e-")} d={e.d}/>)}
                </g>
              </svg>
              {people.map(id => {
                const p = ix.byId[id], at = pos[id], r = v4Relatives(ix, view, id);
                const hid = (ids) => ids.filter(q => !view.visible.includes(q) && q !== view.center).length;
                const anyNew = (ids) => ids.some(isNew);
                const sets = (ix.parentLinks[id] || []).length;
                const link = v4ChosenLink(ix, view, id);
                const sides = v4Sides(r, at.x, pos);
                const sameSide = sides.partners === sides.siblings && r.partners.length > 0 && r.siblings.length > 0;
                return (
                  <div key={id} className="x4-slot" style={{ left: at.x - V4.W / 2 - bounds.minX, top: at.y - bounds.minY, width: V4.W, height: V4.H }}>
                    <button type="button" data-id={id}
                      className={`x4-card x4-surety-${p.surety || "medium"}` + (id === view.center ? " is-center" : "") + (id === selected ? " is-selected" : "") + (p.unknown ? " is-unknown" : "") + (drag?.id === id ? " is-drag" : "") + (id in view.pinned ? " is-pinned" : "")}
                      onClick={() => { if (!suppressClick.current) { setSelected(id); setQuick(null); } }}
                      onDoubleClick={() => center(id)}
                      onContextMenu={(e) => openQuick(e, id)}
                      onPointerDown={(e) => cardDown(e, id)}
                      onKeyDown={(e) => onCardKey(e, id)}
                      aria-label={`${v4Name(p)}, ${v4Years(p)}${id === view.center ? ", center" : ""}`}>
                      <span className={`x4-av x4-av-${id === view.center ? "center" : p.sex === "f" ? "f" : p.sex === "m" ? "m" : "u"}`}>{v4Initials(p)}</span>
                      <span className="x4-card-t">
                        <span className="x4-card-g">{p.unknown ? "Unknown" : p.given}</span>
                        <span className="x4-card-s">{p.unknown ? "partner" : p.surname}</span>
                        <span className="x4-card-y">{v4Years(p)}</span>
                      </span>
                      {p.hints > 0 && <span className="x4-hint" title={`${p.hints} record hints`}><span className="material-symbols-rounded">eco</span>{p.hints}</span>}
                    </button>
                    <Handle4 side="up" type="parents" total={r.parents.length} hidden={hid(r.parents)} isNew={anyNew(r.parents)} sets={sets} linkKind={link?.kind} onClick={() => reveal(id, "up")}
                      label={`${hid(r.parents) ? "Show" : "Hide"} ${link && link.kind !== "birth" ? link.kind + " " : ""}parents of ${v4Name(p)}${sets > 1 ? ` (${sets} parent sets; right-click to choose)` : ""}`}/>
                    <Handle4 side="down" type="children" total={r.children.length} hidden={hid(r.children)} isNew={anyNew(r.children)} onClick={() => reveal(id, "down")}
                      label={`${hid(r.children) ? "Show" : "Hide"} children of ${v4Name(p)}`}/>
                    <Handle4 side={sides.siblings} type="siblings" stacked={sameSide} total={r.siblings.length} hidden={hid(r.siblings)} isNew={anyNew(r.siblings)} onClick={() => reveal(id, "left")}
                      label={`${hid(r.siblings) ? "Show" : "Hide"} siblings of ${v4Name(p)}`}/>
                    <Handle4 side={sides.partners} type="partners" total={r.partners.length} hidden={hid(r.partners)} isNew={anyNew(r.partners)} onClick={() => reveal(id, "right")}
                      label={`${hid(r.partners) ? "Show" : "Hide"} partners of ${v4Name(p)}`}/>
                  </div>
                );
              })}
            </div>
          </div>
        </main>
      </div>

      <div className="x4-tools">
        <button type="button" onClick={() => setZoom(z + 0.1)} title="Zoom in" aria-label="Zoom in"><span className="material-symbols-rounded">add</span></button>
        <span className="x4-zoom">{Math.round(z * 100)}%</span>
        <button type="button" onClick={() => setZoom(z - 0.1)} title="Zoom out" aria-label="Zoom out"><span className="material-symbols-rounded">remove</span></button>
        <span className="x4-tools-sep"/>
        <button type="button" onClick={() => scrollToPerson(view.center)} title="Go to center person" aria-label="Go to center person"><span className="material-symbols-rounded">my_location</span></button>
        <button type="button" onClick={resetLayout} title="Tidy layout (clears moved cards)" aria-label="Tidy layout"><span className="material-symbols-rounded">auto_fix</span></button>
      </div>
      <div className="x4-help">
        <span><kbd>Right-click</kbd>Quick view</span>
        <span><kbd>Double-click</kbd>Center</span>
        <span><kbd>Arrows</kbd>Move up, down, left, right</span>
        <span><kbd>Drag</kbd>Pan or nudge a card</span>
      </div>

      {quick && ix.byId[quick.id] && (
        <QuickView4 ix={ix} view={view} id={quick.id} at={quick} shellRef={shellRef} isCenter={quick.id === view.center}
          onClose={() => setQuick(null)} onCenter={() => center(quick.id)} onChoose={(linkId) => chooseParents(quick.id, linkId)}
          onReveal={(dir) => reveal(quick.id, dir)}/>
      )}
      {toast && <div className="toast x4-toast" role="status"><span className="material-symbols-rounded toast-icon">check</span><span>{toast}</span></div>}
    </div>
  );
}

function QuickView4({ ix, view, id, at, shellRef, isCenter, onClose, onCenter, onChoose, onReveal }) {
  const p = ix.byId[id];
  const ref = useR4(null);
  const [xy, setXY] = useS4({ x: at.x, y: at.y });
  useLE4(() => { // keep the card inside the window: flip left or up when needed
    const s = shellRef.current.getBoundingClientRect(), r = ref.current.getBoundingClientRect();
    let x = at.x, y = at.y;
    if (x + r.width > s.width - 12) x = Math.max(12, at.x - r.width - 12);
    if (y + r.height > s.height - 12) y = Math.max(12, s.height - r.height - 12);
    setXY({ x, y });
    ref.current.focus();
  }, [at.x, at.y, id]);
  useE4(() => {
    const off = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    window.addEventListener("pointerdown", off);
    return () => window.removeEventListener("pointerdown", off);
  });
  const sets = ix.parentLinks[id] || [];
  const chosen = v4ChosenLink(ix, view, id);
  const r = v4Relatives(ix, view, id);
  const fam = [["Parents", r.parents.length], ["Partners", r.partners.length], ["Children", r.children.length], ["Siblings", r.siblings.length]];
  return (
    <div className="x4-quick" ref={ref} role="dialog" aria-label={`Quick view: ${v4Name(p)}`} tabIndex={-1} style={{ left: xy.x, top: xy.y }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="x4-q-head">
        <span className={`x4-av x4-av-lg x4-av-${isCenter ? "center" : p.sex === "f" ? "f" : p.sex === "m" ? "m" : "u"}`}>{v4Initials(p)}</span>
        <div className="x4-q-name">
          <div className="x4-q-g">{p.unknown ? "Unknown" : p.given}</div>
          <div className="x4-q-s">{p.unknown ? "partner" : p.surname}</div>
          {p.maiden && <div className="x4-q-m">née {p.maiden}</div>}
        </div>
        <IconButton icon="close" title="Close" onClick={onClose}/>
      </div>
      <dl className="x4-q-facts">
        <dt>Born</dt><dd><span className="mono">{p.unknown ? "–" : (p.birth ?? "?")}</span>{p.birthPlace && <span className="x4-q-place">{p.birthPlace}</span>}</dd>
        <dt>Died</dt><dd><span className="mono">{p.unknown ? "–" : (p.death || "Living")}</span>{p.deathPlace && <span className="x4-q-place">{p.deathPlace}</span>}</dd>
        <dt>Surety</dt><dd><span className={`x4-dot-s x4-surety-${p.surety || "medium"}`}/>{V4_SURETY[p.surety] || "Unknown"} · {p.sources || 0} {p.sources === 1 ? "source" : "sources"}{p.hints ? ` · ${p.hints} ${p.hints === 1 ? "hint" : "hints"}` : ""}</dd>
      </dl>
      {sets.length > 0 && (
        <fieldset className="x4-q-sets">
          <legend className="overline">{sets.length > 1 ? "Parent sets: choose which to follow" : "Parents"}</legend>
          {sets.map(l => {
            const names = v4FatherFirst(ix, ix.unionById[l.union]).map(q => v4Name(ix.byId[q])).join(" and ") || "Unknown";
            return (
              <label key={l.id} className={"x4-q-set" + (chosen?.id === l.id ? " is-on" : "")}>
                <input type="radio" name={"ps-" + id} checked={chosen?.id === l.id} onChange={() => onChoose(l.id)} disabled={sets.length === 1}/>
                <span className="x4-q-set-t">
                  <span className={"x4-q-kind x4-q-kind-" + l.kind}>{V4_KIND[l.kind]}</span>
                  <span className="x4-q-set-n">{names}</span>
                  {l.note && <span className="x4-q-set-note">{l.note}</span>}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      <div className="x4-q-fam">
        {fam.map(([k, n], i) => (
          <button key={k} type="button" disabled={!n} onClick={() => onReveal(["up", "right", "down", "left"][i])}>
            <b>{n}</b><span>{k}</span>
          </button>
        ))}
      </div>
      <div className="x4-q-actions">
        {isCenter
          ? <span className="x4-q-centered"><span className="material-symbols-rounded">my_location</span>Center of this view</span>
          : <Button variant="filled" size="sm" icon="my_location" onClick={onCenter}>Make center</Button>}
        <a className="btn btn-text btn-sm" href="profile-v2.html">Open profile</a>
      </div>
    </div>
  );
}

function Search4({ people, onPick }) {
  const [q, setQ] = useS4(""); const [open, setOpen] = useS4(false);
  const hits = q.trim().length < 2 ? [] : people.filter(p => !p.unknown &&
    `${p.given} ${p.surname} ${p.maiden || ""} ${p.birth || ""} ${p.birthPlace || ""}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6);
  const pick = (id) => { onPick(id); setQ(""); setOpen(false); };
  return (
    <div className="x4-search" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <span className="material-symbols-rounded">search</span>
      <input value={q} placeholder="Find a person, place or year" aria-label="Find a person, place or year"
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) pick(hits[0].id); if (e.key === "Escape") setOpen(false); }}/>
      {open && hits.length > 0 && (
        <div className="x4-search-list" role="listbox">
          {hits.map(p => (
            <button key={p.id} type="button" role="option" className="x4-search-i" onClick={() => pick(p.id)}>
              <span>{v4Name(p)}</span><span className="x4-search-y mono">{v4Years(p)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

Object.assign(window, { TreeExplorerV4, V4_PEOPLE, v4Index, v4Relatives, v4Graph, v4Layout, v4Resolve, v4Edges, v4Prune });
