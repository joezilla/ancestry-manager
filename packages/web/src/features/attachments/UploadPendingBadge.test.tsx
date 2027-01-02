import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UploadPendingBadge } from './UploadPendingBadge';
import { whenQueriesSettle } from '../../test-utils/queries';

/** Story 26.4b — "waiting to upload" while a file's sha256 is in the outbox. */

const QUEUED = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': '01J0000000000000000000000Q' } });

function mockServer(health: unknown, queue: unknown = { configured: true, queued: [{ sha256: QUEUED, size: 3 }] }) {
  const fetchMock = vi.fn((url: string) => Promise.resolve(json(url.includes('/api/blob_queue') ? queue : health)));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const renderBadges = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <div data-testid="queued">
          <UploadPendingBadge sha256={QUEUED} />
        </div>
        <div data-testid="other">
          <UploadPendingBadge sha256={OTHER} />
        </div>
      </QueryClientProvider>,
    ),
  };
};

const pendingHealth = { ok: true, version: 'x', blob_store: { configured: true, driver: 's3', outbox: { pending: 1, bytes: 3, failed: 0, online: false } } };

describe('UploadPendingBadge (Story 26.4b)', () => {
  it('shows only on the queued file, with an accessible label', async () => {
    mockServer(pendingHealth);
    renderBadges();
    const badge = await screen.findByRole('status', { name: 'Waiting to upload to file storage' });
    expect(screen.getByTestId('queued')).toContainElement(badge);
    expect(screen.getByTestId('other').querySelector('[data-testid="upload-pending-badge"]')).toBeNull();
  });

  it('never fetches the queue (and shows nothing) when health reports no pending uploads or no store', async () => {
    for (const health of [
      { ok: true, version: 'x', blob_store: { configured: false } },
      { ok: true, version: 'x', blob_store: { configured: true, driver: 'local' } },
      { ok: true, version: 'x', blob_store: { configured: true, driver: 's3', outbox: { pending: 0, bytes: 0, failed: 0, online: true } } },
    ]) {
      const fetchMock = mockServer(health);
      const { unmount, client } = renderBadges();
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      await whenQueriesSettle(client); // Story 35.15: health answered (was: a 20 ms sleep)
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/api/blob_queue'))).toBe(false);
      expect(screen.queryByTestId('upload-pending-badge')).toBeNull();
      unmount();
    }
  });

  it('a failing queue request hides the badges instead of showing an error', async () => {
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(url.includes('/api/blob_queue') ? new Response('boom', { status: 500, headers: { 'x-request-id': '01J0000000000000000000000Q' } }) : json(pendingHealth)),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const { client } = renderBadges();
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/api/blob_queue'))).toBe(true));
    await whenQueriesSettle(client); // Story 35.15: the failed queue request settled (was: a 20 ms sleep)
    expect(screen.queryByTestId('upload-pending-badge')).toBeNull();
  });

  it('renders nothing (and asks nothing) without a sha256', () => {
    const fetchMock = mockServer(pendingHealth);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <UploadPendingBadge sha256={undefined} />
      </QueryClientProvider>,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stops polling the queue once health reports no pending uploads', async () => {
    // Story 35.15 review — a clock the test can move past the 5 s poll interval (real time still flows for the waits).
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let pending = 1;
      const fetchMock = vi.fn((url: string) =>
        Promise.resolve(
          json(
            url.includes('/api/blob_queue')
              ? { configured: true, queued: pending ? [{ sha256: QUEUED, size: 3 }] : [] }
              : { ok: true, version: 'x', blob_store: { configured: true, driver: 's3', outbox: { pending, bytes: 3, failed: 0, online: true } } },
          ),
        ),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <UploadPendingBadge sha256={QUEUED} />
        </QueryClientProvider>,
      );
      await screen.findByTestId('upload-pending-badge');
      pending = 0;
      await qc.refetchQueries({ queryKey: ['health'] });
      await waitFor(() => expect(screen.queryByTestId('upload-pending-badge')).toBeNull());
      const queueCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('/api/blob_queue')).length;
      const before = queueCalls();
      expect(qc.getQueryCache().find({ queryKey: ['blob-queue'] })?.observers.every((o) => o.options.enabled === false)).toBe(true);
      // Story 35.15 — every observer is disabled (above), so nothing can poll: once the queries settle,
      // the count holds even after more than one poll interval (5 s) has passed.
      await whenQueriesSettle(qc);
      await act(() => vi.advanceTimersByTimeAsync(12_000));
      expect(queueCalls()).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});
