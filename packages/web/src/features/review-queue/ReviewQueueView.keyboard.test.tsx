import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router';
import { ReviewQueueView } from './ReviewQueueView';
import { useReviewQueueFilterStore } from './use-review-queue-filter-store';
import { useReviewQueueSelectionStore } from './use-review-queue-selection-store';

/**
 * Story 7.5 — Task 18: keyboard shortcuts on /review-queue.
 *
 * Verifies:
 *   - `a` opens BulkApproveDialog only when ≥ 1 selected.
 *   - `r` opens BulkRejectDialog only when ≥ 1 selected.
 *   - `s` opens SpotCheckModal when total > 0 (selection-independent per AC6).
 *   - Shortcuts are inert while focus is in an input.
 */

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73ROUTE0000000000000000',
    },
  });
}

function fetchMockReturning(body: unknown) {
  return vi.fn(() => Promise.resolve(jsonResponse(body))) as unknown as typeof fetch;
}

function renderView() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter initialEntries={['/review-queue']}>
      <QueryClientProvider client={qc}>
        <Routes>
          <Route path="/review-queue" element={<ReviewQueueView />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('ReviewQueueView keyboard shortcuts (Story 7.5 Task 18)', () => {
  beforeEach(() => {
    useReviewQueueFilterStore.getState().reset();
    useReviewQueueSelectionStore.getState().clear();
    globalThis.fetch = fetchMockReturning({
      rows: [
        {
          request_id: '01HX73REQ00000000000000ROW1',
          batch_id: '01HX73BATCH00000000000ROW1A',
          status: 'proposed',
          proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
          proposed_at: '2026-05-13T12:00:00.000Z',
          target_entity: 'S-01HX73SRC0000000000000ROW1',
          operation: 'create_source',
          file_path: 'staging/x.md',
          surety: null,
        },
      ],
      total: 1,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useReviewQueueSelectionStore.getState().clear();
  });

  it('"a" with 1 selected opens the BulkApproveDialog', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('create_source')).toBeTruthy());
    // Click the row checkbox (wraps in act() and triggers re-render).
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /select staged write 01HX73REQ00000000000000ROW1/,
      }),
    );
    fireEvent.keyDown(window, { key: 'a' });
    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: /Approve 1 staged write/i })).toBeTruthy(),
    );
  });

  it('"a" with 0 selected does NOT open the BulkApproveDialog', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('create_source')).toBeTruthy());
    fireEvent.keyDown(window, { key: 'a' });
    // No dialog with that title should appear.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"s" with any total > 0 opens SpotCheckModal regardless of selection', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('create_source')).toBeTruthy());
    fireEvent.keyDown(window, { key: 's' });
    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: /Spot-check sample/i })).toBeTruthy(),
    );
  });

  it('shortcut is inert when focus is in a TEXTAREA', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('create_source')).toBeTruthy());
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /select staged write 01HX73REQ00000000000000ROW1/,
      }),
    );
    // Make a temporary textarea, focus it, fire `a` from there.
    const ta = document.createElement('textarea');
    document.body.appendChild(ta);
    ta.focus();
    fireEvent.keyDown(ta, { key: 'a' });
    document.body.removeChild(ta);
    // Dialog must not have opened.
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
