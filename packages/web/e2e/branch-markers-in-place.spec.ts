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

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }, info) => {
  const tag = runTag(info);
  BRANCH = `e2e/in-place-${tag}`;
  enc = encodeURIComponent(BRANCH);
  const made = await request.post('/api/branches', { headers: UI, data: { name: BRANCH } });
  expect(made.status(), await made.text()).toBe(201);
  const onBranch = { ...UI, 'x-otlet-branch': enc };
  const s = seed();
  NEW_NAME = `Neumann ${tag.replace(/-/g, '')}`;
  const person = await request.post('/api/create_person', { headers: onBranch, data: { display_name: `Achterberg, ${NEW_NAME}`, direct_execute: true } });
  expect(person.ok(), await person.text()).toBe(true);
  NEW_PERSON = ((await person.json()) as { person_id: string }).person_id;
  const album = await request.post('/api/create_album', { headers: onBranch, data: { title: `Neues Album ${tag}`, direct_execute: true } });
  expect(album.ok(), await album.text()).toBe(true);
  NEW_ALBUM = ((await album.json()) as { album_id: string }).album_id;
  // Changed: the seeded person, source and photo.
  for (const [url, data] of [
    ['/api/update_person_metadata', { entity_id: s.person, frontmatter: { tags: [`checked-${tag}`] } }],
    ['/api/update_source_metadata', { source_id: s.source, frontmatter: { tags: ['category:letters', `checked-${tag}`] } }],
    ['/api/update_photo', { photo_id: s.photo, place_text: `Köln-Deutz ${tag}` }],
  ] as const) {
    const r = await request.post(url, { headers: onBranch, data: { ...data, direct_execute: true } });
    expect(r.ok(), `${url}: ${await r.text()}`).toBe(true);
  }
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
  await expect(changed).toHaveAttribute('title', 'Changed on this branch');
  const before = await changed.evaluate((el) => getComputedStyle(el, '::before').borderTopStyle);
  expect(before).toBe('solid');
  await expect(page.locator('.x4-card [data-kind]')).toHaveCount(0);
  await expectNoSidewaysScroll(page, 'tree with a changed outline');

  await open(page, `/tree/${NEW_PERSON}?branch=${enc}`);
  const fresh = card(page, NEW_PERSON);
  await expect(fresh).toHaveClass(/is-branch-new/);
  await expect(fresh).toHaveAttribute('aria-label', /, new on this branch$/);
  expect(await fresh.evaluate((el) => getComputedStyle(el, '::before').borderTopStyle)).toBe('dashed');
  // The outline sits outside the 184 px card and doesn't move it.
  expect(await fresh.evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(184);
  await expectNoSidewaysScroll(page, 'tree with a new outline');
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

  await open(page, `/collections?view=sources&branch=${enc}`);
  const srow = page.getByTestId(`source-row-${source}`);
  const narrow = (page.viewportSize()?.width ?? 1280) < 600;
  // Wide: first in the status area, before the scan icon. Phones: it starts the second line.
  const mark = srow.getByTestId(narrow ? `change-mark-line-${source}` : `change-mark-${source}`);
  await expect(mark).toBeVisible();
  await expect(mark).toHaveAttribute('data-kind', 'modified');
  await expect(mark).toHaveText(/Changed/);
  await expectNoSidewaysScroll(page, 'sources library with markers');
});

test('library column: a new album’s row; the photo wall badge for a changed photo', async ({ page }) => {
  const { album, photo } = seed();
  await open(page, `/albums/${album}?branch=${enc}`);
  await expect(page.getByTestId(`change-badge-${photo}`)).toHaveAttribute('aria-label', 'Changed on this branch');
  await expectNoSidewaysScroll(page, 'photo wall with a badge');
  if ((page.viewportSize()?.width ?? 1280) >= 900) {
    await expect(page.getByTestId(`album-row-${NEW_ALBUM}`).getByTestId(`change-mark-${NEW_ALBUM}`)).toHaveText(/New/);
  }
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
  await expectNoSidewaysScroll(page, 'new person page');
});

test('search (⌘K): a new person’s option carries the marker', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 900, 'the search box is a button on phones; covered at wide widths');
  await open(page, `/people?branch=${enc}`);
  await page.getByRole('combobox', { name: 'Search people and sources' }).or(page.getByLabel('Search people and sources')).first().fill(NEW_NAME);
  await expect(page.getByTestId(`search-change-mark-${NEW_PERSON}`)).toHaveAttribute('aria-label', 'New on this branch');
});

test('the preference off hides outlines, chips and badges; the banner count stays', { tag: '@narrow' }, async ({ page, request }) => {
  const { person, album, photo } = seed();
  const off = await request.patch('/api/me/preferences', { headers: UI, data: { show_branch_markers: false } });
  expect(off.ok()).toBe(true);
  await open(page, `/tree/${person}?branch=${enc}`);
  await expect(card(page, person)).toBeVisible();
  await expect(page.locator('.is-branch-new, .is-branch-changed')).toHaveCount(0);
  await expect(card(page, person)).not.toHaveAttribute('title', /on this branch/);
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
