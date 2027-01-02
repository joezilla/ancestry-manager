/**
 * Story 35.15 — what every spec shares: request headers, a page open that
 * waits for the screen to settle (no fixed sleep), and run-unique names so a
 * CI retry of a serial group never collides with what its first try created.
 */
import { expect, type Page, type TestInfo } from '@playwright/test';

export const UI = {
  'content-type': 'application/json',
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'e2e',
};
export const AI = { ...UI, 'x-ai-model': 'claude-e2e' };

/**
 * A suffix unique to this project, try and repetition: `desktop`, `desktop-r1`
 * on the first retry, `desktop-x3` in the fourth `--repeat-each` round. Names
 * built from it stay readable in reports and slug-safe.
 */
export const runTag = (info: TestInfo): string =>
  [info.project.name, info.retry > 0 ? `r${info.retry}` : '', info.repeatEachIndex > 0 ? `x${info.repeatEachIndex}` : ''].filter(Boolean).join('-');

/** Requests the page has open, per page (the live-update stream is left out: it never ends). */
const pending = new WeakMap<Page, Set<unknown>>();

function track(page: Page): Set<unknown> {
  let set = pending.get(page);
  if (set) return set;
  const open = new Set<unknown>();
  set = open;
  pending.set(page, open);
  page.on('request', (r) => {
    // Review: the live-update stream never ends; it is left out by its URL too, not only because
    // an EventSource is not a fetch (a fetch-based stream would otherwise never let a page settle).
    if ((r.resourceType() === 'fetch' || r.resourceType() === 'xhr') && !/\/stream(\?|$)/.test(new URL(r.url()).pathname)) open.add(r);
  });
  const done = (r: unknown) => open.delete(r);
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  return open;
}

/**
 * Loading states the app shows while a query runs. Review: only indeterminate progress (no
 * `aria-valuenow`): a determinate bar (upload or batch progress, a score meter) is content.
 */
const LOADING = '[role="progressbar"]:not([aria-valuenow]):visible, .MuiSkeleton-root:visible, [aria-busy="true"]:visible';

/**
 * Wait until the screen has settled: no API request in flight across two
 * animation frames, the fonts loaded, and no spinner, skeleton or busy region
 * on screen. This replaces the fixed 500–600 ms sleep: it is as short as the
 * page allows and as long as a slow machine needs.
 */
export async function settled(page: Page): Promise<void> {
  const open = track(page);
  await expect(async () => {
    expect(open.size, 'API requests still running').toBe(0);
    // Fonts too: until the icon font is in, an icon is its ligature name ("chevron_right"), far wider than the glyph.
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    });
    expect(open.size, 'API requests still running').toBe(0);
    await expect(page.locator(LOADING)).toHaveCount(0, { timeout: 0 });
  }).toPass({ timeout: 15_000, intervals: [25, 50, 100] });
}

/** Open a page: the shell is up, its screen has rendered and settled. */
export async function open(page: Page, url: string): Promise<void> {
  track(page);
  await page.goto(url);
  await page.locator('header.sh-top').waitFor();
  await page.locator('.sh-page, .x4-shell:not([hidden])').first().waitFor();
  await settled(page);
}

/**
 * Story 35.15 review — the screen asked for is the one on screen: no redirect to another path,
 * no "not found" or error state, and (when given) the record or text the seed put there.
 */
/** What must be on a screen: text, or an element by its data-testid (for blocks whose wording may change). */
export type ScreenMarker = string | RegExp | { testId: string };

export async function expectScreenRendered(page: Page, url: string, marker?: ScreenMarker): Promise<void> {
  const want = new URL(url, 'http://x').pathname;
  expect(decodeURIComponent(new URL(page.url()).pathname), `${url}: redirected`).toBe(decodeURIComponent(want));
  await expect(page.getByText(/not found|something went wrong/i), `${url}: a not-found or error state`).toHaveCount(0);
  await expect(page.locator('.MuiAlert-standardError:visible, .MuiAlert-filledError:visible, .MuiAlert-outlinedError:visible'), `${url}: an error alert`).toHaveCount(0);
  if (marker === undefined) return;
  const where = typeof marker === 'object' && 'testId' in marker ? page.getByTestId(marker.testId) : page.getByText(marker);
  await expect(where.first(), `${url}: the seeded content`).toBeVisible();
}

/** The document and (when there is one) the page column never scroll sideways. */
export async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const m = await page.evaluate(() => {
    const p = document.querySelector<HTMLElement>('.sh-page');
    return { doc: document.documentElement.scrollWidth, win: window.innerWidth, page: p ? [p.scrollWidth, p.clientWidth] : null };
  });
  expect(m.doc, `${what}: the document is wider than the window`).toBeLessThanOrEqual(m.win);
  if (m.page) expect(m.page[0], `${what}: the page scrolls sideways`).toBeLessThanOrEqual(m.page[1]! + 1);
}
