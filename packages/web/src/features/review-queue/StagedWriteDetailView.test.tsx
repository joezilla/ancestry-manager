import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { StagedWriteDetailView } from './StagedWriteDetailView';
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

function harness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  return { client, Wrapper };
}

const STAGED_ID = '01HXSTAGED0000000000000000';

const PROPOSED_DETAIL = {
  request_id: STAGED_ID,
  batch_id: 'batch-test',
  status: 'proposed' as const,
  proposed_by: {
    kind: 'agent' as const,
    model: 'claude-sonnet-4-7',
    version: '2026-04-30',
    prompt_template_id: 'research-v1',
  },
  proposed_at: '2026-05-13T12:00:00.000Z',
  target_entity: null,
  operation: 'create_source',
  payload: { title: 'detail under test', source_type: 'document' },
  human_decision: null,
  human_reasoning: null,
  updated: '2026-05-13T12:00:00.000Z',
  updated_by: {
    kind: 'agent' as const,
    model: 'claude-sonnet-4-7',
    version: '2026-04-30',
    prompt_template_id: 'research-v1',
  },
  body: '',
  file_path: 'staging/batch-test/01HXSTAGED0000000000000000.md',
};

describe('StagedWriteDetailView', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('happy path: renders provenance + diff + 3 action buttons for a proposed write', async () => {
    fetchSpy.mockImplementation(() => Promise.resolve(jsonResponse(PROPOSED_DETAIL)));
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <StagedWriteDetailView id={STAGED_ID} />
      </Wrapper>,
    );

    // Loading skeleton renders first; wait for the success state.
    await waitFor(() =>
      expect(screen.getByText('claude-sonnet-4-7')).toBeInTheDocument(),
    );
    // ProvenanceBadge model name + status chip.
    expect(screen.getByText('proposed')).toBeInTheDocument();
    // ProposedDiff renders the proposed-new-source heading.
    expect(screen.getByText('Proposed new source')).toBeInTheDocument();
    // Three action buttons.
    expect(screen.getByRole('button', { name: /^Approve$/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /^Edit then approve$/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /^Reject$/ })).toBeEnabled();
  });

  it('terminal-state staged write disables action buttons and renders the read-only Alert', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          ...PROPOSED_DETAIL,
          status: 'approved',
          human_decision: 'approve',
          human_reasoning: 'verified',
          updated_by: { kind: 'human' },
        }),
      ),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <StagedWriteDetailView id={STAGED_ID} />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(
        screen.getByText(/This staged write is in a terminal state/),
      ).toBeInTheDocument(),
    );
    // The action buttons are NOT rendered when in terminal state.
    expect(screen.queryByRole('button', { name: /^Approve$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Reject$/ })).toBeNull();
  });

  it('renders ProblemDetailsDisplay with a back link on 404 (AC14)', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        problemResponse(404, {
          type: 'https://ancestry-manager.dev/errors/not-found',
          title: 'Not found',
          status: 404,
          detail: `get_staged_write: no staged write found for request_id ${STAGED_ID}`,
          instance: 'request:01HX',
        }),
      ),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <StagedWriteDetailView id={STAGED_ID} />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByText(/no staged write found for request_id/)).toBeInTheDocument(),
    );
    // Back-to-review-queue link is rendered.
    expect(screen.getByText(/Back to review queue/)).toBeInTheDocument();
  });

  it('renders a synthesized 400 ProblemDetails for a malformed URL id (without firing a fetch)', () => {
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <StagedWriteDetailView id="not-a-valid-ulid" />
      </Wrapper>,
    );
    expect(screen.getByText(/malformed staged-write id/)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('hides the "Edit then approve" button (renders disabled with tooltip) for non-whitelisted ops', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          ...PROPOSED_DETAIL,
          operation: 'attach_to_entity',
          payload: { source_id: 'S-01HX0000000000000000000000', entity_id: 'P-01HX0000000000000000000000' },
        }),
      ),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <StagedWriteDetailView id={STAGED_ID} />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByText('claude-sonnet-4-7')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /^Edit then approve$/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Approve$/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /^Reject$/ })).toBeEnabled();
  });
});
