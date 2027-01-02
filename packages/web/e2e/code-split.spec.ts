/**
 * Story 35.14 — screens load on demand. A cold deep link still renders its
 * screen, screen-to-screen navigation and Back/Forward still work (the old
 * screen stays until the new one's code has arrived: no loading skeleton on a
 * navigation), the PDF viewer's code is fetched only when a PDF is shown, and
 * no source maps are served.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { ulid } from 'ulid';
import { SEED_FILE } from './global-setup';

const seed = () => JSON.parse(readFileSync(SEED_FILE, 'utf8')) as { person: string; source: string };
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'e2e' };

/** A one-page PDF with one line of text (invented content). */
function tinyPdf(text: string): Buffer {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
  objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Record every script the page fetches. */
function scripts(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (r.resourceType() === 'script') seen.push(new URL(r.url()).pathname);
  });
  return seen;
}

/** Watch for the route skeleton ever entering the page after this point. */
async function watchFallback(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __fallbackSeen: boolean };
    w.__fallbackSeen = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="route-fallback"]')) w.__fallbackSeen = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
}
const fallbackSeen = (page: Page) => page.evaluate(() => (window as unknown as { __fallbackSeen: boolean }).__fallbackSeen);

test('a cold deep link renders its screen and loads neither other screens nor the PDF viewer', async ({ page }) => {
  const { person } = seed();
  const seen = scripts(page);
  await page.goto(`/people/${person}?tab=facts`);
  await expect(page.getByRole('tab', { name: /Facts/ })).toHaveAttribute('aria-selected', 'true');
  expect(seen.some((p) => /\/assets\/people-detail-/.test(p))).toBe(true);
  expect(seen.some((p) => /\/assets\/(HistoryPage|AlbumsPage|review-queue)-/.test(p))).toBe(false);
  expect(seen.some((p) => /\/assets\/PDFViewer-/.test(p))).toBe(false);
});

test('screen to screen, Back and Forward restore each screen without a loading flash', async ({ page }) => {
  await page.goto('/people');
  await expect(page.getByRole('heading', { level: 2, name: 'People' })).toBeVisible();
  await watchFallback(page);

  // In-app navigations (not reloads) to screens whose code is not loaded yet.
  await page.evaluate(() => {
    history.pushState({}, '', '/sources');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('heading', { level: 2, name: 'Sources' })).toBeVisible();
  await page.evaluate(() => {
    history.pushState({}, '', '/review-queue?status=rejected');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('heading', { level: 1, name: 'Review queue' })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/sources$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Sources' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/people$/);
  await expect(page.getByRole('heading', { level: 2, name: 'People' })).toBeVisible();
  await page.goForward();
  await page.goForward();
  await expect(page).toHaveURL(/\/review-queue\?status=rejected$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Review queue' })).toBeVisible();
  // Review: the URL state is restored on screen too, not only in the address bar.
  await expect(page.getByRole('button', { name: 'toggle rejected filter' })).toHaveAttribute('aria-pressed', 'true');

  expect(await fallbackSeen(page)).toBe(false);
});

/** Opens a section from the header: its tab on wide screens, the menu drawer below 900 px. */
async function openSection(page: Page, name: string) {
  const tab = page.getByRole('tab', { name: new RegExp(name) });
  if (await tab.isVisible()) return tab.click();
  await page.getByRole('button', { name: /^Menu/ }).click();
  await page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name, exact: true }).first().click();
}
const pageShown = (page: Page) => page.locator('.sh-page:not([hidden]) main, .sh-page:not([hidden]) h1, .sh-page:not([hidden]) h2').first();

test('review: leaving the tree for a screen by a real click keeps the tree until the screen is ready (no flash)', async ({ page }) => {
  const seen = scripts(page);
  await page.goto('/tree');
  await page.locator('.x4-shell:not([hidden])').first().waitFor();
  // The first download carries the shell and the tree, no screen.
  expect(seen.filter((p) => /\/assets\/(people-list|people-detail|sources-list|review-queue|HistoryPage|AlbumsPage|CollectionsPage)-/.test(p))).toEqual([]);
  await watchFallback(page);
  await openSection(page, 'Sources'); // the Sources section opens on Collections
  await expect(page).toHaveURL(/\/collections$/);
  await expect(pageShown(page)).toBeVisible();
  await expect(page.locator('.sh-tree-screen')).toBeHidden();
  // Its code came as a chunk of its own, on demand.
  expect(seen.some((p) => /\/assets\/CollectionsPage-/.test(p))).toBe(true);
  expect(await fallbackSeen(page)).toBe(false);
  await page.goBack();
  await expect(page).toHaveURL(/\/tree/);
  await expect(page.locator('.x4-shell:not([hidden])').first()).toBeVisible();
});

test('review: a screen whose code is gone after a rebuild reloads the page once and opens', async ({ page }) => {
  let refused = 0;
  // The first request for the screen's chunk fails as an old hash would (404).
  await page.route('**/assets/CollectionsPage-*.js', (route) => {
    if (refused++ === 0) return route.fulfill({ status: 404, contentType: 'application/problem+json', body: '{}' });
    return route.continue();
  });
  await page.goto('/tree');
  await page.locator('.x4-shell:not([hidden])').first().waitFor();
  const reloaded = page.waitForEvent('load');
  await openSection(page, 'Sources');
  await reloaded;
  await expect(page).toHaveURL(/\/collections$/);
  await expect(pageShown(page)).toBeVisible();
  expect(refused).toBeGreaterThanOrEqual(2);
  await expect(page.getByText('Something went wrong on this page')).toHaveCount(0);
});

test('review: while a screen’s code loads, the skeleton shows inside the shell, also at 360 px', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 360, height: 780 });
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route('**/assets/people-list-*.js', async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto('/people');
  const fallback = page.getByTestId('route-fallback');
  await expect(fallback).toBeVisible();
  await expect(fallback).toHaveAttribute('role', 'status');
  await expect(page.locator('header.sh-top')).toBeVisible();
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(widths[0]).toBeLessThanOrEqual(widths[1]!);
  release();
  await expect(page.getByRole('heading', { level: 2, name: 'People' })).toBeVisible();
  await expect(fallback).toHaveCount(0);
});

test('a sub-page link keeps the shell and shows the new screen without a loading flash', async ({ page }) => {
  await page.goto('/collections');
  await page.locator('header.sh-top').waitFor();
  // Let the cold load finish first: only a navigation's fallback counts here.
  await expect(page.getByTestId('route-fallback')).toHaveCount(0);
  await expect(page.locator('.sh-page main, .sh-page h1, .sh-page h2').first()).toBeVisible();
  const artifacts = page.locator('a.sh-subtab', { hasText: 'Artifacts' });
  test.skip(!(await artifacts.isVisible()), 'no sub-navigation at this width (the menu covers it in screens.spec)');
  await watchFallback(page);
  await artifacts.click();
  await expect(page).toHaveURL(/\/artifacts$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Artifacts' })).toBeVisible();
  await expect(page.locator('header.sh-top')).toBeVisible();
  expect(await fallbackSeen(page)).toBe(false);
  await page.goBack();
  await expect(page).toHaveURL(/\/collections$/);
});

test('a source with a PDF still shows the PDF viewer, fetched on demand', async ({ page, request }) => {
  const seen = scripts(page);
  const up = await request.post('/api/upload_attachment', {
    multipart: { file: { name: 'code-split.pdf', mimeType: 'application/pdf', buffer: tinyPdf('Invented register page') } },
  });
  expect(up.ok(), await up.text()).toBe(true);
  const { attachment_id, kind, mime, sha256, size_bytes, storage, local_path } = (await up.json()) as Record<string, unknown>;
  const sourceId = `S-${ulid()}`;
  // Sources are created through review (as the e2e seed does): stage, then approve.
  const src = await request.post('/api/create_source', {
    headers: { ...UI, 'x-ai-model': 'claude-e2e' },
    data: { source_id: sourceId, title: `Code split register ${test.info().project.name} ${test.info().retry}`, source_type: 'record' },
  });
  expect(src.ok(), await src.text()).toBe(true);
  const approve = await request.post('/api/approve_staged_write', {
    headers: UI,
    data: { staged_request_id: ((await src.json()) as Record<string, unknown>).request_id, human_reasoning: 'e2e' },
  });
  expect(approve.ok(), await approve.text()).toBe(true);
  for (const [url, data] of [
    ['/api/create_attachment', { attachment_id, kind, mime, sha256, size_bytes, storage, local_path, direct_execute: true }],
    ['/api/attach_to_entity', { target_entity: sourceId, attachment_id, direct_execute: true }],
  ] as const) {
    const r = await request.post(url, { headers: UI, data });
    expect(r.ok(), await r.text()).toBe(true);
  }

  // Review: hold the viewer's code to see its placeholder (at 360 px on the phone project).
  if (test.info().project.name === 'phone') await page.setViewportSize({ width: 360, height: 780 });
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route('**/assets/PDFViewer-*.js', async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(`/sources/${sourceId}`);
  await expect(page.getByTestId('pdf-viewer-loading').first()).toBeVisible({ timeout: 20_000 });
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(widths[0]).toBeLessThanOrEqual(widths[1]!);
  release();
  await expect(page.getByTestId('pdf-viewer').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('pdf-viewer-loading')).toHaveCount(0);
  expect(seen.some((p) => /\/assets\/PDFViewer-/.test(p))).toBe(true);
});

test('no source maps are served', async ({ request, page }) => {
  const seen = scripts(page);
  await page.goto('/people');
  await expect(page.getByRole('heading', { level: 2, name: 'People' })).toBeVisible();
  const entry = seen.find((p) => /\/assets\/index-.*\.js$/.test(p));
  expect(entry).toBeTruthy();
  const js = await (await request.get(entry!)).text();
  expect(js).not.toMatch(/sourceMappingURL=/);
  // Review: nor the map files, for the entry or a screen's chunk.
  const chunk = seen.find((p) => /\/assets\/people-list-.*\.js$/.test(p));
  expect(chunk).toBeTruthy();
  for (const p of [entry!, chunk!]) expect((await request.get(`${p}.map`)).status()).toBe(404);
});
