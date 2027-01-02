import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router';
import { StagedWriteDetailView } from './StagedWriteDetailView';
import { newRequestId } from '../../api/types';

/**
 * Story 7.4 Task 13 — keyboard shortcuts on the detail page.
 *
 *   - `a` opens the Approve dialog
 *   - `r` opens the Reject dialog
 *   - `e` opens the Edit-then-approve dialog (only when the op is whitelisted)
 *
 * Shortcuts must NOT fire when an input/textarea has focus or when any
 * dialog is already open.
 */

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-request-id': newRequestId() },
  });
}

function harness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={children} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { client, Wrapper };
}

const STAGED_ID = '01HXSTAGED0000000000000000';

/** Let pending microtasks and effects run (no timer). */
const flush = () => act(async () => {});

const PROPOSED_DETAIL_CREATE_SOURCE = {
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
  payload: { title: 'kbd test' },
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

describe('StagedWriteDetailView keyboard shortcuts', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('"a" opens the Approve dialog', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse(PROPOSED_DETAIL_CREATE_SOURCE)),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <StagedWriteDetailView id={STAGED_ID} />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByText('claude-sonnet-4-7')).toBeInTheDocument());
    fireEvent.keyDown(document, { key: 'a' });
    // The Approve dialog title appears, synchronously (Story 35.15 review: the negative
    // checks below flush once and rely on that).
    expect(screen.getByText('Approve staged write')).toBeInTheDocument();
  });

  it('"r" opens the Reject dialog', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse(PROPOSED_DETAIL_CREATE_SOURCE)),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <StagedWriteDetailView id={STAGED_ID} />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByText('claude-sonnet-4-7')).toBeInTheDocument());
    fireEvent.keyDown(document, { key: 'r' });
    expect(screen.getByText('Reject staged write')).toBeInTheDocument(); // synchronous, as for "a"
  });

  it('"e" opens the Edit-then-approve dialog only for whitelisted ops', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse(PROPOSED_DETAIL_CREATE_SOURCE)),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <StagedWriteDetailView id={STAGED_ID} />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByText('claude-sonnet-4-7')).toBeInTheDocument());
    // The "Save and approve" button only exists inside the EditApproveDialog
    // — it's the unambiguous open-state signal (the page's "Edit then
    // approve" button text otherwise overlaps with the dialog title).
    expect(screen.queryByRole('button', { name: /^Save and approve$/ })).toBeNull();
    fireEvent.keyDown(document, { key: 'e' });
    // Synchronous, as for "a": the "e" negative check below relies on it.
    expect(screen.getByRole('button', { name: /^Save and approve$/ })).toBeInTheDocument();
  });

  it('"e" does NOT open the Edit dialog for non-whitelisted ops (attach_to_entity)', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          ...PROPOSED_DETAIL_CREATE_SOURCE,
          operation: 'attach_to_entity',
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
    fireEvent.keyDown(document, { key: 'e' });
    // Story 35.15 — no sleep: a shortcut opens its dialog synchronously inside
    // fireEvent's act (the "already open" test below pins that), so after a
    // microtask flush its absence means it did not fire.
    await flush();
    // The disabled "Edit then approve" button is rendered in the page (not
    // inside a dialog) — but the dialog itself shouldn't render the form
    // section "Save and approve" button. Use that as the negative signal.
    expect(screen.queryByRole('button', { name: /^Save and approve$/ })).toBeNull();
  });

  it('shortcuts do NOT fire while an INPUT element has focus', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse(PROPOSED_DETAIL_CREATE_SOURCE)),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <div>
          <input data-testid="external-input" />
          <StagedWriteDetailView id={STAGED_ID} />
        </div>
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByText('claude-sonnet-4-7')).toBeInTheDocument());
    const input = screen.getByTestId('external-input');
    input.focus();
    fireEvent.keyDown(input, { key: 'a' });
    await flush();
    expect(screen.queryByText('Approve staged write')).toBeNull();
  });

  it('shortcuts do NOT fire while a dialog is already open', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse(PROPOSED_DETAIL_CREATE_SOURCE)),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <StagedWriteDetailView id={STAGED_ID} />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByText('claude-sonnet-4-7')).toBeInTheDocument());
    fireEvent.keyDown(document, { key: 'a' });
    // Synchronous: the dialog is there as soon as the key event returns.
    expect(screen.getByText('Approve staged write')).toBeInTheDocument();
    // Now press 'r' — RejectDialog should NOT open because Approve is already open.
    fireEvent.keyDown(document, { key: 'r' });
    await flush();
    expect(screen.queryByText('Reject staged write')).toBeNull();
  });

  it('shortcuts do NOT fire when status is terminal (approved/rejected)', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          ...PROPOSED_DETAIL_CREATE_SOURCE,
          status: 'approved',
          human_decision: 'approve',
          human_reasoning: 'done',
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
      expect(screen.getByText(/This staged write is in a terminal state/)).toBeInTheDocument(),
    );
    fireEvent.keyDown(document, { key: 'a' });
    await flush();
    expect(screen.queryByText('Approve staged write')).toBeNull();
  });
});
