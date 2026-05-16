import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router';
import { InboxView } from './InboxView';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';

/**
 * Story 6.1 — InboxView smoke tests. The drop event is simulated by
 * dispatching a native `DragEvent`-like object with a hand-rolled
 * `dataTransfer` carrying a single file.
 */

function jsonResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HXINBOX0000000000000000A',
      ...headers,
    },
  });
}

function renderView() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <ThemeProvider theme={theme}>
          <InboxView />
        </ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function makeDropEvent(files: File[]): {
  preventDefault: () => void;
  dataTransfer: {
    files: FileList;
    items: DataTransferItemList;
  };
} {
  // jsdom doesn't include FileList; use the files array typed as FileList.
  const fakeFiles = Object.assign(files.slice(), {
    item: (i: number) => files[i] ?? null,
  }) as unknown as FileList;
  // Empty items list — the view will fall back to dataTransfer.files.
  const fakeItems = Object.assign([], {
    length: 0,
  }) as unknown as DataTransferItemList;
  return {
    preventDefault: () => {},
    dataTransfer: { files: fakeFiles, items: fakeItems },
  };
}

describe('InboxView (Story 6.1)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the empty state and accepts focus on the page', () => {
    renderView();
    expect(screen.getByText(/Drop a folder of photos, scans, or PDFs here/i)).toBeTruthy();
    expect(
      screen.getByText(/Each file becomes a Source stub awaiting review/i),
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: /inbox drop zone/i })).toBeTruthy();
  });

  it('drops a file → uploads → stages → renders a staged-row PendingReviewChip', async () => {
    // Two-stage success: upload first, then create_source.
    fetchSpy
      .mockResolvedValueOnce(
        jsonResponse({
          image_local_path: 'attachments/img/01ABCDEF0123-photo.png',
          bytes_written: 8,
          content_type: 'image/png',
          suggested_create_source_request_id: '01HXSTAGE0000000000000000A',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ request_id: '01HXSTAGE0000000000000000A', status: 'staged' }),
      );

    renderView();

    const file = new File([new Uint8Array(8)], 'photo.png', { type: 'image/png' });
    const dropZone = screen.getByRole('region', { name: /inbox drop zone/i });
    fireEvent.drop(dropZone, makeDropEvent([file]));

    // Wait for the two-step pipeline to settle.
    await waitFor(() => {
      expect(screen.getByText(/Staged/i)).toBeTruthy();
    });

    // The two fetch calls fired in order: upload first, then create_source.
    const calls = fetchSpy.mock.calls;
    expect(calls.length).toBe(2);
    expect(String(calls[0]?.[0])).toContain('/api/upload_attachment');
    expect(String(calls[1]?.[0])).toContain('/api/create_source');
  });

  it('P13 review patch: drops a file → upload fails → click Retry → succeeds → row becomes staged', async () => {
    // First upload rejects (415); second upload succeeds; create_source
    // succeeds. After clicking Retry, the row transitions failed → queued
    // → uploading → staging → staged.
    let uploadCalls = 0;
    fetchSpy.mockImplementation((url) => {
      const u = String(url);
      if (u.includes('/api/upload_attachment')) {
        uploadCalls += 1;
        if (uploadCalls === 1) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                type: 'https://ancestry-manager.dev/errors/validation',
                title: 'Unsupported media type',
                status: 415,
                detail: 'rejected',
                instance: 'request:01HXFAIL000000000000000000',
              }),
              {
                status: 415,
                headers: {
                  'content-type': 'application/problem+json',
                  'x-request-id': '01HXFAIL000000000000000000',
                },
              },
            ),
          );
        }
        return Promise.resolve(
          jsonResponse({
            image_local_path: 'attachments/img/retry-success.png',
            bytes_written: 8,
            content_type: 'image/png',
            suggested_create_source_request_id: '01HXSTAGE0000000000000000A',
          }),
        );
      }
      return Promise.resolve(
        jsonResponse({
          request_id: '01HXSTAGE0000000000000000A',
          status: 'staged',
          target_entity: 'S-01HX00000000000000000000A',
        }),
      );
    });

    renderView();
    const file = new File([new Uint8Array(8)], 'flaky.png', { type: 'image/png' });
    const dropZone = screen.getByRole('region', { name: /inbox drop zone/i });
    fireEvent.drop(dropZone, makeDropEvent([file]));

    // Wait for the failed state.
    await waitFor(() => {
      expect(screen.getByText(/Failed/i)).toBeTruthy();
    });
    expect(uploadCalls).toBe(1);

    // Click Retry.
    fireEvent.click(screen.getByRole('button', { name: /retry upload of flaky.png/i }));

    // Wait for the staged state.
    await waitFor(() => {
      expect(screen.getByText(/Staged/i)).toBeTruthy();
    });
    // Exactly two upload calls total (one failed + one retry success) and
    // one create_source call.
    expect(uploadCalls).toBe(2);
    expect(
      fetchSpy.mock.calls.filter((c) => String(c[0]).includes('/api/create_source'))
        .length,
    ).toBe(1);
  });

  it('Story 6.3: after a staged item arrives, selecting it reveals the bulk-tag toolbar', async () => {
    fetchSpy
      .mockResolvedValueOnce(
        jsonResponse({
          image_local_path: 'attachments/img/x.jpg',
          bytes_written: 4,
          content_type: 'image/jpeg',
          suggested_create_source_request_id: '01HXSTAGE0000000000000000A',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          request_id: '01HXREQ000000000000000000000',
          status: 'staged',
          target_entity: 'S-01HX00000000000000000000000',
        }),
      );

    renderView();

    const file = new File([new Uint8Array(4)], 'photo.jpg', { type: 'image/jpeg' });
    const dropZone = screen.getByRole('region', { name: /inbox drop zone/i });
    fireEvent.drop(dropZone, makeDropEvent([file]));

    // Wait for the staged state to settle.
    await waitFor(() => {
      expect(screen.getByText(/Staged/i)).toBeTruthy();
    });

    // The staged row's checkbox should now be available.
    const checkbox = screen.getByRole('checkbox', { name: /photo\.jpg/i });
    expect(checkbox).toBeTruthy();
    expect((checkbox as HTMLInputElement).checked).toBe(false);

    fireEvent.click(checkbox);

    // Toolbar should now appear above the staged list.
    await waitFor(() => {
      expect(screen.getByRole('toolbar', { name: /inbox bulk actions/i })).toBeTruthy();
    });
    expect(screen.getByText(/1 selected/)).toBeTruthy();
  });

  // Helper for the bulk-apply tests below: returns the X-Request-ID header
  // sent on a request. The client puts it on either Request or init.headers.
  function readReqIdHeader(init: unknown): string | null {
    const h = (init as { headers?: HeadersInit }).headers;
    if (h instanceof Headers) return h.get('x-request-id');
    if (Array.isArray(h)) {
      const found = h.find(([k]) => k.toLowerCase() === 'x-request-id');
      return found ? found[1] : null;
    }
    if (h && typeof h === 'object') {
      const rec = h as Record<string, string>;
      return rec['x-request-id'] ?? rec['X-Request-ID'] ?? null;
    }
    return null;
  }

  // Helper: mock that stages N items and returns a per-row request_id so
  // each row in the queue carries a distinct `requestId`. Use this when the
  // test needs to issue a bulk-tag operation against multiple staged items.
  function mockTwoStagedItems(
    onUpdate?: (body: Record<string, unknown>) => Response,
  ): void {
    let uploadCounter = 0;
    let createCounter = 0;
    fetchSpy.mockImplementation((url, init) => {
      const u = String(url);
      if (u.includes('/api/upload_attachment')) {
        uploadCounter += 1;
        const stagedReqId = `01HXSTAGE0000000000000000${String(uploadCounter).padStart(2, '0')}`.slice(-26);
        return Promise.resolve(
          jsonResponse({
            image_local_path: `attachments/img/p${uploadCounter}.jpg`,
            bytes_written: 4,
            content_type: 'image/jpeg',
            suggested_create_source_request_id: stagedReqId,
          }),
        );
      }
      if (u.includes('/api/create_source')) {
        createCounter += 1;
        // The queue passes the staged_request_id as the X-Request-ID header
        // so the server echoes it back as data.request_id. Mirror that.
        const reqId = readReqIdHeader(init) ?? `01HXSTAGE0000000000000000${String(createCounter).padStart(2, '0')}`.slice(-26);
        return Promise.resolve(
          jsonResponse(
            {
              request_id: reqId,
              status: 'staged',
              target_entity: `S-${reqId.slice(-4)}`,
            },
            { 'x-request-id': reqId },
          ),
        );
      }
      if (u.includes('/api/update_staged_payload')) {
        const body = JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>;
        if (onUpdate) return Promise.resolve(onUpdate(body));
        return Promise.resolve(jsonResponse({ status: 'updated', batch_id: body['_batch_id'] }));
      }
      throw new Error(`unexpected fetch: ${u}`);
    });
  }

  it('Story 6.3 P6 review patch: bulk Apply fires N parallel calls all sharing one _batch_id', async () => {
    // Two staged rows, then a bulk-apply: the test asserts the SPA dispatches
    // 2 parallel calls to update_staged_payload, all with the SAME _batch_id
    // and DIFFERENT staged_request_ids. The bug class this guards against:
    // a regression where each per-item call allocates a fresh batch id, which
    // would defeat the review-queue grouping that Story 7.3 builds on.
    mockTwoStagedItems();

    renderView();
    const fileA = new File([new Uint8Array(4)], 'a.jpg', { type: 'image/jpeg' });
    const fileB = new File([new Uint8Array(4)], 'b.jpg', { type: 'image/jpeg' });
    const dropZone = screen.getByRole('region', { name: /inbox drop zone/i });
    fireEvent.drop(dropZone, makeDropEvent([fileA, fileB]));

    await waitFor(() => {
      // Both rows reach the staged state.
      expect(screen.getAllByText(/Staged/i).length).toBeGreaterThanOrEqual(2);
    });

    // Select both rows.
    fireEvent.click(screen.getByRole('checkbox', { name: /a\.jpg/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /b\.jpg/i }));

    // Apply a tag via the bulk toolbar. Open the "Add tag…" popover, type
    // into the input, press Enter to queue the addition, then Escape to
    // close the popover (otherwise the rest of the page is aria-hidden
    // by MUI's Modal and findByRole can't see Apply), then click Apply.
    fireEvent.click(screen.getByRole('button', { name: /add tag/i }));
    const tagInput = await screen.findByPlaceholderText(/place:cologne/i);
    fireEvent.change(tagInput, { target: { value: 'parallel-test' } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });
    fireEvent.keyDown(tagInput, { key: 'Escape' });
    const applyBtn = await screen.findByRole('button', { name: /^Apply$/i });
    fireEvent.click(applyBtn);

    await waitFor(() => {
      const updates = fetchSpy.mock.calls.filter((c) =>
        String(c[0]).includes('/api/update_staged_payload'),
      );
      expect(updates.length).toBe(2);
    });

    const updates = fetchSpy.mock.calls.filter((c) =>
      String(c[0]).includes('/api/update_staged_payload'),
    );
    const bodies = updates.map((c) => JSON.parse(String((c[1] as RequestInit).body)));
    // All calls share one _batch_id.
    const batchIds = new Set(bodies.map((b) => b._batch_id));
    expect(batchIds.size).toBe(1);
    expect(bodies[0]._batch_id).toBeTruthy();
    // But each call targets a different staged_request_id.
    const stagedIds = new Set(bodies.map((b) => b.staged_request_id));
    expect(stagedIds.size).toBe(2);
  });

  it('Story 6.3 P7 review patch: per-item bulk-apply failure renders an error chip; the rest of the batch succeeds', async () => {
    // Two rows; the bulk-apply succeeds for one and fails for the other.
    // The failing row keeps its `staged` status (the create succeeded) but
    // also displays a "Tag apply failed: …" chip. The successful row gets
    // the new tag chip.
    let updateCount = 0;
    mockTwoStagedItems((body) => {
      updateCount += 1;
      // Fail the second call only — order is deterministic because the SPA
      // walks `selectedItems` in display order (same order as drop).
      if (updateCount === 2) {
        return new Response(
          JSON.stringify({
            type: 'https://ancestry-manager.dev/errors/conflict',
            title: 'Staged write is in a terminal state',
            status: 409,
            detail: 'cannot modify approved staged write',
          }),
          {
            status: 409,
            headers: {
              'content-type': 'application/problem+json',
              'x-request-id': '01HXBULKFAIL000000000000ZZ',
            },
          },
        );
      }
      return new Response(
        JSON.stringify({ status: 'updated', batch_id: body['_batch_id'] }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-request-id': '01HXBULKOK0000000000000000',
          },
        },
      );
    });

    renderView();
    const fileA = new File([new Uint8Array(4)], 'a.jpg', { type: 'image/jpeg' });
    const fileB = new File([new Uint8Array(4)], 'b.jpg', { type: 'image/jpeg' });
    const dropZone = screen.getByRole('region', { name: /inbox drop zone/i });
    fireEvent.drop(dropZone, makeDropEvent([fileA, fileB]));

    await waitFor(() => {
      expect(screen.getAllByText(/Staged/i).length).toBeGreaterThanOrEqual(2);
    });

    fireEvent.click(screen.getByRole('checkbox', { name: /a\.jpg/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /b\.jpg/i }));

    fireEvent.click(screen.getByRole('button', { name: /add tag/i }));
    const tagInput = await screen.findByPlaceholderText(/place:cologne/i);
    fireEvent.change(tagInput, { target: { value: 'mixed-result' } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });
    fireEvent.keyDown(tagInput, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: /^Apply$/i }));

    // The failing row's error chip should be visible.
    await waitFor(() => {
      expect(screen.getByText(/Tag apply failed/i)).toBeTruthy();
    });
    // The successful row got its tag chip.
    expect(screen.getAllByText('mixed-result').length).toBeGreaterThanOrEqual(1);
  });

  it('drops a file → upload fails with 415 → renders a failed-row with Retry button', async () => {
    // First fetch (upload) returns 415 — the queue must surface a failed row
    // and never proceed to the create_source step.
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/validation',
          title: 'Unsupported media type',
          status: 415,
          detail: 'content type not in allow-list',
          instance: 'request:01HXFAIL0000000000000000AB',
        }),
        {
          status: 415,
          headers: {
            'content-type': 'application/problem+json',
            'x-request-id': '01HXFAIL0000000000000000AB',
          },
        },
      ),
    );

    renderView();
    const file = new File([new Uint8Array(8)], 'manifest.json', { type: 'application/json' });
    const dropZone = screen.getByRole('region', { name: /inbox drop zone/i });
    fireEvent.drop(dropZone, makeDropEvent([file]));

    await waitFor(() => {
      expect(screen.getByText(/Failed/i)).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: /retry upload of manifest.json/i })).toBeTruthy();
    // The pipeline must NOT have called create_source after the failed upload.
    expect(fetchSpy.mock.calls.length).toBe(1);
  });
});
