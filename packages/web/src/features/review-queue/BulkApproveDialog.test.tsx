import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ulid } from 'ulid';
import { BulkApproveDialog } from './BulkApproveDialog';
import { DEFAULT_FILTER } from './use-review-queue-filter-store';
import { newRequestId } from '../../api/types';

/**
 * Story 7.5 Task 12 — BulkApproveDialog tests.
 *
 * Covers AC4, AC11, AC12, AC14 plus the Story 7.5 review patches:
 *  - P-WEB-1: retry mints a fresh `bulk_request_id` after failure.
 *  - P-WEB-5: unmounting the dialog mid-flight skips cache invalidation.
 *
 * Network is mocked at the `fetch` level via `vi.stubGlobal` — the API
 * surface (`bulkApproveStagedWrites`) goes through `apiPost` which calls
 * `fetch(path, init)` per `packages/web/src/api/client.ts`.
 */

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-request-id': newRequestId() },
  });
}

function problemResponse(status: number, problem: Record<string, unknown>): Response {
  return new Response(JSON.stringify(problem), {
    status,
    headers: {
      'content-type': 'application/problem+json',
      'x-request-id': newRequestId(),
    },
  });
}

function makeIds(n: number): Set<string> {
  return new Set(Array.from({ length: n }, () => ulid()));
}

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
  return { client, Wrapper };
}

function successResponse(total: number) {
  return {
    bulk_request_id: ulid(),
    total,
    succeeded: total,
    failed: 0,
    skipped_terminal: 0,
    chunks: 1,
    per_item: [],
  };
}

describe('BulkApproveDialog (Story 7.5 Task 12)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('submits empty reasoning as "approved in bulk"', async () => {
    fetchSpy.mockImplementation(() => Promise.resolve(jsonResponse(successResponse(3))));
    const selectedIds = makeIds(3);
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={onClose}
          onSuccess={onSuccess}
          selectedIds={selectedIds}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Approve 3$/ }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const body = JSON.parse(
      (fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string,
    ) as Record<string, unknown>;
    expect(body.human_reasoning).toBe('approved in bulk');
  });

  it('submits typed reasoning as-is (trimmed)', async () => {
    fetchSpy.mockImplementation(() => Promise.resolve(jsonResponse(successResponse(2))));
    const selectedIds = makeIds(2);
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={selectedIds}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/i), {
      target: { value: '  verified all 50  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Approve 2$/ }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const body = JSON.parse(
      (fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string,
    ) as Record<string, unknown>;
    expect(body.human_reasoning).toBe('verified all 50');
  });

  it('shows LinearProgress while mutation pending; absent at rest', async () => {
    // Manually-controlled promise so we can observe the "pending" state.
    let resolveFetch: (r: Response) => void = () => undefined;
    const pending = new Promise<Response>((r) => {
      resolveFetch = r;
    });
    fetchSpy.mockImplementation(() => pending);

    const selectedIds = makeIds(2);
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={selectedIds}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    // At rest: no LinearProgress.
    expect(screen.queryByLabelText(/bulk approve in progress/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Approve 2$/ }));

    await waitFor(() =>
      expect(screen.getByLabelText(/bulk approve in progress/i)).toBeInTheDocument(),
    );

    // Resolve so the test cleans up properly.
    resolveFetch(jsonResponse(successResponse(2)));
    await waitFor(() =>
      expect(screen.queryByLabelText(/bulk approve in progress/i)).toBeNull(),
    );
  });

  it('on 5xx error renders ProblemDetailsDisplay, dialog stays open, "Try again" appears', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        problemResponse(500, {
          type: 'https://ancestry-manager.dev/errors/internal',
          title: 'Internal server error',
          status: 500,
          detail: 'something broke',
          instance: 'request:01HX',
        }),
      ),
    );
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    const selectedIds = makeIds(2);
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={onClose}
          onSuccess={onSuccess}
          selectedIds={selectedIds}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Approve 2$/ }));

    await waitFor(() =>
      expect(screen.getByText(/Internal server error/i)).toBeInTheDocument(),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    // Try again surfaced.
    expect(screen.getByRole('button', { name: /Try again/i })).toBeInTheDocument();
    // Dialog still rendered (still open).
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('on success calls onSuccess + onClose', async () => {
    const response = successResponse(2);
    fetchSpy.mockImplementation(() => Promise.resolve(jsonResponse(response)));
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    const selectedIds = makeIds(2);
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={onClose}
          onSuccess={onSuccess}
          selectedIds={selectedIds}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Approve 2$/ }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(onSuccess.mock.calls[0]?.[0]).toMatchObject({ total: 2, succeeded: 2 });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('spot-check alert hidden at count = 49', () => {
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={makeIds(49)}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    expect(screen.queryByText(/Spot-check 30 first/i)).toBeNull();
  });

  it('spot-check alert visible at count = 50', () => {
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={makeIds(50)}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    expect(screen.getByText(/Spot-check 30 first/i)).toBeInTheDocument();
  });

  it('Dismiss removes the spot-check alert', () => {
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={makeIds(60)}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    expect(screen.getByText(/Spot-check 30 first/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Dismiss/i }));
    expect(screen.queryByText(/Spot-check 30 first/i)).toBeNull();
  });

  it('opening SpotCheckModal from the alert does NOT close the parent dialog', async () => {
    // SpotCheckModal will fire its own list_staged_writes — return empty.
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ rows: [], total: 0 })),
    );
    const onClose = vi.fn();
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={onClose}
          onSuccess={() => undefined}
          selectedIds={makeIds(60)}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    // Open the spot-check modal from the alert.
    fireEvent.click(screen.getByRole('button', { name: /^Spot-check 30$/ }));
    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: /Spot-check sample/i })).toBeInTheDocument(),
    );
    // Parent dialog is marked aria-hidden by MUI's focus-trap when the
    // nested SpotCheckModal opens, so the standard `getByRole` query (which
    // respects accessibility) would hide it. Use `{ hidden: true }` to
    // confirm the parent's Approve button is STILL in the DOM (i.e. the
    // parent dialog did NOT unmount).
    expect(
      screen.getByRole('button', { name: /Approve 60/, hidden: true }),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('P-WEB-1: after a failure, retry mints a FRESH bulk_request_id', async () => {
    fetchSpy
      .mockImplementationOnce(() =>
        Promise.resolve(
          problemResponse(500, {
            type: 'https://ancestry-manager.dev/errors/internal',
            title: 'Internal',
            status: 500,
            detail: 'fail',
            instance: 'request:01HX',
          }),
        ),
      )
      .mockImplementationOnce(() => Promise.resolve(jsonResponse(successResponse(2))));

    const selectedIds = makeIds(2);
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={selectedIds}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Approve 2$/ }));
    await waitFor(() => expect(screen.getByText(/Internal/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Try again/i }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));

    const body1 = JSON.parse(
      (fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string,
    ) as Record<string, unknown>;
    const body2 = JSON.parse(
      (fetchSpy.mock.calls[1]?.[1] as RequestInit).body as string,
    ) as Record<string, unknown>;
    expect(typeof body1.bulk_request_id).toBe('string');
    expect(typeof body2.bulk_request_id).toBe('string');
    expect(body1.bulk_request_id).not.toBe(body2.bulk_request_id);
  });

  it('P-WEB-5: unmounting mid-flight skips cache invalidation (mountedRef guard)', async () => {
    // Manually-controlled promise — we'll unmount BEFORE resolving.
    let resolveFetch: (r: Response) => void = () => undefined;
    const pending = new Promise<Response>((r) => {
      resolveFetch = r;
    });
    fetchSpy.mockImplementation(() => pending);

    const { client, Wrapper } = harness();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    const selectedIds = makeIds(2);
    const { unmount } = render(
      <Wrapper>
        <BulkApproveDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={selectedIds}
          filter={DEFAULT_FILTER}
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Approve 2$/ }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    // Unmount before the response lands.
    unmount();

    // Now resolve. onSuccess should bail at the mountedRef.current check.
    resolveFetch(jsonResponse(successResponse(2)));

    // Give the microtask queue a beat to drain.
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    expect(invalidateSpy).not.toHaveBeenCalled();
  });
});
