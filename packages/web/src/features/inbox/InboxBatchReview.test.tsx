import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InboxBatchReview } from './InboxBatchReview';

/** Story 26.4b — an inbox blob item's three writes are approved or rejected together. */

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': '01J0000000000000000000000Q' } });

function renderReview(onResolved = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <InboxBatchReview requestIds={['R-1', 'R-2', 'R-3']} fileName="scan.png" onResolved={onResolved} />
    </QueryClientProvider>,
  );
  return onResolved;
}

describe('InboxBatchReview (Story 26.4b)', () => {
  it('Approve sends all three request ids in one bulk approve, then resolves', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(json({ per_item: ['R-1', 'R-2', 'R-3'].map((id) => ({ staged_request_id: id, status: 'approved' })) })),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const onResolved = renderReview();
    fireEvent.click(screen.getByRole('button', { name: 'approve scan.png' }));
    await waitFor(() => expect(onResolved).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/api/bulk_approve_staged_writes');
    expect(JSON.parse(String(init.body))).toMatchObject({ staged_request_ids: ['R-1', 'R-2', 'R-3'] });
  });

  it('Reject uses bulk reject; a partial failure is shown and does not resolve', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        json({
          per_item: [
            { staged_request_id: 'R-1', status: 'rejected' },
            { staged_request_id: 'R-2', status: 'failed' },
            { staged_request_id: 'R-3', status: 'rejected' },
          ],
        }),
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const onResolved = renderReview();
    fireEvent.click(screen.getByRole('button', { name: 'reject scan.png' }));
    expect((await screen.findAllByText(/1 of 3 changes could not be rejected/)).length).toBeGreaterThan(0);
    expect(onResolved).not.toHaveBeenCalled();
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toContain('/api/bulk_reject_staged_writes');
  });

  it('Story 26.4b review: a change already resolved elsewhere counts as done; afterwards the buttons are gone', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(
        json({
          per_item: [
            { staged_request_id: 'R-1', status: 'approved' },
            { staged_request_id: 'R-2', status: 'skipped_terminal' },
            { staged_request_id: 'R-3', status: 'approved' },
          ],
        }),
      ),
    ) as unknown as typeof fetch;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <InboxBatchReview requestIds={['R-1', 'R-2', 'R-3']} fileName="scan.png" />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'approve scan.png' }));
    expect(await screen.findByText('Approved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'approve scan.png' })).toBeNull();
  });
});
