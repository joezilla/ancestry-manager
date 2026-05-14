import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ulid } from 'ulid';
import { BulkRejectDialog } from './BulkRejectDialog';
import { newRequestId } from '../../api/types';

/**
 * Story 7.5 Task 13 — BulkRejectDialog tests.
 *
 * Covers AC5, AC11, AC12, AC14 plus P-WEB-1 (fresh bulk_request_id on
 * retry). Reasoning is REQUIRED for reject (the dialog IS the
 * confirmation per UX 9.7).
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

describe('BulkRejectDialog (Story 7.5 Task 13)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('Reject button is disabled until reasoning is typed', () => {
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkRejectDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={makeIds(3)}
        />
      </Wrapper>,
    );
    expect(screen.getByRole('button', { name: /^Reject 3$/ })).toBeDisabled();
  });

  it('whitespace-only reasoning leaves Reject disabled', () => {
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkRejectDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={makeIds(2)}
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/i), {
      target: { value: '   \n   ' },
    });
    expect(screen.getByRole('button', { name: /^Reject 2$/ })).toBeDisabled();
  });

  it('submits trimmed reasoning to bulk_reject_staged_writes', async () => {
    fetchSpy.mockImplementation(() => Promise.resolve(jsonResponse(successResponse(2))));
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkRejectDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={makeIds(2)}
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/i), {
      target: { value: '  duplicates of prior batch  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Reject 2$/ }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/bulk_reject_staged_writes');
    const body = JSON.parse(
      (fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string,
    ) as Record<string, unknown>;
    expect(body.human_reasoning).toBe('duplicates of prior batch');
  });

  it('on success the parent onSuccess + onClose callbacks fire', async () => {
    const response = successResponse(3);
    fetchSpy.mockImplementation(() => Promise.resolve(jsonResponse(response)));
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkRejectDialog
          open
          onClose={onClose}
          onSuccess={onSuccess}
          selectedIds={makeIds(3)}
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/i), {
      target: { value: 'no longer needed' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Reject 3$/ }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(onSuccess.mock.calls[0]?.[0]).toMatchObject({ total: 3, succeeded: 3 });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('on 5xx error: ProblemDetailsDisplay + Try again button visible, dialog stays open', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        problemResponse(503, {
          type: 'https://ancestry-manager.dev/errors/service-unavailable',
          title: 'Service unavailable',
          status: 503,
          detail: 'temporarily down',
          instance: 'request:01HX',
        }),
      ),
    );
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkRejectDialog
          open
          onClose={onClose}
          onSuccess={onSuccess}
          selectedIds={makeIds(2)}
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/i), {
      target: { value: 'spurious' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Reject 2$/ }));

    await waitFor(() =>
      expect(screen.getByText(/Service unavailable/i)).toBeInTheDocument(),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Try again/i })).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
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

    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BulkRejectDialog
          open
          onClose={() => undefined}
          onSuccess={() => undefined}
          selectedIds={makeIds(2)}
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/i), {
      target: { value: 'all incorrect' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Reject 2$/ }));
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
});
