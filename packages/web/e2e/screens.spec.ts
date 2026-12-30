/**
 * Rootline 2.0, Story 32.6 — every screen at phone, tablet and desktop width
 * (docs/ui/ui-rules.md §1, §2, §4).
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SEED_FILE } from './global-setup';

interface Seed {
  person: string;
  source: string;
  collection: string;
  album: string;
  proposal: string;
}
const seed = (): Seed => JSON.parse(readFileSync(SEED_FILE, 'utf8')) as Seed;

const ROUTES = (s: Seed) => [
  `/tree/${s.person}`,
  '/people',
  `/people/${s.person}`,
  `/people/${s.person}?tab=facts`,
  `/people/${s.person}?tab=documents`,
  '/sources',
  `/sources/${s.source}`,
  '/collections',
  `/collections/${s.collection}`,
  '/artifacts',
  '/albums',
  `/albums/${s.album}`,
  '/review-queue',
  `/review-queue/${s.proposal}`,
  '/quality',
  '/quality?view=people',
  '/todos',
  '/inbox',
  '/search?q=Brandt',
  '/settings',
  '/maintenance',
  '/export',
  '/smart-groups',
  '/categories',
];

/** The page loaded: the shell is up and its screen has rendered. (The live-update stream keeps the network busy, so no networkidle.) */
async function open(page: Page, url: string) {
  await page.goto(url);
  await page.locator('header.sh-top').waitFor();
  await page.locator('.sh-page, .x4-shell:not([hidden])').first().waitFor();
  await page.waitForTimeout(600);
}

test.describe('no page scrolls sideways', () => {
  for (const i of ROUTES({
    person: 'P',
    source: 'S',
    collection: 'C',
    album: 'A',
    proposal: 'R',
  }).keys()) {
    test(`route ${i + 1}`, async ({ page }, info) => {
      const url = ROUTES(seed())[i]!;
      info.annotations.push({ type: 'route', description: url });
      await open(page, url);
      const m = await page.evaluate(() => {
        const p = document.querySelector<HTMLElement>('.sh-page');
        return {
          doc: document.documentElement.scrollWidth,
          win: window.innerWidth,
          page: p ? [p.scrollWidth, p.clientWidth] : null,
        };
      });
      expect(m.doc, `${url}: the document is wider than the window`).toBeLessThanOrEqual(m.win);
      if (m.page)
        expect(m.page[0], `${url}: the page scrolls sideways`).toBeLessThanOrEqual(m.page[1]! + 1);
    });
  }
});

test('every section and sub-page can be reached from the menu', async ({ page }, info) => {
  await open(page, '/inbox');
  const narrow = (page.viewportSize()?.width ?? 1280) < 900;
  const pages: Array<[string, string]> = [
    ['Explorer', '/tree'],
    ['People', '/people'],
    ['Sources', '/sources'],
    ['Collections', '/collections'],
    ['Artifacts', '/artifacts'],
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
      ([, to]) => to !== '/tree' && to !== '/quality' && to !== '/sources',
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

test('person header: name, details and buttons never overlap and stay on screen', async ({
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
