/**
 * The app shell's sections (APP_SHELL.md "Layout"): five tabs, each owning a
 * route prefix. Existing pages that predate the shell are filed under the tab
 * they belong to (PLAN.md §1), so the right tab is highlighted on them.
 */
export type SectionId = 'tree' | 'sources' | 'albums' | 'timeline' | 'places' | 'quality' | 'collaborators';

export interface Section {
  id: SectionId;
  label: string;
  icon: string;
  /** Where the tab goes the first time (later: back to where you left it). */
  path: string;
}

export const SECTIONS: readonly Section[] = [
  { id: 'tree', label: 'Tree', icon: 'account_tree', path: '/tree' },
  { id: 'sources', label: 'Sources', icon: 'collections_bookmark', path: '/sources' },
  { id: 'albums', label: 'Albums', icon: 'photo_library', path: '/albums' },
  // Timeline is hidden for now (the placeholder page stays at /timeline).
  { id: 'places', label: 'Places', icon: 'map', path: '/places' },
  { id: 'quality', label: 'Quality', icon: 'verified', path: '/quality' },
  // Collaborators is hidden for now (the placeholder page stays at /collaborators).
];

const PREFIXES: Array<[RegExp, SectionId]> = [
  [/^\/(tree|people)(\/|$)/, 'tree'],
  [/^\/(sources|artifacts|collections)(\/|$)/, 'sources'],
  [/^\/(albums|photos)(\/|$)/, 'albums'],
  [/^\/places(\/|$)/, 'places'],
  [/^\/quality(\/|$)/, 'quality'],
];

/** The tab a path belongs to, or null for pages outside the five sections (inbox, review queue, …). */
export function sectionForPath(pathname: string): SectionId | null {
  for (const [re, id] of PREFIXES) if (re.test(pathname)) return id;
  return null;
}

/** Placeholder copy for sections not built yet (from the reference AppShell.jsx). */
export const LATER: Partial<Record<SectionId, { title: string; body: string }>> = {
  timeline: {
    title: 'Timeline',
    body: 'Every dated event for the people in view, from baptisms to burials, with conflicts marked where two sources disagree.',
  },
  places: {
    title: 'Places and migration',
    body: 'Where people lived and moved, from parish to parish and across the Atlantic, with historical place names kept beside modern ones.',
  },
  collaborators: {
    title: 'Collaborators',
    body: 'Who can see and edit this research, what they changed, and their notes on shared questions.',
  },
};

/**
 * Pages inside a section, shown as a sub-navigation row at the top of that
 * section's pages (not on the tree explorer, which has its own toolbar).
 * Keeps the pages that predate the shell one click away instead of hidden in
 * the user menu.
 */
export interface SubPage {
  label: string;
  to: string;
  match: RegExp;
}
export const SUBNAV: Partial<Record<SectionId, SubPage[]>> = {
  tree: [
    { label: 'Explorer', to: '/tree', match: /^\/tree(\/|$)/ },
    { label: 'People', to: '/people', match: /^\/people(\/|$)/ },
  ],
  sources: [
    { label: 'Sources', to: '/sources', match: /^\/sources(\/|$)/ },
    { label: 'Collections', to: '/collections', match: /^\/collections(\/|$)/ },
    { label: 'Artifacts', to: '/artifacts', match: /^\/artifacts(\/|$)/ },
  ],
};
