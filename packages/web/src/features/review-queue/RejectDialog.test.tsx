import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { RejectDialog } from './RejectDialog';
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

function harness({
  initialEntries = ['/review-queue/01HXSTAGED0000000000000000'],
}: { initialEntries?: string[] } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route
            path="/review-queue"
            element={
              <>
                <div>Review Queue</div>
                <LocationProbe />
              </>
            }
          />
          <Route path="/review-queue/:id" element={children} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { client, Wrapper };
}

const STAGED_ID = '01HXSTAGED0000000000000000';

describe('RejectDialog', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('Reject button is disabled when reasoning is empty', () => {
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <RejectDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );
    expect(screen.getByRole('button', { name: /^Reject$/ })).toBeDisabled();
  });

  it('Reject button is disabled when reasoning is whitespace-only', () => {
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <RejectDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/), { target: { value: '   \n  ' } });
    expect(screen.getByRole('button', { name: /^Reject$/ })).toBeDisabled();
  });

  it('submits reasoning and rejection_request_id, then navigates on success', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ request_id: newRequestId(), status: 'rejected' })),
    );
    const { Wrapper } = harness({
      initialEntries: ['/review-queue/01HXSTAGED0000000000000000?status=proposed'],
    });
    render(
      <Wrapper>
        <RejectDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
          returnSearch="?status=proposed"
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/), {
      target: { value: 'this contradicts the gravestone' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Reject$/ }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.staged_request_id).toBe(STAGED_ID);
    expect(body.human_reasoning).toBe('this contradicts the gravestone');
    expect(typeof body.rejection_request_id).toBe('string');

    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/review-queue?status=proposed'),
    );
  });

  it('on Problem-Details error renders inline and stays open', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        problemResponse(400, {
          type: 'https://ancestry-manager.dev/errors/validation',
          title: 'Validation failed',
          status: 400,
          detail: 'whoops',
          instance: 'request:01HX',
        }),
      ),
    );
    const onClose = vi.fn();
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <RejectDialog
          open
          onClose={onClose}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/), { target: { value: 'because' } });
    fireEvent.click(screen.getByRole('button', { name: /^Reject$/ }));
    await waitFor(() => expect(screen.getByText('whoops')).toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
  });
});
