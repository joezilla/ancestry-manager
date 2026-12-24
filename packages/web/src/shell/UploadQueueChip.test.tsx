/**
 * Story 26.3 — the header chip for files waiting to upload to the blob store.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UploadQueueChip } from './UploadQueueChip';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': '01HXCHIP00TEST000000000000' } });
}

function renderWith(health: unknown) {
  globalThis.fetch = vi.fn().mockImplementation((url: string) => Promise.resolve(url === '/api/health' ? json(health) : json({})));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <UploadQueueChip />
    </QueryClientProvider>,
  );
}

const outbox = (o: Record<string, unknown>) => ({ ok: true, version: '0.1.0', blob_store: { configured: true, driver: 's3', outbox: { pending: 0, bytes: 0, failed: 0, online: true, ...o } } });

describe('UploadQueueChip (Story 26.3)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is hidden when nothing is queued, or no blob store is configured', async () => {
    const { container, unmount } = renderWith(outbox({}));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe('');
    unmount();
    const none = renderWith({ ok: true, version: '0.1.0', blob_store: { configured: false } });
    await new Promise((r) => setTimeout(r, 20));
    expect(none.container.textContent).toBe('');
  });

  it('shows how many uploads wait, and says when storage is offline', async () => {
    renderWith(outbox({ pending: 3, bytes: 1200, online: false, oldest: '2026-12-24T09:00:00.000Z', last_error: 'blob store put failed (ECONNREFUSED)' }));
    const chip = await screen.findByText('3 uploads waiting');
    expect(chip).toBeTruthy();
    const labelled = screen.getByLabelText(/3 uploads waiting\. Offline: files upload when file storage is reachable again\./);
    expect(labelled.getAttribute('aria-label')).toContain('ECONNREFUSED');
  });

  it('shows refused uploads as failed', async () => {
    renderWith(outbox({ pending: 1, failed: 1 }));
    expect(await screen.findByText('1 upload failed, 1 waiting')).toBeTruthy();
    expect(screen.getByLabelText(/kept aside/)).toBeTruthy();
  });
});
