import { ErrorBoundary } from '../ui';
import { TreeExplorer } from '../features/tree/TreeExplorer';

/**
 * Epic 18 — `/tree`: the tree explorer v4 (TREE_VIEW_V4_SPEC).
 *
 * A full-window page outside AppShell, like the reference prototype: it has
 * its own top bar (brand link back to the app, search, save actions) and its
 * own side panel (saved views, notes, legend), so nesting it inside the app's
 * AppBar + navigation drawer would stack two of each.
 *
 * Query params: `?person=P-…` starts a view from that person;
 * `?view=TV-…` opens a saved view. With neither, it opens on the tree's central
 * person: the "you" lineage anchor if set, else the archive's first person (the
 * GEDCOM home person).
 */
export default function Tree() {
  return (
    <ErrorBoundary>
      <TreeExplorer />
    </ErrorBoundary>
  );
}
