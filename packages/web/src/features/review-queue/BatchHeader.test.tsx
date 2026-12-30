import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { BatchHeader } from './BatchHeader';
import { newRequestId } from '../../api/types';

/**
 * Story 7.5 Task 15 — BatchHeader tests.
 *
 * Covers AC15 plus review patches:
 *  - P-WEB-4: error states for missing batch + counts unavailable
 *  - P-WEB-12: queryKey includes batchId (re-fetch on change)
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

const BATCH_ID = '01HXBATCH00000000000000000A';
const BATCH_ID_B = '01HXBATCH00000000000000000B';

function batchRow(overrides: Partial<{
  batch_id: string;
  description: string | null;
  started_by_agent: string;
  started_at: string;
  finished_at: string | null;
  total_writes: number;
}> = {}) {
  return {
    batch_id: BATCH_ID,
    description: 'research batch v1',
    started_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
    started_at: '2026-05-13T10:00:00.000Z',
    finished_at: null,
    total_writes: 50,
    ...overrides,
  };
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

function mockBatchAndCounts(
  fetchSpy: ReturnType<typeof vi.fn>,
  opts: {
    batches?: Array<ReturnType<typeof batchRow>>;
    countsError?: boolean;
    counts?: { proposed: number; approved: number; rejected: number };
  } = {},
): void {
  const batches = opts.batches ?? [batchRow()];
  const counts = opts.counts ?? { proposed: 10, approved: 30, rejected: 5 };
  fetchSpy.mockImplementation((url: string) => {
    if (url.includes('/api/list_batches')) {
      return Promise.resolve(jsonResponse({ batches, total: batches.length }));
    }
    if (url.includes('/api/list_staged_writes')) {
      if (opts.countsError) {
        return Promise.resolve(
          problemResponse(500, {
            type: 'https://ancestry-manager.dev/errors/internal',
            title: 'Internal',
            status: 500,
            detail: 'oh no',
            instance: 'request:01HX',
          }),
        );
      }
      if (url.includes('status=proposed')) {
        return Promise.resolve(
          jsonResponse({ rows: [], total: counts.proposed }),
        );
      }
      if (url.includes('status=approved')) {
        return Promise.resolve(
          jsonResponse({ rows: [], total: counts.approved }),
        );
      }
      if (url.includes('status=rejected')) {
        return Promise.resolve(
          jsonResponse({ rows: [], total: counts.rejected }),
        );
      }
    }
    return Promise.reject(new Error(`unexpected fetch: ${url}`));
  });
}

describe('BatchHeader (Story 7.5 Task 15)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders the batch card when batchId non-empty AND batch is found', async () => {
    mockBatchAndCounts(fetchSpy);
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BatchHeader batchId={BATCH_ID} />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByRole('region', { name: /batch .* header/i })).toBeInTheDocument(),
    );
    // Description from list_batches.
    await waitFor(() =>
      expect(screen.getByText('research batch v1')).toBeInTheDocument(),
    );
    // Started by line.
    expect(screen.getByText(/Started by/i)).toBeInTheDocument();
  });

  it('returns null when batchId is empty', () => {
    const { Wrapper } = harness();
    const { container } = render(
      <Wrapper>
        <BatchHeader batchId="" />
      </Wrapper>,
    );
    expect(container.firstChild).toBeNull();
  });

  it('progress bar value derives from (approved + rejected) / total via aria-valuenow', async () => {
    // counts: proposed 10, approved 30, rejected 10 => total 50, completed 40, progress 80%.
    mockBatchAndCounts(fetchSpy, {
      counts: { proposed: 10, approved: 30, rejected: 10 },
    });
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BatchHeader batchId={BATCH_ID} />
      </Wrapper>,
    );
    await waitFor(() => {
      const bar = screen.getByRole('progressbar', { name: /batch progress: 80%/i });
      expect(bar.getAttribute('aria-valuenow')).toBe('80');
    });
    // And the caption text reflects the same numbers.
    await waitFor(() =>
      expect(screen.getByText(/40 of 50 processed \(80%\)/i)).toBeInTheDocument(),
    );
  });

  it('P-WEB-4: when the counts query errors, the unavailable caption renders', async () => {
    mockBatchAndCounts(fetchSpy, { countsError: true });
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BatchHeader batchId={BATCH_ID} />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(
        screen.getByText(/counts unavailable — refresh to retry/i),
      ).toBeInTheDocument(),
    );
    // Progress bar should NOT render in error state.
    expect(screen.queryByRole('progressbar')).toBeNull();
    // Chips should not render either.
    expect(screen.queryByText(/proposed$/)).toBeNull();
  });

  it('P-WEB-4: when batch is not in list_batches, batch_id renders but description is replaced with the unavailable caption', async () => {
    // Return an EMPTY batches list — `find` will return undefined.
    mockBatchAndCounts(fetchSpy, { batches: [] });
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <BatchHeader batchId={BATCH_ID} />
      </Wrapper>,
    );
    // Batch id chip still visible.
    // Rootline 2.0: the batch ID sits behind the tag icon (docs/ui/ui-rules.md §3).
    await waitFor(() => expect(screen.getByRole('button', { name: `Copy ID ${BATCH_ID}` })).toBeInTheDocument());
    await waitFor(() =>
      expect(
        screen.getByText(/batch metadata unavailable — batch may be outside the first 500/i),
      ).toBeInTheDocument(),
    );
    // The description / started-by are GONE.
    expect(screen.queryByText('research batch v1')).toBeNull();
    expect(screen.queryByText(/Started by/i)).toBeNull();
  });

  it('P-WEB-12: queryKey includes batchId — changing batchId triggers a NEW fetch', async () => {
    // First render: BATCH_ID. Return a batches list that includes BATCH_ID
    // for the first call and BATCH_ID_B for the second.
    let batchCallNo = 0;
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/list_batches')) {
        batchCallNo += 1;
        const id = batchCallNo === 1 ? BATCH_ID : BATCH_ID_B;
        return Promise.resolve(
          jsonResponse({
            batches: [batchRow({ batch_id: id })],
            total: 1,
          }),
        );
      }
      if (url.includes('/api/list_staged_writes')) {
        return Promise.resolve(jsonResponse({ rows: [], total: 0 }));
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    });

    const { Wrapper } = harness();
    const { rerender } = render(
      <Wrapper>
        <BatchHeader batchId={BATCH_ID} />
      </Wrapper>,
    );
    // Rootline 2.0: the batch ID sits behind the tag icon (docs/ui/ui-rules.md §3).
    await waitFor(() => expect(screen.getByRole('button', { name: `Copy ID ${BATCH_ID}` })).toBeInTheDocument());

    // Record how many list_batches calls happened so far.
    const beforeRerenderCalls = fetchSpy.mock.calls.filter(
      (c) => typeof c[0] === 'string' && c[0].includes('/api/list_batches'),
    ).length;

    // Re-render with a NEW batchId. If queryKey didn't include batchId, the
    // hook would reuse the cached list_batches result without re-fetching.
    rerender(
      <Wrapper>
        <BatchHeader batchId={BATCH_ID_B} />
      </Wrapper>,
    );

    await waitFor(() => {
      const afterCalls = fetchSpy.mock.calls.filter(
        (c) => typeof c[0] === 'string' && c[0].includes('/api/list_batches'),
      ).length;
      expect(afterCalls).toBeGreaterThan(beforeRerenderCalls);
    });
  });
});
