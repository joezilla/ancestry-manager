/**
 * Branch change markers: the banner's count of what a branch added, changed and
 * deleted (each count opens History filtered to that kind, Back returns), and
 * the "Show branch markers" and Dark mode switches, saved on the server so a
 * reload (or another device) keeps them. Scratch archive, invented names only.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SEED_FILE } from './global-setup';
import { UI, expectNoSidewaysScroll, open, runTag } from './helpers';

let BRANCH = '';
let enc = '';
let ALBUM = '';
const person = (): string => (JSON.parse(readFileSync(SEED_FILE, 'utf8')) as { person: string }).person;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }, info) => {
  const tag = runTag(info);
  // An album on main, deleted on the branch.
  const album = await request.post('/api/create_album', { headers: UI, data: { title: `Markers album ${tag}`, direct_execute: true } });
  expect(album.ok(), await album.text()).toBe(true);
  ALBUM = ((await album.json()) as { album_id: string }).album_id;
  BRANCH = `e2e/markers-${tag}`;
  enc = encodeURIComponent(BRANCH);
  const made = await request.post('/api/branches', { headers: UI, data: { name: BRANCH } });
  expect(made.status(), await made.text()).toBe(201);
  const onBranch = { ...UI, 'x-otlet-branch': enc };
  // One new person, one changed, one deleted album.
  const created = await request.post('/api/create_person', { headers: onBranch, data: { display_name: `Reppot, Neu ${tag}`, direct_execute: true } });
  expect(created.ok(), await created.text()).toBe(true);
  const changed = await request.post('/api/update_person_metadata', { headers: onBranch, data: { entity_id: person(), frontmatter: { display_name: `Brandt, Markiert ${tag}` }, direct_execute: true } });
  expect(changed.ok(), await changed.text()).toBe(true);
  const { 'content-type': _json, ...noBody } = onBranch;
  const deleted = await request.delete(`/api/albums/${ALBUM}`, { headers: noBody });
  expect(deleted.ok(), await deleted.text()).toBe(true);
});

test.afterEach(async ({ request }) => {
  // The preferences are one shared record in local mode: put the defaults back.
  await request.patch('/api/me/preferences', { headers: UI, data: { show_branch_markers: null, color_mode: null } });
});

test('the banner counts what the branch did; a count opens History filtered to that kind; Back returns', { tag: '@narrow' }, async ({ page }) => {
  await open(page, `/people?branch=${enc}`);
  const counts = page.getByTestId('branch-change-counts');
  await expect(counts).toHaveText('3 records changed here: 1 new, 1 changed, 1 deleted.');
  await expectNoSidewaysScroll(page, 'people with the count line');
  const link = page.getByTestId('branch-count-deleted');
  const box = await link.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(40);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/history\\?branch_name=${enc}&kind=deleted`));
  await expect(page.getByTestId('history-kind-deleted')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId(`history-change-${ALBUM}`)).toBeVisible();
  await expect(page.locator('[data-testid^="history-change-"]')).toHaveCount(1);
  await expectNoSidewaysScroll(page, 'history filtered');
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/people\\?branch=${enc}$`));
  await expect(counts).toBeVisible();
});

test('the tree’s thin strip: one “3 changed” link beside Back to main, no extra line', { tag: '@narrow' }, async ({ page }) => {
  await open(page, `/tree?branch=${enc}`);
  const strip = page.locator('.sh-tree-screen').getByTestId('branch-banner');
  const link = strip.getByTestId('branch-change-counts');
  await expect(link).toHaveText('3 changed');
  const back = strip.getByRole('button', { name: 'Back to main' });
  const [l, b] = [await link.boundingBox(), await back.boundingBox()];
  expect(l!.height).toBeGreaterThanOrEqual(40);
  // Same row as the banner's action.
  expect(Math.abs(l!.y + l!.height / 2 - (b!.y + b!.height / 2))).toBeLessThanOrEqual(2);
  await expectNoSidewaysScroll(page, 'tree strip with the count');
  await link.click();
  // The branch deleted a record: History opens on the deleted ones (the row is the second tap).
  await expect(page).toHaveURL(new RegExp(`/history\\?branch_name=${enc}&kind=deleted&branch=${enc}$`));
});

test('History: the kind filter replaces (Back skips it) and All lists every change', async ({ page }) => {
  await open(page, `/people?branch=${enc}`);
  await page.getByTestId('branch-count-added').click();
  await expect(page).toHaveURL(/kind=added/);
  await page.getByTestId('history-kind-modified').click();
  await expect(page).toHaveURL(/kind=modified/);
  await expect(page.getByTestId(`history-change-${person()}`)).toBeVisible();
  await page.getByTestId('history-kind-all').click();
  await expect(page).not.toHaveURL(/kind=/);
  await expect(page.getByTestId(`history-change-${ALBUM}`)).toBeVisible();
  await expect(page.getByTestId(`history-change-${person()}`)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/people\\?branch=${enc}$`));
});

async function openSwitches(page: Page): Promise<'drawer' | 'menu'> {
  const narrow = (page.viewportSize()?.width ?? 1280) < 900;
  if (narrow) {
    await page.getByRole('button', { name: /^Menu/ }).click();
    await expect(page.getByRole('navigation', { name: 'Menu' })).toBeVisible();
    return 'drawer';
  }
  await page.getByRole('button', { name: 'Account and more pages' }).click();
  return 'menu';
}

test('“Show branch markers” and Dark mode are saved on the server and kept after a reload', { tag: '@narrow' }, async ({ page, request }) => {
  await open(page, `/people?branch=${enc}`);
  const where = await openSwitches(page);
  const markers = where === 'drawer' ? page.getByTestId('drawer-branch-markers') : page.getByTestId('menu-branch-markers');
  const dark = where === 'drawer' ? page.getByTestId('drawer-dark-mode') : page.getByTestId('menu-dark-mode');
  await expect(markers).toHaveAttribute('aria-checked', 'true'); // on by default
  await expectNoSidewaysScroll(page, `switches in the ${where}`);
  const saved = page.waitForResponse((r) => r.url().includes('/api/me/preferences') && r.request().method() === 'PATCH');
  await markers.click();
  await expect(markers).toHaveAttribute('aria-checked', 'false');
  expect((await saved).ok()).toBe(true);
  const savedDark = page.waitForResponse((r) => r.url().includes('/api/me/preferences') && r.request().method() === 'PATCH');
  await dark.click();
  expect((await savedDark).ok()).toBe(true);
  await expect(page.locator('html')).toHaveClass(/dark/);
  expect(((await (await request.get('/api/me/preferences')).json()) as { preferences: unknown }).preferences).toEqual({ show_branch_markers: false, color_mode: 'dark' });

  // Another browser (a fresh context: no local copy) gets the same from the server.
  const other = await page.context().browser()!.newContext({ viewport: page.viewportSize()! });
  const p2 = await other.newPage();
  await open(p2, `/people?branch=${enc}`);
  await expect(p2.locator('html')).toHaveClass(/dark/);
  await openSwitches(p2);
  await expect(where === 'drawer' ? p2.getByTestId('drawer-branch-markers') : p2.getByTestId('menu-branch-markers')).toHaveAttribute('aria-checked', 'false');
  await other.close();

  // On phones the avatar menu has the switch too, in the same state.
  if (where === 'drawer') {
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Account and more pages' }).click();
    await expect(page.getByTestId('menu-branch-markers')).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
  }
  // The count line stays while the markers are off.
  await expect(page.getByTestId('branch-change-counts')).toBeVisible();
});
