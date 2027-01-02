/**
 * Story 29.2 (AC22, AC26) — snapshots in a real browser: the History screen
 * lists one and shows what changed on main since; viewing it is read only
 * (no edit, add, delete, approve or reject control on the person page, a
 * source, the review queue or the to-dos); Back returns from the snapshot to
 * the History screen; nothing scrolls sideways and "Back to main" stays on one
 * line at every width. Scratch archive only (serve.mjs).
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SEED_FILE } from './global-setup';
import { AI, UI, open, runTag } from './helpers';

/**
 * Story 35.15 — each project (and each retry) takes its own snapshot and makes
 * its own change on main after it. Before, the first width's run took the one
 * shared snapshot and later widths leaned on it; by the last width five newer
 * snapshots had pushed it out of the switcher's list (it shows the five newest),
 * so the AC26 check could not find it and timed out.
 */
let TITLE = '';
let SLUG = '';
let SNAP = '';
let enc = '';
let CHANGE = '';
const seed = (): { person: string; source: string } => JSON.parse(readFileSync(SEED_FILE, 'utf8')) as { person: string; source: string };

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }, info) => {
  TITLE = `E2E vor dem Nachtrag ${runTag(info)}`;
  CHANGE = `Nachtrag: Taufregister Köln 1890 ${runTag(info)}`;
  const made = await request.post('/api/snapshots', { headers: UI, data: { title: TITLE, reasoning: 'Before the e2e source is added.' } });
  expect(made.status(), await made.text()).toBe(201);
  ({ slug: SLUG, name: SNAP } = (await made.json()) as { slug: string; name: string });
  enc = encodeURIComponent(SNAP);
  // one change on main after the snapshot
  const staged = await request.post('/api/create_source', { headers: AI, data: { title: CHANGE, source_type: 'church_record' } });
  expect(staged.ok(), await staged.text()).toBe(true);
  const ok = await request.post('/api/approve_staged_write', {
    headers: UI,
    data: { staged_request_id: ((await staged.json()) as { request_id: string }).request_id, human_reasoning: 'e2e' },
  });
  expect(ok.ok(), await ok.text()).toBe(true);
});

test('History lists the snapshot; its page shows what changed on main since, and compares', async ({ page }) => {
  await open(page, '/history');
  await page.getByTestId(`snapshot-row-${SLUG}`).click();
  await expect(page).toHaveURL(new RegExp(`/history\\?snapshot=${SLUG}$`));
  await expect(page.getByTestId('snapshot-detail')).toContainText(SNAP);
  const change = page.getByTestId('history-changes').getByText(CHANGE);
  await expect(change).toBeVisible();
  await change.click();
  await expect(page.getByTestId('snapshot-compare')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('snapshot-compare')).toHaveCount(0);
});

test('View this snapshot opens it read only; Back returns to its History page', async ({ page }) => {
  await open(page, `/history?snapshot=${SLUG}`);
  await page.getByTestId('snapshot-view').click();
  await expect(page).toHaveURL(new RegExp(`/people\\?branch=${enc}$`));
  await expect(page.getByTestId('branch-banner')).toContainText(`Read only: snapshot ${TITLE}`);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/history\\?snapshot=${SLUG}$`));
  await expect(page.getByTestId('snapshot-detail')).toBeVisible();
});

const WRITE_CONTROL = /^(edit|add|new|delete|remove|approve|accept|reject|upload|annotate|save|enter annotate)/i;

test('no edit, add, delete, approve or reject control on a snapshot', async ({ page }) => {
  const { person, source } = seed();
  for (const path of [`/people/${person}`, `/sources/${source}`, '/review-queue', '/todos']) {
    await open(page, `${path}?branch=${enc}`);
    await expect(page.getByTestId('branch-banner')).toBeVisible();
    const main = page.locator('.sh-content, main').first();
    const names = await main.getByRole('button').evaluateAll((els) =>
      els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()),
    );
    const offending = names.filter((n) => WRITE_CONTROL.test(n));
    expect(offending, `${path}: write controls on a snapshot`).toEqual([]);
  }
});

test('Compare with main from a record page on a snapshot', async ({ page }) => {
  await open(page, `/people/${seed().person}?branch=${enc}`);
  await page.getByTestId('banner-compare').click();
  await expect(page.getByTestId('snapshot-compare-unchanged')).toHaveText('No change since this snapshot.');
});

test('no sideways scroll; Back to main stays on one line', { tag: '@narrow' }, async ({ page }) => {
  for (const url of ['/history', `/history?snapshot=${SLUG}`, `/people/${seed().person}?branch=${enc}`]) {
    await open(page, url);
    const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
    expect(m.doc, `${url}: the document is wider than the window`).toBeLessThanOrEqual(m.win);
  }
  const back = page.getByRole('button', { name: 'Back to main' });
  const box = await back.boundingBox();
  expect(box!.height, 'Back to main wraps').toBeLessThan(40);
});

test('a snapshot taken on the History screen opens', async ({ page }, info) => {
  const title = `E2E Punkt ${runTag(info)}`;
  await open(page, '/history');
  const fab = page.getByTestId('history-fab');
  await ((await fab.isVisible()) ? fab : page.getByTestId('history-new-snapshot-button')).click();
  await page.getByTestId('snapshot-title').fill(title);
  await page.getByTestId('snapshot-reasoning').fill('A point for the e2e run.');
  await page.getByTestId('snapshot-save').click();
  await expect(page).toHaveURL(/\/history\?snapshot=e2e-punkt-/);
  await expect(page.getByTestId('snapshot-detail')).toContainText(title);
});

/** The switcher: in the header, or in the menu drawer below md. */
async function openSwitcher(page: Page) {
  const header = page.getByTestId('branch-switcher').first();
  if (!(await header.isVisible())) await page.locator('.sh-menu-btn button').click();
  await page.locator('[data-testid="branch-switcher"]:visible').first().click();
}

test('review 29.2 (AC26): a snapshot picked in the switcher opens read only; Back returns to main', async ({ page }) => {
  await open(page, '/albums');
  await openSwitcher(page);
  await page.getByTestId(`switcher-snapshot-${SLUG}`).click();
  await expect(page).toHaveURL(new RegExp(`/albums\\?branch=${enc}$`));
  await expect(page.getByTestId('branch-banner')).toContainText(`Read only: snapshot ${TITLE}`);
  await page.goBack();
  await expect(page).toHaveURL(/\/albums$/);
  await expect(page.getByTestId('branch-banner')).toHaveCount(0);
});

test('review 29.2 (AC21): the tree shows the read-only notice and still fills the screen', async ({ page }) => {
  await open(page, `/tree?branch=${enc}`);
  const banner = page.locator('section[aria-label="Tree"] [data-testid="branch-banner"]');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Read only: snapshot');
  const m = await page.evaluate(() => {
    const shell = document.querySelector('section[aria-label="Tree"] .x4-shell')!.getBoundingClientRect();
    const screen = document.querySelector('section[aria-label="Tree"]')!.getBoundingClientRect();
    const note = document.querySelector('section[aria-label="Tree"] [data-testid="branch-banner"]')!.getBoundingClientRect();
    return { shellTop: shell.top, shellBottom: shell.bottom, noteBottom: note.bottom, screenBottom: screen.bottom, doc: document.documentElement.scrollWidth, win: window.innerWidth };
  });
  expect(m.shellTop, 'the chart starts under the notice').toBeGreaterThanOrEqual(m.noteBottom - 1);
  expect(Math.abs(m.shellBottom - m.screenBottom), 'the chart reaches the bottom of the screen').toBeLessThanOrEqual(1);
  expect(m.doc).toBeLessThanOrEqual(m.win);
});

test('review 29.2 (ui-rules §4.4): the new snapshot dialog is full screen on a phone', { tag: '@narrow' }, async ({ page }) => {
  await open(page, '/history');
  const fab = page.getByTestId('history-fab');
  await ((await fab.isVisible()) ? fab : page.getByTestId('history-new-snapshot-button')).click();
  const paper = page.getByTestId('new-snapshot-dialog').locator('.MuiDialog-paper');
  await expect(paper).toBeVisible();
  const box = (await paper.boundingBox())!;
  const vw = page.viewportSize()!.width;
  if (vw < 600) expect(box.width).toBeGreaterThanOrEqual(vw - 1);
  else expect(box.width).toBeLessThan(vw);
  await page.keyboard.press('Escape');
});
