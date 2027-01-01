import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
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
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
    fireEvent.keyDown(window, { key: 'a' });
    // No dialog with that title should appear.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"s" with any total > 0 opens SpotCheckModal regardless of selection', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
    fireEvent.keyDown(window, { key: 's' });
    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: /Spot-check sample/i })).toBeTruthy(),
    );
  });

  it('shortcut is inert when focus is in a TEXTAREA', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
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

  // Story 35.9 (review #8) — the shortcuts leave an open dialog alone.
  const selectRow = () =>
    fireEvent.click(screen.getByRole('checkbox', { name: /select staged write 01HX73REQ00000000000000ROW1/ }));

  it('with Bulk approve open, "r" and "s" open nothing on top (focus on a dialog button, or on the page)', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
    selectRow();
    fireEvent.keyDown(window, { key: 'a' });
    const dialog = await screen.findByRole('dialog', { name: /Approve 1 staged write/i });
    const button = dialog.querySelector('button')!;
    fireEvent.keyDown(button, { key: 'r' });
    fireEvent.keyDown(button, { key: 's' });
    fireEvent.keyDown(window, { key: 'r' });
    fireEvent.keyDown(window, { key: 's' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByRole('dialog', { name: /Reject 1 staged write/i })).toBeNull();
    expect(screen.queryByRole('dialog', { name: /Spot-check sample/i })).toBeNull();
  });

  it('with Bulk reject open, "a" and "s" open nothing on top', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
    selectRow();
    fireEvent.keyDown(window, { key: 'r' });
    await screen.findByRole('dialog', { name: /Reject 1 staged write/i });
    fireEvent.keyDown(window, { key: 'a' });
    fireEvent.keyDown(window, { key: 's' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('with the spot check open, "a" and "r" open nothing on top', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
    selectRow();
    fireEvent.keyDown(window, { key: 's' });
    await screen.findByRole('dialog', { name: /Spot-check sample/i });
    fireEvent.keyDown(window, { key: 'a' });
    fireEvent.keyDown(window, { key: 'r' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('is inert while focus is inside any other dialog', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
    selectRow();
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog');
    const b = document.createElement('button');
    other.appendChild(b);
    document.body.appendChild(other);
    fireEvent.keyDown(b, { key: 'a' });
    document.body.removeChild(other);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('review 35.9: with the failures drawer open, "a" and "r" open nothing (focus on the page or in the drawer)', async () => {
    const rows = (globalThis.fetch as unknown as () => Promise<Response>)();
    const listBody = await (await rows).json();
    globalThis.fetch = vi.fn((url: string) =>
      Promise.resolve(
        jsonResponse(
          String(url).includes('/api/bulk_approve_staged_writes')
            ? {
                bulk_request_id: '01HX73BULK000000000000000A1',
                total: 1,
                succeeded: 0,
                failed: 1,
                skipped_terminal: 0,
                chunks: 1,
                per_item: [{ staged_request_id: '01HX73REQ00000000000000ROW1', status: 'failed', problem: { title: 'Conflict', detail: 'Keller record changed' } }],
              }
            : listBody,
        ),
      ),
    ) as unknown as typeof fetch;
    renderView();
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
    selectRow();
    fireEvent.keyDown(window, { key: 'a' });
    const dialog = await screen.findByRole('dialog', { name: /Approve 1 staged write/i });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve 1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'View failures' }));
    const close = await screen.findByRole('button', { name: 'close failures drawer' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Approve 1 staged write/i })).toBeNull());
    // the page behind the drawer is aria-hidden; select the row again there (the bulk call cleared it)
    fireEvent.click(screen.getByRole('checkbox', { name: /select staged write 01HX73REQ00000000000000ROW1/, hidden: true }));
    fireEvent.keyDown(window, { key: 'a' });
    fireEvent.keyDown(close, { key: 'r' });
    expect(screen.queryByRole('dialog', { name: /Approve|Reject/i, hidden: true })).toBeNull();
  });

  it('review 35.9 (as designed, review 29.7): letters still work from a focused row checkbox; only space is the checkbox\'s', async () => {
    renderView();
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
    selectRow();
    const box = screen.getByRole('checkbox', { name: /select staged write 01HX73REQ00000000000000ROW1/ });
    box.focus();
    fireEvent.keyDown(box, { key: 'a' });
    expect(await screen.findByRole('dialog', { name: /Approve 1 staged write/i })).toBeTruthy();
  });
});
