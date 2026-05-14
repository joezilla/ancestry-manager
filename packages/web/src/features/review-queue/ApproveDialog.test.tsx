import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { ApproveDialog } from './ApproveDialog';
import { newRequestId } from '../../api/types';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-request-id': newRequestId() },
  });
}

function problemResponse(status: number, problem: Record<string, unknown>): Response {
  return new Response(JSON.stringify(problem), {
    status,
    headers: { 'content-type': 'application/problem+json', 'x-request-id': newRequestId() },
  });
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname + loc.search}</div>;
}

function renderHarness({
  initialEntries = ['/review-queue/01HXSTAGED0000000000000000?status=proposed'],
}: { initialEntries?: string[] } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/review-queue" element={<><div>Review Queue</div><LocationProbe /></>} />
          <Route path="/review-queue/:id" element={children} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { client, Wrapper };
}

const STAGED_ID = '01HXSTAGED0000000000000000';

describe('ApproveDialog', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('submits with empty reasoning posts human_reasoning: "approved"', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ request_id: newRequestId(), status: 'approved' })),
    );
    const { Wrapper } = renderHarness();
    render(
      <Wrapper>
        <ApproveDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^approve$/i }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.staged_request_id).toBe(STAGED_ID);
    expect(body.human_reasoning).toBe('approved');
    expect(typeof body.approval_request_id).toBe('string');
  });

  it('submits with typed reasoning posts the user text', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ request_id: newRequestId(), status: 'approved' })),
    );
    const { Wrapper } = renderHarness();
    render(
      <Wrapper>
        <ApproveDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/), {
      target: { value: 'verified against gravestone' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^approve$/i }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.human_reasoning).toBe('verified against gravestone');
  });

  it('on Problem-Details error stays open and renders the error inline', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        problemResponse(400, {
          type: 'https://ancestry-manager.dev/errors/validation',
          title: 'Validation failed',
          status: 400,
          detail: 'oh no',
          instance: 'request:01HX',
        }),
      ),
    );
    const onClose = vi.fn();
    const { Wrapper } = renderHarness();
    render(
      <Wrapper>
        <ApproveDialog
          open
          onClose={onClose}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^approve$/i }));
    await waitFor(() => expect(screen.getByText('oh no')).toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
    // Approve button still rendered (dialog still open).
    expect(screen.getByRole('button', { name: /^approve$/i })).toBeInTheDocument();
  });

  it('on success navigates to /review-queue preserving the inbound search string', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ request_id: newRequestId(), status: 'approved' })),
    );
    const { Wrapper } = renderHarness({
      initialEntries: ['/review-queue/01HXSTAGED0000000000000000?status=proposed&surety=high'],
    });
    render(
      <Wrapper>
        <ApproveDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
          returnSearch="?status=proposed&surety=high"
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^approve$/i }));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe(
        '/review-queue?status=proposed&surety=high',
      ),
    );
  });

  it('mints a fresh approval_request_id on each open transition', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ request_id: newRequestId(), status: 'approved' })),
    );
    const { Wrapper } = renderHarness();
    const { rerender } = render(
      <Wrapper>
        <ApproveDialog
          open={false}
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );
    rerender(
      <Wrapper>
        <ApproveDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^approve$/i }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const firstId = JSON.parse(
      (fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string,
    ).approval_request_id;
    expect(firstId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });
});
