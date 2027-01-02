/**
 * Otlet 2.0, Story 32.6 — every screen at phone, tablet and desktop width
 * (docs/ui/ui-rules.md §1, §2, §4).
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { SEED_FILE, type Seed } from './global-setup';
import { expectNoSidewaysScroll, expectScreenRendered, open, type ScreenMarker } from './helpers';

const seed = (): Seed => JSON.parse(readFileSync(SEED_FILE, 'utf8')) as Seed;

/**
 * Every screen, by path, with what must be on it (Story 35.15 review: a
 * sideways check on a "not found" page proves nothing, so each route also
 * names a marker where the seed gives one). Story 35.15 added the ones no
 * check visited (edit forms, places, an artifact, the photo viewer, a
 * category, a smart group, the placeholder sections, the settings sub-pages,
 * History and a saved tree view). `login`, `setup` and `account/password` are
 * not listed: the e2e server runs in local mode (no sign-in), where all three
 * only redirect. `/places` is checked in its empty state: the seeded place is
 * a file serve.mjs writes before the server starts (no HTTP route creates
 * places) and the list reads the index, which holds only what the app wrote;
 * the place's own page reads the file. `settings/server`, `settings/tokens` and `settings/users` exist
 * only in auth mode: in local mode they show a placeholder, and that
 * placeholder is what is checked here (the pages themselves are not).
 */
const AUTH_ONLY = /exist only in auth mode/;
const ROUTES = (s: Seed): Array<[string, ScreenMarker?]> => [
  [`/tree/${s.person}`],
  [`/tree/views/${s.savedView}`],
  ['/people', /Brandt/],
  [`/people/${s.person}`, /Brandt/],
  [`/people/${s.person}?tab=facts`, /Brandt/],
  [`/people/${s.person}?tab=documents`, /Brandt/],
  [`/people/${s.person}/edit`],
  [`/people/${s.person}/edit-relationships`],
  ['/sources', /Letter from Karl to Elise/],
  [`/sources/${s.source}`, /Letter from Karl to Elise/],
  ['/collections', 'All collections'], // on a phone the collection list is in a sheet
  [`/collections/${s.collection}`, 'Letters, 1898 to 1943'],
  ['/places'],
  [`/places/${s.place}`, /Köln-Ehrenfeld/],
  ['/artifacts', 'Pocket watch'],
  [`/artifacts/${s.artifact}`, 'Pocket watch'],
  ['/albums', 'Wedding 1898'],
  [`/albums/${s.album}`, 'Wedding 1898'],
  [`/albums/${s.album}/photos/${s.photo}`],
  [`/photos/${s.photo}`],
  ['/review-queue'],
  [`/review-queue/${s.proposal}`],
  ['/quality'],
  ['/quality?view=people'],
  ['/todos'],
  ['/inbox'],
  ['/search?q=Brandt', /Brandt/],
  ['/history'],
  ['/timeline'],
  ['/collaborators'],
  ['/settings', { testId: 'claude-plugin-lines' }], // the MCP panel's plugin install lines
  ['/settings/server', AUTH_ONLY],
  ['/settings/tokens', AUTH_ONLY],
  ['/settings/users', AUTH_ONLY],
  ['/maintenance'],
  ['/export'],
  ['/smart-groups', 'Everyone named Brandt'],
  [`/smart-groups/${s.smartGroup}`, 'Everyone named Brandt'],
  ['/categories', /letters/],
  // A filled category: the seeded source is tagged category:letters.
  [`/categories/${encodeURIComponent('category:letters')}`, /Letter from Karl to Elise/],
];

/** The same list with placeholders: the test titles name the path, not a number. */
const TITLES = ROUTES({
  person: ':person',
  source: ':source',
  collection: ':collection',
  album: ':album',
  proposal: ':proposal',
  place: ':place',
  artifact: ':artifact',
  photo: ':photo',
  smartGroup: ':smartGroup',
  savedView: ':view',
}).map(([path]) => path);

test.describe('no page scrolls sideways', () => {
  TITLES.forEach((title, i) => {
    test(title, { tag: '@narrow' }, async ({ page }, info) => {
      const [url, marker] = ROUTES(seed())[i]!;
      info.annotations.push({ type: 'route', description: url });
      await open(page, url);
      await expectScreenRendered(page, url, marker);
      await expectNoSidewaysScroll(page, url);
    });
  });
});

test('every section and sub-page can be reached from the menu', { tag: '@narrow' }, async ({ page }, info) => {
  await open(page, '/inbox');
  const narrow = (page.viewportSize()?.width ?? 1280) < 900;
  const pages: Array<[string, string]> = [
    ['Explorer', '/tree'],
    ['People', '/people'],
    ['Collections', '/collections'],
    ['Artifacts', '/artifacts'],
    ['All Sources', '/sources'],
    ['Quality', '/quality'],
    ['To-dos', '/todos'],
  ];
  if (narrow) {
    await page.getByRole('button', { name: /^Menu/ }).click();
    const drawer = page.getByRole('navigation', { name: 'Menu' });
    await expect(drawer).toBeVisible();
    for (const s of ['Tree', 'Sources', 'Albums', 'Quality'])
      await expect(drawer.getByRole('link', { name: s, exact: true }).first()).toBeVisible();
    await expect(drawer.getByRole('link', { name: /Inbox/ })).toBeVisible();
    // Every sub-page is in the drawer and opens.
    for (const [label, to] of pages.filter(
      ([, to]) => to !== '/tree' && to !== '/quality',
    )) {
      await drawer.getByRole('link', { name: label, exact: true }).last().click();
      await expect(page).toHaveURL(new RegExp(to));
      await expect(drawer).toBeHidden(); // picking a page closes the drawer
      await page.getByRole('button', { name: /^Menu/ }).click();
    }
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  } else {
    for (const s of ['Tree', 'Sources', 'Albums', 'Quality'])
      await expect(page.getByRole('tab', { name: new RegExp(s) })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Inbox' })).toBeVisible();
  }
  // The header keeps search, the review queue and the account menu at every width.
  await expect(page.getByRole('button', { name: /^Review queue/ })).toBeVisible();
  await page.getByRole('button', { name: 'Account and more pages' }).click();
  await expect(page.getByRole('menuitem', { name: /Settings/ })).toBeVisible();
  info.annotations.push({ type: 'layout', description: narrow ? 'drawer' : 'tabs' });
});

test('Back returns to the person tab you were on', async ({ page }) => {
  const { person } = seed();
  await open(page, `/people/${person}`);
  await page.getByRole('tab', { name: /Facts/ }).click();
  await expect(page).toHaveURL(/tab=facts/);
  await page.getByRole('tab', { name: /Family/ }).click();
  await expect(page).toHaveURL(/tab=family/);
  await page.goBack();
  await expect(page).toHaveURL(/tab=facts/);
  await expect(page.getByRole('tab', { name: /Facts/ })).toHaveAttribute('aria-selected', 'true');
});

test('a record’s ID is one click away, never the label', async ({ page }) => {
  const { source } = seed();
  await open(page, `/sources/${source}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Letter from Karl to Elise');
  await expect(page.getByRole('button', { name: `Copy ID ${source}` })).toBeVisible();
  await expect(page.getByText(source, { exact: true })).toHaveCount(0);
});

test('person header: name, details and buttons never overlap and stay on screen', { tag: '@narrow' }, async ({
  page,
}) => {
  const { person } = seed();
  await open(page, `/people/${person}`);
  const boxes = await page.evaluate(() => {
    const header = document.querySelector('[data-testid="enriched-identity-header"]')!;
    const r = (e: Element) => e.getBoundingClientRect();
    const name = r(header.querySelector('h1')!);
    const buttons = [...header.querySelectorAll('button, a')]
      .map((b) => ({ label: b.textContent?.trim() ?? '', box: r(b) }))
      .filter((b) => b.box.width > 0);
    return {
      name: { l: name.left, r: name.right, t: name.top, b: name.bottom },
      win: window.innerWidth,
      buttons: buttons.map((b) => ({
        label: b.label,
        l: b.box.left,
        r: b.box.right,
        t: b.box.top,
        b: b.box.bottom,
      })),
    };
  });
  for (const b of boxes.buttons) {
    expect(b.r, `"${b.label}" runs off the right edge`).toBeLessThanOrEqual(boxes.win);
    const overlaps =
      b.l < boxes.name.r && b.r > boxes.name.l && b.t < boxes.name.b && b.b > boxes.name.t;
    expect(overlaps, `"${b.label}" overlaps the name`).toBe(false);
  }
});
