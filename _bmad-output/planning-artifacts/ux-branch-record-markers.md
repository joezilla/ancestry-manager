# Branch change markers: what a branch added, changed and deleted

*Sally (UX), 2027-01-01. Proposal for the owner, from a review of Epic 29. Nothing is built yet. Mockups: the "Branch change markers" canvas (link in the hand-over).*

## The question

> "When on a branch, I think it would be helpful to see visually which records only exist on that branch, for example in the tree or sources pages, albums."

Picture it: you open Claude's branch "Bremen emigrants" and the tree looks just like main. Three new people sit among forty old ones. A date was corrected on two people. One duplicate was deleted, so it is simply gone. Today the only ways to find any of this are the banner's *Compare with main* (one record at a time, once you know which record) and History's *What this branch changed* list (a separate screen). The branch doesn't show its own work where you're actually looking.

## Recommendation

**Use quiet markers in place and one "Changed on this branch" view per library, both driven by one status map per branch.**

1. **Mark all three kinds, not only "new".** *New* answers the owner's question. *Changed* matters as much, because a corrected date is what you want to check before merging. *Deleted* matters most, and a marker alone can't show it, because the record isn't on the branch to carry one. Deleted records therefore get their own places: a group at the end of the library view, a banner count, and a page of their own.
2. **A marker is a small chip: icon plus word.** It goes where the record already has status: the tree card's corner tag, a list row's status area, a photo tile's badge row, the record title, a search result. It shows only while a branch is viewed. On main nothing changes.
3. **The banner counts the changes and links to them.** It adds one line: "12 records changed here: 3 new, 8 changed, 1 deleted." Each count is a link.
4. **Sources and Albums get a Library row, "Changed on this branch".** It sits with *Needs a transcript* and *Needs a date*, is shown only off main, and filters the list or wall to the branch's records, with a "Deleted on this branch" group last. This is the answer to noise: with 300 changes you switch to the view instead of scanning 300 chips.
5. **No markers on snapshots in v1.** A snapshot is a past state of main. It has no "own" changes, and History already shows *What changed since*. Markers against "main now" would read backwards: every record added since the snapshot would be a deletion. This is left as an open question below.

## Alternatives

- **A. The filter alone (easiest, S–M).** Only the "Changed on this branch" Library rows and the banner count, with no markers in the tree or the lists. Cheap and calm, but the tree gets nothing, and the owner asked for the tree first.
- **B. A review overlay (better, L).** A "Show changes" mode on the tree that draws deleted people as dashed ghost cards in their old place, with before/after values on the cards. It is the richest picture, but it needs the tree layout to merge two versions of the relations, and that is a project of its own. Worth doing later for hypotheses, where the tree shape is the point.
- *(Not recommended)* **Mark "new" only.** This is the smallest change, but it hides deletions and corrections, which are what a reviewer most needs to see.

**Easy vs better.** The recommendation costs about as much as Alternative A plus S per surface, because every marker reads the same map. B is the better picture for hypotheses, but it costs about as much as everything else here put together.

## The marker (`ChangeMark`)

| Kind | Icon (Material Symbols) | Word | Ground / ink (tokens) | Screen reader |
|---|---|---|---|---|
| New | `add_circle` | New | `--success-container` / `--accent` | "New on this branch" |
| Changed | `edit` | Changed | `--info-container` / `--info` | "Changed on this branch" |
| Deleted | `remove_circle` | Deleted | `--error-container` / `--error` | "Deleted on this branch" |

- The chip is 20 px tall, fully rounded, 11 px / 600 text, a 14 px filled icon and 4 / 7 px padding. All six token pairs pass 4.5:1 in light and dark, because `--info`, `--error` and `--accent` flip in dark.
- Colour is never alone. The three icon shapes (plus, pencil, minus) and the word carry the meaning. Where space forces icon only, the chip keeps `role="img"` with the full phrase as its `aria-label` and tooltip.
- The phrase follows the branch kind, in the words the banner already uses: "on this branch", "on this hypothesis", "in your workspace" / "in this workspace".
- "Moved" (a file moved with the same content) is not shown. It isn't a change a person made.
- Amber stays reserved for "off main" (the pill, the banner and the menu dot), so markers never compete with it.

## Per surface

| Surface | Treatment | Phone (390 px) | Size |
|---|---|---|---|
| **Banner** (`BranchBanner`) | Adds a second line: "12 records changed here: **3 new**, **8 changed**, **1 deleted**." Each count is a text link to History's branch item, filtered to that kind (deep link, push). If the branch changed nothing: "No records changed yet." | The line wraps under the text. The links stay 40 px tall. | S |
| **Tree card** (`x4-card`) | The corner tag already used for *candidate* and *adoptive* (`.x4-tag`, top right, −10 px) becomes a ChangeMark. A new person also gets a dashed `--border-3` outline, so that a branch's new sub-tree reads as a group at a glance. The card's `aria-label` ends ", new on this branch". Deleted people don't appear in the tree; the banner's "1 deleted" covers them. | Same tag. The card is 184 px wide, so the chip fits beside the name. | S |
| **Source rows** (`SourceRow`), artifact rows, People list rows | The ChangeMark comes first in the right-hand status area, before `attach_file`. | Below 600 px the status area is hidden for the "Needs transcript" flag, so the chip moves to the start of the row's second line ("New · Dear Anna, the ship…"). | S |
| **Library column** (Sources, Albums) | A new Library row, "Changed on this branch" (`difference` tile, count "12 records"), under *Needs a date*, only off main. Selecting it opens the year list or wall limited to the branch's records. Deleted records are listed last under "Deleted on this branch" in `--fg-3`, as rows with the Deleted chip. A click opens the existing CompareDialog (Main / Branch). Album and collection rows add "· 2 new" to their count line. | Same rows in the bottom sheet. | M |
| **Photo wall** (`PhotoWall`) | The ChangeMark joins the tile's top-right badge row, first in line. It uses the existing `Badge` look (24 px, `--surface` ground) with the kind's ink and icon, plus the word "New" / "Changed". In "Changed on this branch", deleted photos show as tiles at 45 % opacity with the Deleted badge (the thumbnail is content-addressed and kept by GC), and a click opens Compare. | The icon-only badge keeps its `aria-label`. | S |
| **Record page** (person, source, photo, album) | A ChangeMark after the title and `IdCopy`. For *Changed*, the banner's *Compare with main* becomes the main action of the banner ("See what changed"). For *New*: "Only on this branch. It reaches main when the branch is merged." | The chip wraps under the title if needed. | S |
| **Deleted record page** | The URL of a record deleted on the branch shows a designed state instead of "not found": "Anna Keller was deleted on this branch.", then *Compare with main* and *Open it on main* (push, `?branch=` dropped). The name comes from the diff (`name` at `from`). | A full-width stack. | M |
| **Search results** (`SearchResultItem`, `⌘K`) | ChangeMark at the right of the result. Deleted records are not in the branch index, so they are not found; that's expected and matches the list. | Icon-only below 600 px. | S |

## Words

- Chips: **New**, **Changed**, **Deleted**
- Banner: "12 records changed here: 3 new, 8 changed, 1 deleted." / "No records changed yet."
- Library row: **Changed on this branch** (hypothesis: "Changed on this hypothesis"; workspace: "Changed in your workspace"); group "Deleted on this branch"
- New record page: "Only on this branch. It reaches main when the branch is merged."
- Deleted record page: "<Name> was deleted on this branch." · *Compare with main* · *Open it on main*
- Empty view: "This branch hasn't changed any sources." / "…any photos."

History keeps "Added" in its change log (a verb in a list of events). On a record, "New" reads as the record's state. Both are fine side by side.

## Data

**What exists today.** `GET /api/branches/changes?name=` (core `diffBranch`, §8) returns, on its first page, `summary: { total, counts, ids }`. It compares the branch with its merge base, so the meaning is "what this branch did". Records main added since don't count, which is exactly the meaning we want. `counts` is by type and kind, but `ids` is a flat list **without the kind per id**. Building the summary reads no files (`git diff --raw`, about 12 ms for 2,000 changes). Each per-branch `index.db` holds only the branch's current records, so it has no record of what is new, and deleted records aren't in it at all.

**What to add (small, additive):**

1. **`summary.status: Record<id, 'added' | 'modified' | 'deleted'>`** on the first page of `get_branch_changes` and `GET /api/branches/changes`, built from the same `rawChanges` entries that already carry `change`; `moved` is left out. This needs no new route or tool, so the 71-tool pin and `local-mode-routes.txt` stay. It also works for `discarded/…` (an abandoned hypothesis's page). The web asks with `limit=1`, so it parses at most one file.
2. **Web hook `useBranchStatus()`**, keyed by `[branch, to_sha]`. It refetches on the live `committed` event for that branch, and the map is passed down by context. `ChangeMark` reads `status[id]`. Lists and the tree need no new queries.
3. **Deleted names** come from the paged changes with `types=` and the status ids (the page already returns `name` from the `from` side). The "Deleted on this branch" group reads one page of up to 200. More than that shows "Showing 200 of 340 · see all in History".
4. **Deleted record page:** `GET /api/diff?id=&from=main&to=<branch>` already answers `change: 'deleted'` with the name. No new API.

**Caveats to settle in the story:**

- A change that touches only `updated` / `updated_by` has `fields: []` but still counts as modified in the summary. Either accept it (rare from the app), or filter in `pageOf` later; the summary stays cheap either way.
- Evidence, notes and attachments are their own records. A new scan on a source marks the attachment, not the source. The proposal for v1 is to roll attachments up to the record they attach to in the web, using the index's backlinks, and to show notes and evidence in the changed view only.
- Per-user workspaces: the same map, with "in your workspace".

## Consistency across branch kinds

| Viewing | Markers compare | Words |
|---|---|---|
| Plain branch, `ai/…` | merge base → tip | "on this branch" |
| Hypothesis `hypo/…` | merge base → tip | "on this hypothesis" |
| Workspace `work/<user>/main` | merge base → tip | "in your workspace" / "in this workspace" |
| Snapshot `snap/…` | none in v1 (History shows *What changed since*) | — |
| Abandoned hypothesis page (History) | merge base → `discarded/…` tag, in its changed list only | — |

## Story outline (proposed Epic 29 follow-up, or 32.x)

1. **Branch status map and banner count (S–M).** Add `summary.status` to `diffBranch` / `diffDiscarded` and to the route and tool responses (tests), plus the `useBranchStatus` hook with live refetch, the `ChangeMark` component (words by branch kind, aria) and the banner's count line with links to History filtered by kind (History gains `?kind=`, replace). AC: the chip passes contrast in both themes; no request on main; Back cases.
2. **Markers in place (M).** Tree card tag and outline, source, artifact and People rows (the phone second-line rule), photo-wall badge, record-page title chip and banner wording, search results. Playwright at 390 / 768 / 1280 on a branch with each kind.
3. **"Changed on this branch" views and deleted records (M).** Library rows in Sources and Albums (shown only off main, URL state like the other library jobs, push), the "Deleted on this branch" group with Compare, ghost tiles on the wall, album and collection count suffix, and the deleted record page. AC: a deleted record is reachable from every library and from the tree (via the banner) in two taps.

Total: about **M–L**, three stories. Story 1 alone already answers "what did this branch do" on every screen.

## Open questions for the owner

1. Snapshots: no markers (proposed), or "Changed since" / "Gone from main" against main now?
2. Should a new person's dashed outline on the tree stay? It helps a new sub-tree stand out, but it adds a second signal.
3. Should markers have an off switch (a preference, not URL state) for long-lived workspaces where nearly everything is "new"?
