# Tree explorer v4: research views

Reference implementation: `ui_kits/web/tree-v4.html` with `TreeExplorer-v4.jsx` and `tree-v4.css`.
This replaces the v2 canvas (`TREE_VIEW_SPEC.md`) as the direction for the tree page.

## 1. What research needs

- **Work happens in a subgroup.** A researcher works on a cluster (one couple's descendants, one surname
  in one parish, one open question), not the whole tree.
- **It starts from one person** and moves outward: up to parents, down to children, sideways to
  siblings and partners.
- **The data is messy.** People have several sets of parents (birth, adoptive, and candidates still being
  tested), several partners, unknown partners, cousin marriages, and branches of very different depths.
- **The work stops and resumes.** What's on screen, the hypothesis being followed and the notes need to
  be there next week, even if the tree changed in between.

So the view is not a picture of the tree. It's a **working set that grows from a center person**, laid
out on demand and saved as a named view.

## 2. Data model

```js
Person { id, given, surname, maiden?, birth, death?, sex, surety, sources, hints?,
         birthPlace?, deathPlace?, unknown?, added }      // added: when the record was created
Union  { id, a: personId|null, b: personId|null }          // a couple; either side may be unknown
Link   { id, child, union, kind: "birth"|"adoptive"|"candidate", note? }
```

- Child-to-parents is a **link**, not a list on the union. That's what lets one child have a birth
  set, an adoptive set and any number of candidate sets, each with its evidence note.
- A person may be a partner in any number of unions.

## 3. View state: what a saved view stores

```js
View {
  center: personId,
  visible: personId[],              // who is on screen
  parentChoice: { childId: linkId },// which parent set to follow, where there's more than one
  pinned: { personId: x },          // cards the user dragged sideways
  zoom, notes
}
SavedView { id, name, savedAt, view }
```

A view records **what you chose to show, never computed coordinates.** Opening a view replays it against
today's data and lays it out fresh:
- A person deleted since then just doesn't appear.
- A person added since then is flagged as "new" (§7).
- A dragged card keeps its nudge.

The default parent set, when there's no choice recorded, is birth, then adoptive, then the first candidate.

## 4. Relatives and generations

`relatives(person)` returns four lists:
- `parents`: the partners of the *chosen* parent link, father first
- `partners`: the other side of each union the person is in
- `children`: everyone linked to any of those unions, by birth year
- `siblings`: the other children of the chosen parent union

Generations come from a breadth-first search over the visible set, starting at the center:
parent = one row up, child = one row down, partner and sibling = same row. The **first path found sets
a person's row**. If cousin marriage makes someone reachable a second way, they still appear once, and
the extra relationship shows as a second line to the same card.

## 5. Layout

The layout runs only on visible people, which is usually tens of cards, so it's cheap to rerun on every change.

1. **Rows.** y = generation × row height (150 px; cards are 184 × 78).
2. **Where each card wants to be.** Rows are processed outward from the center row, so a card's anchor
   is already placed.
   - **Parents:** centered over the child, father left, mother right.
   - **Partners:** one partner goes to the right. A person with several partners sits between them:
     the first to the left, later ones to the right.
   - **Children:** centered under the couple's midpoint, in birth order.
   - **Siblings:** on the side away from the person's partner, in birth order.
   - **Cards already on screen keep their x**, and dragged cards keep their pinned x.
     Stability beats neatness: nothing you're looking at jumps.
3. **Ordering a row.** Structure decides order; stability only fine-tunes position.
   - **Couples are a unit.** Partners in a row share one sort key, so no one can land between them.
     Someone with two partners keeps one on each side.
   - **Parent couples follow their child:** a couple's key is the x of the child they were revealed
     from, even if they were placed earlier somewhere else. That keeps each couple over its own child,
     with no crossing lines.
   - **Anyone whose parents are on screen is ordered under those parents,** in birth order. That holds
     however they were revealed, as a child, a sibling or a partner, so half-siblings from a second
     marriage never land inside the first family.
   - **Several partners:** the partner on the path to the center stays beside the person, and further
     marriages extend outward, away from the center (Margaret Murphy = John = SeondWife).
   - Everything else sorts by where it wants to be.
4. **Removing overlaps with the least movement.** Walk the row left to right, merging overlapping
   neighbors into blocks. Each block sits at the average of its members' wished positions. Partners
   are 30 px apart; neighbors from different couples get 34 px more, so pairs read as pairs. This is
   O(n) per row and moves cards as little as possible.
5. **Two passes.** Rows are placed outward from the center, so a child can come up before the
   parents it hangs from (when the parents are further from the center). A second pass re-reads every
   anchor from the first, so nobody is placed against a missing anchor.
6. **Canvas.** The canvas is the layout's bounds plus generous padding. When it grows to the left or top,
   the scroll position shifts by the same amount, so the screen stays still.
7. **Motion.** Cards and lines animate together for 260 ms, and new cards grow out of the card they were
   revealed from. Reduced motion skips the animation.

"Tidy layout" clears pinned cards and remembered positions and lays the view out fresh.

## 6. Lines

- **Partners:** a double line (the genealogical "="), with a ring at the couple's midpoint where descent
  lines start. A plain line never joins two people side by side, so nothing reads as a marriage by accident.
- **Children:** from the couple's ring down to a horizontal 22 px above the children, then down to each
  child. If two families' horizontals would overlap in the same gap, the later one drops into its own
  lane, 10 px higher. Lines may cross, but two families never share a rail, so no child reads as
  someone else's.
- **One known parent:** lines start from the bottom of that parent's card.
- **Line kinds:** solid for birth, dotted blue for adoptive, dashed amber for candidate. A link that isn't
  the chosen parent set but is visible anyway is drawn faint.
- **Siblings shown without their parents:** a light dotted bracket over their tops.

## 7. Interactions

| Input | Result |
|---|---|
| Handles | Parents on top, children at the bottom center. Partners (heart icon) and siblings (group icon) sit at the bottom corner on the side those relatives appear, read from the layout. For example, someone shown as a partner from the left has the heart on the left and siblings on the right. The arrow says what a click does: outward toward where hidden relatives will appear (tinted, with the hidden count), or back toward the card to fold visible ones away (shown on hover, with the total). A parent handle notes "2 sets" when there's a choice, and is dashed amber when the parents it follows are candidates (dotted blue for adoptive). |
| Hide | Removes those relatives, never the ones on the path back to the center, then drops anyone no longer connected to the center. |
| Click | Select. |
| Double-click or Enter | Make this person the center. Rows are recomputed relative to them; x positions stay. |
| Right-click, Space, Shift+F10 or the context-menu key | Quick view card. |
| Arrow keys on a focused card | The compass: up to a parent, down to a child, left and right to the nearest card in the row. If up or down has no visible relative but there are hidden ones, they're revealed and focus moves there. |
| Drag a card sideways | Pins its x, saved with the view. A small dot marks pinned cards. |
| Drag empty canvas | Pan. Ctrl/⌘ + scroll zooms (40% to 140%). |
| Search | Name, maiden name, place or year. Someone already on screen becomes the center. Otherwise the view starts again from them. |

**Quick view card:** name and née, born and died with places, surety, source and hint counts. Then
the **parent sets**, each with its kind and evidence note, as a choice. Picking another set swaps those
parents in place. Then counts of parents, partners, children and siblings (each one reveals that
direction), "Make center" and "Open profile". The card keeps itself inside the window and closes on
Escape or a click elsewhere.

**Saved views panel:** each view shows its name, center person, how many people and when it was saved.
It also shows **"N new relatives since saved"**: relatives one step from anything in the view whose
record was created after `savedAt`. Those relatives' handles carry a small amber dot. The panel also has
"Save as new", "Update view" (shown when the open view has changed, with an "Edited" tag in the title)
and the view's research notes.

## 8. Building it for real

- **Storage:** saved views belong to the user (and later the team) on the server. The prototype keeps
  them in the browser and says so if it can't.
- **The tree as a graph:** `relatives()` is the only query the explorer makes. Serve it per person, with
  the four lists, so a view loads only what's on screen plus one step out (for handle counts).
- **"New since saved"** is a creation-date comparison on that same one-step neighborhood.
- **Large views:** the layout is linear per row. Past a few hundred cards, render only what's in the
  viewport; the layout itself is still fine.
- **Editing:** adding relatives and evidence (v3's add form) plugs into the quick view and the handles.
  New people should appear where they belong, using the same anchor rules.

## 9. Extension points

- **Evidence panel:** the note on a candidate link becomes a list of sources for and against, and
  promoting a candidate to birth records the conclusion.
- **"Same person?" candidates:** a merge hypothesis is the same idea as a parent-set hypothesis (two
  records, one choice to follow), with the same dashed treatment.
- **Shared views:** a saved view is a small JSON document, easy to share with collaborators or attach to
  a research log.
- **Other layouts of the same view:** a fan chart or a timeline can read the same `View` state.

## 10. Known gaps in the prototype

- Sample data; saved views live in this browser only.
- No editing of people or links.
- A person with a third partner is placed further right with a long partner line. That's rare, but worth testing.
- Lines are re-derived every frame while cards move. That's fine at this size; cache by layout version
  if views grow large.
