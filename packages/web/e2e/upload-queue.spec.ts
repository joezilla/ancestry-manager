/**
 * The upload queue on the Storage maintenance page and in the header, with
 * faked health and queue responses (the scratch archive has no file storage):
 * the chip's words, the queue figures and the stuck list, at every width,
 * without sideways scrolling.
 */
import { expect, test, type Page } from '@playwright/test';
import { expectNoSidewaysScroll, open } from './helpers';

/** Phones show the count only; the full words are the chip's accessible name. */
const chipSays = async (page: Page, words: string): Promise<void> => {
  const chip = page.getByTestId('upload-queue-chip');
  await expect(chip).toHaveAttribute('aria-label', new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`));
  if ((page.viewportSize()?.width ?? 1280) >= 600) await expect(chip).toContainText(words);
};

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const AT = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X';

async function fakeStorage(page: Page, outbox: Record<string, unknown>, queued: unknown[]): Promise<void> {
  await page.route('**/api/health', async (route) => {
    const real = (await (await route.fetch()).json()) as Record<string, unknown>;
    await route.fulfill({ json: { ...real, blob_store: { configured: true, driver: 's3', outbox: { pending: 0, bytes: 0, failed: 0, online: true, ...outbox } } } });
  });
  await page.route('**/api/blob_queue*', (route) => route.fulfill({ json: { configured: true, queued } }));
  await page.route('**/api/blobs/audit', (route) =>
    route.fulfill({
      json: {
        missing_blobs: [],
        unreferenced_blobs: [],
        size_mismatches: [],
        shared_blobs: [],
        invalid_records: [],
        totals: { records: 14, blob_records: 14, stored_blobs: 2, stored_bytes: 4096, staged_references: 0, queued: 12 },
        attachments: {},
      },
    }),
  );
  await page.route('**/api/blobs/unreferenced*', (route) =>
    route.fulfill({ json: { deletable: [], within_grace: [], age_unknown: [], grace_days: 7, upstream: { name: null, remotes: false } } }),
  );
}

test('sending: a neutral chip and the queue figures on the Storage card', { tag: '@narrow' }, async ({ page }) => {
  await fakeStorage(page, { pending: 12, bytes: 12 * 1024 * 1024, in_flight: 2, sent_last_10_min: 30, oldest: new Date(Date.now() - 120_000).toISOString() }, [
    { sha256: A, size: 1024, state: 'sending', attempts: 0 },
  ]);
  await open(page, '/maintenance');
  const chip = page.getByTestId('upload-queue-chip');
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute('data-tone', 'sending');
  await chipSays(page, 'Sending 12 files to storage');
  // Touch targets are at least 40 x 40 px below md; the chip is a button.
  if ((page.viewportSize()?.width ?? 1280) < 900) {
    const box = await chip.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(40);
  }
  await expect(page.getByRole('button', { name: /^Sending 12 files to storage\./ })).toBeVisible();
  const status = page.getByTestId('maintenance-status');
  await expect(status).toContainText('sending now');
  await expect(status).toContainText('sent in the last 10 min');
  await expectNoSidewaysScroll(page, '/maintenance (sending)');
});

test('stuck: an error chip and the stuck files listed by name', { tag: '@narrow' }, async ({ page }) => {
  await fakeStorage(page, { pending: 3, bytes: 3000, in_flight: 0, stuck: 2, stuck_reason: 'refused by file storage: blob store put failed (AccessDenied, HTTP 403)' }, [
    { sha256: A, size: 250_000_000, state: 'stuck', attempts: 4, last_error: 'refused by file storage: blob store put failed (EntityTooLarge, HTTP 413)', attachment_id: AT, name: 'wedding-film-1958-reel-two-digitised-full-length.mp4' },
    { sha256: B, size: 2048, state: 'stuck', attempts: 10, last_error: 'failed 10 times in a row: blob store put failed (TimeoutError)' },
  ]);
  await open(page, '/maintenance');
  await chipSays(page, '2 uploads stuck');
  const stuck = page.getByTestId('maintenance-stuck');
  await expect(stuck).toBeVisible();
  await expect(stuck).toContainText('wedding-film-1958-reel-two-digitised-full-length.mp4');
  await expect(stuck).toContainText('File not attached yet');
  await expect(stuck).toContainText('EntityTooLarge');
  await expect(stuck).not.toContainText(AT);
  await expectNoSidewaysScroll(page, '/maintenance (stuck)');
});

test('offline: a warning chip', async ({ page }) => {
  await fakeStorage(page, { pending: 5, bytes: 5000, online: false, last_error: 'blob store put failed (TimeoutError)' }, []);
  await open(page, '/maintenance');
  await expect(page.getByTestId('upload-queue-chip')).toHaveAttribute('data-tone', 'offline');
  await chipSays(page, '5 files waiting: storage unreachable');
  await expectNoSidewaysScroll(page, '/maintenance (offline)');
});
