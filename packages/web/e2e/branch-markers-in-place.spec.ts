/**
 * Branch markers in place: on a branch, new and changed records are marked
 * where they already show (tree outlines with no chip, the quick view's chip,
 * list rows, the photo wall, record pages, search), and nothing shows on main,
 * on a snapshot, or with "Show branch markers" off. Scratch archive, invented
 * names only.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SEED_FILE } from './global-setup';
import { UI, expectNoSidewaysScroll, open, runTag } from './helpers';

interface Seed {
  person: string;
  source: string;
  collection: string;
  album: string;
  photo: string;
}
const seed = (): Seed => JSON.parse(readFileSync(SEED_FILE, 'utf8')) as Seed;

let BRANCH = '';
let enc = '';
let NEW_PERSON = '';
let NEW_NAME = '';
let NEW_ALBUM = '';
let SNAP = '';
let GONE_ALBUM = '';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }, info) => {
  const tag = runTag(info);
  BRANCH = `e2e/in-place-${tag}`;
  enc = encodeURIComponent(BRANCH);
  // An album on main, deleted on the branch: deleted records are not listed, so nothing marks them.
  const gone = await request.post('/api/create_album', { headers: UI, data: { title: `Altes Album ${tag}`, direct_execute: true } });
  expect(gone.ok(), await gone.text()).toBe(true);
  GONE_ALBUM = ((await gone.json()) as { album_id: string }).album_id;
  const made = await request.post('/api/branches', { headers: UI, data: { name: BRANCH } });
  expect(made.status(), await made.text()).toBe(201);
  const onBranch = { ...UI, 'x-otlet-branch': enc };
  const s = seed();
  NEW_NAME = `Neumann ${tag.replace(/-/g, '')}`;
  const person = await request.post('/api/create_person', { headers: onBranch, data: { display_name: `Achterberg, ${NEW_NAME}`, direct_execute: true } });
  expect(person.ok(), await person.text()).toBe(true);
  NEW_PERSON = ((await person.json()) as { person_id: string }).person_id;
  // A partner, so the new person's tree has a neighbour card.
  const partner = await request.post('/api/create_person', { headers: onBranch, data: { display_name: `Achterberg, Partnerin ${tag.replace(/-/g, '')}`, direct_execute: true } });
  expect(partner.ok(), await partner.text()).toBe(true);
  const partnerId = ((await partner.json()) as { person_id: string }).person_id;
  const rel = await request.post('/api/update_person_relations', { headers: onBranch, data: { entity_id: NEW_PERSON, action: 'add', kind: 'spouse', other_id: partnerId, surety: 'high', auto_mirror: true, direct_execute: true } });
  expect(rel.ok(), await rel.text()).toBe(true);
  const album = await request.post('/api/create_album', { headers: onBranch, data: { title: `Neues Album ${tag}`, direct_execute: true } });
  expect(album.ok(), await album.text()).toBe(true);
  NEW_ALBUM = ((await album.json()) as { album_id: string }).album_id;
  // Changed: the seeded person, source and photo.
  for (const [url, data] of [
    ['/api/update_person_metadata', { entity_id: s.person, frontmatter: { tags: [`checked-${tag}`] } }],
    ['/api/update_source_metadata', { source_id: s.source, frontmatter: { tags: ['category:letters', `checked-${tag}`] } }],
    ['/api/update_photo', { photo_id: s.photo, place_text: `Köln-Deutz ${tag}` }],
    ['/api/update_collection', { collection_id: s.collection, description: `Geprüft ${tag}` }],
  ] as const) {
    const r = await request.post(url, { headers: onBranch, data: { ...data, direct_execute: true } });
    expect(r.ok(), `${url}: ${await r.text()}`).toBe(true);
  }
  const { 'content-type': _json, ...noBody } = onBranch;
  const del = await request.delete(`/api/albums/${GONE_ALBUM}`, { headers: noBody });
  expect(del.ok(), await del.text()).toBe(true);
  const snap = await request.post('/api/snapshots', { headers: UI, data: { title: `Markers snapshot ${tag}`, reasoning: 'e2e: nothing is marked on a snapshot.' } });
  expect(snap.status(), await snap.text()).toBe(201);
  SNAP = ((await snap.json()) as { name: string }).name;
});

test.afterEach(async ({ request }) => {
  await request.patch('/api/me/preferences', { headers: UI, data: { show_branch_markers: null } });
});

const card = (page: Page, id: string) => page.locator(`.x4-card[data-id="${id}"]`);

test('tree: a changed person has the solid outline, a new one the dashed outline, no chip on the cards', { tag: '@narrow' }, async ({ page }) => {
  const { person } = seed();
  await open(page, `/tree/${person}?branch=${enc}`);
  const changed = card(page, person);
  await expect(changed).toHaveClass(/is-branch-changed/);
  await expect(changed).toHaveAttribute('aria-label', /, changed on this branch$/);
  // The phrase is in the name only (a title repeating it would be read twice).
  await expect(changed).not.toHaveAttribute('title');
  const before = await changed.evaluate((el) => getComputedStyle(el, '::before').borderTopStyle);
  expect(before).toBe('solid');
  // An even gap all round (the thick left border included), well clear of the focus ring (5 px out).
  const gaps = await changed.evaluate((el) => {
    const c = getComputedStyle(el);
    const b = getComputedStyle(el, '::before');
    const gap = (side: 'Top' | 'Right' | 'Bottom' | 'Left') => -parseFloat(b[side.toLowerCase() as 'top']) - parseFloat(c[`border${side}Width`]);
    return { top: gap('Top'), right: gap('Right'), bottom: gap('Bottom'), left: gap('Left'), ring: parseFloat(c.outlineOffset) + 2 };
  });
  expect(new Set([gaps.top, gaps.right, gaps.bottom, gaps.left]).size, JSON.stringify(gaps)).toBe(1);
  expect(gaps.top - 5).toBeGreaterThanOrEqual(3);
  await expect(page.locator('.x4-card [data-kind]')).toHaveCount(0);
  await expectNoSidewaysScroll(page, 'tree with a changed outline');

  await open(page, `/tree/${NEW_PERSON}?branch=${enc}`);
  const fresh = card(page, NEW_PERSON);
  await expect(fresh).toHaveClass(/is-branch-new/);
  await expect(fresh).toHaveAttribute('aria-label', /, new on this branch$/);
  expect(await fresh.evaluate((el) => getComputedStyle(el, '::before').borderTopStyle)).toBe('dashed');
  await expectNoSidewaysScroll(page, 'tree with a new outline');
});

test('tree: the outlines take no space; no card moves when the markers are turned off', { tag: '@narrow' }, async ({ page, request }) => {
  const person = NEW_PERSON;
  // Each card's box on screen and within the chart (the outlines take no space there), and the
  // branch strip's height: turning the markers off hides the outlines only, the strip keeps its count.
  const measure = async () =>
    page.evaluate(() => {
      const canvas = document.querySelector('.x4-canvas')!.getBoundingClientRect();
      const screen: Record<string, string> = {};
      const inChart: Record<string, string> = {};
      for (const el of document.querySelectorAll('.x4-card')) {
        const r = el.getBoundingClientRect();
        const id = el.getAttribute('data-id') ?? '';
        screen[id] = [r.x, r.y, r.width, r.height].map(Math.round).join(',');
        inChart[id] = [r.x - canvas.x, r.y - canvas.y, r.width, r.height].map(Math.round).join(',');
      }
      const strip = document.querySelector('[data-testid="branch-banner"]')!.getBoundingClientRect().height;
      return { screen, inChart, strip };
    });
  await open(page, `/tree/${person}?branch=${enc}`);
  await expect(card(page, person)).toHaveClass(/is-branch-new/);
  await expect(page.getByTestId('branch-change-counts')).toBeVisible();
  await page.waitForTimeout(600); // the layout animation settles
  const on = await measure();
  expect(Object.keys(on.screen).length).toBeGreaterThan(1);
  const off = await request.patch('/api/me/preferences', { headers: UI, data: { show_branch_markers: false } });
  expect(off.ok()).toBe(true);
  await open(page, `/tree/${person}?branch=${enc}`);
  await expect(card(page, person)).toBeVisible();
  await expect(card(page, person)).not.toHaveClass(/is-branch-new/);
  await expect(page.getByTestId('branch-change-counts')).toBeVisible();
  await page.waitForTimeout(600);
  const after = await measure();
  expect(after.strip, 'the branch strip keeps its height').toBe(on.strip);
  expect(after.inChart).toEqual(on.inChart);
  expect(after.screen).toEqual(on.screen);
});

test('tree: the person stays centred when the branch strip fills in after the chart', { tag: '@narrow' }, async ({ page }) => {
  const person = NEW_PERSON;
  const centre = async () =>
    page.evaluate((id) => {
      const main = document.querySelector('.x4-main')!.getBoundingClientRect();
      const c = document.querySelector(`.x4-card[data-id="${id}"]`)!.getBoundingClientRect();
      return Math.round(c.y + c.height / 2 - (main.y + main.height / 2));
    }, person);
  await open(page, `/tree/${person}?branch=${enc}`);
  await expect(page.getByTestId('branch-change-counts')).toBeVisible();
  await page.waitForTimeout(600);
  const settled = await centre();
  // The branch's changes arrive late: the strip gains its count after the chart has been centred.
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route(/\/api\/branches\/changes\?/, async (route) => {
    await held;
    await route.continue();
  });
  // Not `open`: it waits for the network to go quiet, and the changes are held back.
  await page.goto(`/tree/${person}?branch=${enc}`);
  await expect(card(page, person)).toBeVisible();
  await page.waitForTimeout(300);
  release();
  await expect(page.getByTestId('branch-change-counts')).toBeVisible();
  await page.waitForTimeout(600);
  expect(Math.abs((await centre()) - settled)).toBeLessThanOrEqual(1);
});

test('tree quick view: the chip with the full phrase (docked at the bottom on phones)', { tag: '@narrow' }, async ({ page }) => {
  await open(page, `/tree/${NEW_PERSON}?branch=${enc}`);
  await card(page, NEW_PERSON).click();
  const quick = page.locator('.x4-quick');
  await expect(quick.getByTestId('quick-change-mark')).toHaveText(/New on this branch/);
  await expectNoSidewaysScroll(page, 'quick view with the chip');
});

test('People list and the Sources library mark their rows', { tag: '@narrow' }, async ({ page }) => {
  const { source } = seed();
  await open(page, `/people?branch=${enc}&page=1`);
  // Sorted by name: "Achterberg" is on the first page.
  await expect(page.getByTestId(`change-mark-${NEW_PERSON}`)).toHaveText(/New/);
  await expectNoSidewaysScroll(page, 'people list with markers');

  await open(page, `/sources?branch=${enc}`);
  await expect(page.getByTestId(`change-mark-${source}`)).toHaveAttribute('data-kind', 'modified');
  await expectNoSidewaysScroll(page, 'sources table with markers');

  await open(page, `/collections?view=sources&branch=${enc}`);
  const srow = page.getByTestId(`source-row-${source}`);
  const narrow = (page.viewportSize()?.width ?? 1280) < 600;
  // Wide: first in the status area, before the scan icon. Phones: it starts the second line.
  const mark = srow.getByTestId(narrow ? `change-mark-line-${source}` : `change-mark-${source}`);
  await expect(mark).toBeVisible();
  // One mark per row, never a hidden twin.
  await expect(srow.locator('[data-kind]')).toHaveCount(1);
  await expect(srow).toHaveAccessibleName(/Changed on this branch/);
  await expect(mark).toHaveAttribute('data-kind', 'modified');
  await expect(mark).toHaveText(/Changed/);
  await expectNoSidewaysScroll(page, 'sources library with markers');
});

test('library column: a new album’s row, none for a deleted one; the photo wall badge for a changed photo', { tag: '@narrow' }, async ({ page }) => {
  const { album, photo } = seed();
  await open(page, `/albums/${album}?branch=${enc}`);
  const badge = page.getByTestId(`change-badge-${photo}`);
  await expect(badge).toHaveAttribute('aria-label', 'Changed on this branch');
  // The keyboard hears it through the tile's link.
  await expect(page.getByTestId(`photo-tile-${photo}`).getByRole('link')).toHaveAccessibleName(/, changed on this branch$/);
  if ((page.viewportSize()?.width ?? 1280) < 600) await expect(badge.getByText('Changed')).toBeHidden();
  await expectNoSidewaysScroll(page, 'photo wall with a badge');
  if ((page.viewportSize()?.width ?? 1280) >= 900) {
    await expect(page.getByTestId(`album-row-${NEW_ALBUM}`).getByTestId(`change-mark-${NEW_ALBUM}`)).toHaveText(/New/);
    await expect(page.getByTestId(`album-row-${GONE_ALBUM}`)).toHaveCount(0);
    await expect(page.locator('[data-kind="deleted"]')).toHaveCount(0);
  }
});

test('the Sources reader and a collection page: the chip by the title, and the banner speaks of the record on screen', { tag: '@narrow' }, async ({ page }) => {
  const { source, collection } = seed();
  await open(page, `/collections?view=sources&read=${source}&branch=${enc}`);
  await expect(page.getByTestId('record-change-mark')).toHaveAttribute('data-kind', 'modified');
  const see = page.getByTestId('branch-banner').getByRole('button', { name: 'See what changed' });
  await expect(see).toBeVisible();
  await expectNoSidewaysScroll(page, 'sources reader with the marker');
  await see.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  await open(page, `/collections/${collection}?branch=${enc}`);
  await expect(page.getByTestId('record-change-mark')).toHaveAttribute('data-kind', 'modified');
  await expect(page.getByTestId('branch-banner').getByRole('button', { name: 'See what changed' })).toBeVisible();
  await expectNoSidewaysScroll(page, 'collection page with the marker');

  await open(page, `/sources/${source}?branch=${enc}`);
  const mark = page.getByTestId('record-change-mark');
  await expect(mark).toHaveAttribute('data-kind', 'modified');
  // Standing alone by the title: a tab stop whose tooltip gives the whole phrase.
  await mark.focus();
  await expect(page.getByRole('tooltip')).toHaveText('Changed on this branch');
});

test('record pages: a changed person says “See what changed”; a new one says it is only on this branch', { tag: '@narrow' }, async ({ page }) => {
  const { person } = seed();
  await open(page, `/people/${person}?branch=${enc}`);
  await expect(page.getByTestId('record-change-mark')).toHaveAttribute('data-kind', 'modified');
  const see = page.getByTestId('branch-banner').getByRole('button', { name: 'See what changed' });
  await expect(see).toBeVisible();
  await expectNoSidewaysScroll(page, 'person page with the marker');
  await see.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  await open(page, `/people/${NEW_PERSON}?branch=${enc}`);
  await expect(page.getByTestId('record-change-mark')).toHaveAttribute('data-kind', 'added');
  await expect(page.getByTestId('banner-only-here')).toHaveText('Only on this branch. It reaches main when the branch is merged.');
  // Nothing on main to compare it with.
  await expect(page.getByTestId('banner-compare')).toHaveCount(0);
  await expectNoSidewaysScroll(page, 'new person page');
});

test('search (⌘K): a new person’s option carries the marker', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 900, 'the search box is a button on phones; covered at wide widths');
  await open(page, `/people?branch=${enc}`);
  await page.getByRole('combobox', { name: 'Search people and sources' }).or(page.getByLabel('Search people and sources')).first().fill(NEW_NAME);
  const mark = page.getByTestId(`search-change-mark-${NEW_PERSON}`);
  await expect(mark).toHaveAttribute('aria-label', 'New on this branch');
  await expect(page.getByRole('option', { name: /New on this branch/ }).first()).toBeVisible();
  // At the option's right edge, like the marks on the "Recently edited" options.
  const opt = await page.locator('.sh-opt', { has: mark }).boundingBox();
  const box = await mark.boundingBox();
  expect(opt!.x + opt!.width - (box!.x + box!.width)).toBeLessThan(24);
});

test('the preference off hides outlines, chips and badges; the banner count stays', { tag: '@narrow' }, async ({ page, request }) => {
  const { person, album, photo } = seed();
  const off = await request.patch('/api/me/preferences', { headers: UI, data: { show_branch_markers: false } });
  expect(off.ok()).toBe(true);
  await open(page, `/tree/${person}?branch=${enc}`);
  await expect(card(page, person)).toBeVisible();
  await expect(page.locator('.is-branch-new, .is-branch-changed')).toHaveCount(0);
  await expect(card(page, person)).not.toHaveAttribute('aria-label', /on this branch/);
  await open(page, `/people/${person}?branch=${enc}`);
  await expect(page.getByTestId('branch-change-counts')).toBeVisible();
  await expect(page.getByTestId('record-change-mark')).toHaveCount(0);
  await expect(page.getByTestId('branch-banner').getByRole('button', { name: 'Compare with main' })).toBeVisible();
  await open(page, `/albums/${album}?branch=${enc}`);
  await expect(page.getByTestId(`photo-tile-${photo}`)).toBeVisible();
  await expect(page.getByTestId(`change-badge-${photo}`)).toHaveCount(0);
});

test('main and a snapshot: nothing is marked and no status request is made', { tag: '@narrow' }, async ({ page }) => {
  const { person } = seed();
  const statusCalls: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/branches/changes')) statusCalls.push(r.url());
  });
  await open(page, `/people/${person}`);
  await open(page, `/tree/${person}`);
  await expect(card(page, person)).toBeVisible();
  await expect(page.locator('.is-branch-new, .is-branch-changed, [data-testid="record-change-mark"]')).toHaveCount(0);
  await open(page, `/people/${person}?branch=${encodeURIComponent(SNAP)}`);
  await expect(page.getByTestId('branch-banner')).toBeVisible();
  await expect(page.getByTestId('record-change-mark')).toHaveCount(0);
  expect(statusCalls).toEqual([]);
});
