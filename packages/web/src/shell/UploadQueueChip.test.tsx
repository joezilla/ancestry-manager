/**
 * The header chip for files on their way to file storage.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UploadQueueChip } from './UploadQueueChip';
import { whenQueriesSettle } from '../test-utils/queries';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': '01HXCHIP00TEST000000000000' } });
}

function renderWith(health: unknown) {
  globalThis.fetch = vi.fn().mockImplementation((url: string) => Promise.resolve(url === '/api/health' ? json(health) : json({})));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <UploadQueueChip />
      </QueryClientProvider>,
    ),
  };
}

const outbox = (o: Record<string, unknown>) => ({ ok: true, version: '0.1.0', blob_store: { configured: true, driver: 's3', outbox: { pending: 0, bytes: 0, failed: 0, online: true, ...o } } });

describe('UploadQueueChip', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is hidden when nothing is queued, or no blob store is configured', async () => {
    // Story 35.15 — assert "hidden" once health has answered (was: 20 ms after render, before it had).
    const { container, unmount, client } = renderWith(outbox({}));
    await whenQueriesSettle(client);
    expect(container.textContent).toBe('');
    unmount();
    const none = renderWith({ ok: true, version: '0.1.0', blob_store: { configured: false } });
    await whenQueriesSettle(none.client);
    expect(none.container.textContent).toBe('');
  });

  it('while storage is reachable: a neutral "Sending N files to storage"', async () => {
    renderWith(outbox({ pending: 4, bytes: 1200, online: true, in_flight: 2, sent_last_10_min: 7, oldest: '2026-12-24T09:00:00.000Z' }));
    expect(await screen.findByText('Sending 4 files to storage')).toBeTruthy();
    const chip = screen.getByTestId('upload-queue-chip');
    expect(chip.getAttribute('data-tone')).toBe('sending');
    expect(chip.className).not.toMatch(/colorWarning|colorError/);
    expect(chip.getAttribute('aria-label')).toContain('7 sent in the last 10 minutes');
    expect(chip.textContent).toContain('cloud_upload');
  });

  it('one file reads in the singular', async () => {
    renderWith(outbox({ pending: 1, bytes: 10, online: true }));
    expect(await screen.findByText('Sending 1 file to storage')).toBeTruthy();
  });

  it('says when storage is unreachable (warning), with the last problem', async () => {
    renderWith(outbox({ pending: 3, bytes: 1200, online: false, oldest: '2026-12-24T09:00:00.000Z', last_error: 'blob store put failed (ECONNREFUSED)' }));
    const chip = await screen.findByText('3 files waiting: storage unreachable');
    expect(chip).toBeTruthy();
    const labelled = screen.getByLabelText(/3 files waiting: storage unreachable\. File storage is unreachable\./);
    expect(labelled.getAttribute('aria-label')).toContain('ECONNREFUSED');
    expect(labelled.className).toMatch(/colorWarning/);
    expect(labelled.textContent).toContain('cloud_off');
  });

  it('stuck uploads show as an error with the reason', async () => {
    renderWith(outbox({ pending: 5, stuck: 2, stuck_reason: 'refused by file storage: blob store put failed (AccessDenied, HTTP 403)', online: true }));
    expect(await screen.findByText('2 uploads stuck')).toBeTruthy();
    const chip = screen.getByTestId('upload-queue-chip');
    expect(chip.className).toMatch(/colorError/);
    expect(chip.getAttribute('aria-label')).toContain('AccessDenied');
    expect(chip.getAttribute('aria-label')).toContain('3 other files are on the way');
  });

  it('is hidden when health fails or returns fields it does not know', async () => {
    globalThis.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ type: 'x', title: 'down', status: 500, detail: 'down', instance: 'request:1' }), { status: 500, headers: { 'content-type': 'application/problem+json' } })),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const failing = render(
      <QueryClientProvider client={client}>
        <UploadQueueChip />
      </QueryClientProvider>,
    );
    await whenQueriesSettle(client);
    expect(failing.container.textContent).toBe('');
    failing.unmount();
    const odd = renderWith({ ok: true, version: '0.1.0', blob_store: { configured: true, outbox: {} } });
    await whenQueriesSettle(odd.client);
    expect(odd.container.textContent).not.toContain('undefined');
    expect(odd.container.textContent).toBe('');
  });

  it('files set aside because their bytes no longer match count as stuck', async () => {
    renderWith(outbox({ pending: 1, failed: 1 }));
    expect(await screen.findByText('1 upload stuck')).toBeTruthy();
    expect(screen.getByLabelText(/set aside \(blob-outbox\/failed\)/)).toBeTruthy();
  });
  it('is a labelled button inside a polite live region (changes are announced; tap or Enter shows the details)', async () => {
    renderWith(outbox({ pending: 2, bytes: 20, online: true, in_flight: 1 }));
    const chip = await screen.findByRole('button', { name: /^Sending 2 files to storage\./ });
    expect(chip.getAttribute('data-testid')).toBe('upload-queue-chip');
    expect(chip.closest('[role="status"]')?.getAttribute('aria-live')).toBe('polite');
  });

  it('never says "Sending" while the queue is paused', async () => {
    renderWith(outbox({ pending: 3, bytes: 30, online: true, next_attempt: '2026-12-24T09:05:00.000Z' }));
    expect(await screen.findByText('3 files waiting: storage unreachable')).toBeTruthy();
    expect(screen.getByTestId('upload-queue-chip').getAttribute('data-tone')).toBe('offline');
  });

  it('when nothing is moving and every waiting file is backing off: "waiting to retry" (warning)', async () => {
    renderWith(outbox({ pending: 4, bytes: 40, online: true, in_flight: 0, retrying: 4 }));
    expect(await screen.findByText('4 files waiting to retry')).toBeTruthy();
    const chip = screen.getByTestId('upload-queue-chip');
    expect(chip.getAttribute('data-tone')).toBe('retrying');
    expect(chip.className).toMatch(/colorWarning/);
  });
});
