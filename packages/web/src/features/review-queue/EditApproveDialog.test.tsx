import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router';
import { EditApproveDialog } from './EditApproveDialog';
import { isEditableOperation } from './edit-approve-operations';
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
      <MemoryRouter initialEntries={['/review-queue/01HXSTAGED0000000000000000']}>
        <Routes>
          <Route path="/review-queue" element={<div>Review Queue</div>} />
          <Route path="/review-queue/:id" element={children} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { client, Wrapper };
}

const STAGED_ID = '01HXSTAGED0000000000000000';

describe('EditApproveDialog', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('pre-populates the form from the original staged payload', () => {
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <EditApproveDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
          operation="create_source"
          originalPayload={{
            title: 'Original Title',
            source_type: 'document',
            tags: ['old', 'genealogy'],
            // System fields the dialog should NOT touch:
            source_id: 'S-01HX0000000000000000000000',
            created_by: { kind: 'agent', model: 'x' },
          }}
        />
      </Wrapper>,
    );
    // Title field starts pre-populated.
    const titleInput = screen.getByLabelText(/^Title$/) as HTMLInputElement;
    expect(titleInput.value).toBe('Original Title');
  });

  it('submits edit_payload with ONLY the editable fields (system fields filtered out)', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ request_id: newRequestId(), status: 'approved' })),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <EditApproveDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
          operation="create_source"
          originalPayload={{
            title: 'Original Title',
            source_type: 'document',
            // System fields:
            source_id: 'S-01HX0000000000000000000000',
            created_by: { kind: 'agent', model: 'x' },
            created_at: '2026-05-13T00:00:00Z',
          }}
        />
      </Wrapper>,
    );
    const titleInput = screen.getByLabelText(/^Title$/) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Edited Title' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save and approve$/i }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    const editPayload = body.edit_payload as Record<string, unknown>;
    // Only whitelisted fields appear:
    expect(editPayload.title).toBe('Edited Title');
    expect(editPayload.source_type).toBe('document');
    // System fields filtered out (server merges them in from the original):
    expect(editPayload.source_id).toBeUndefined();
    expect(editPayload.created_by).toBeUndefined();
    expect(editPayload.created_at).toBeUndefined();
    // Default reasoning when blank.
    expect(body.human_reasoning).toBe('edited then approved');
  });

  it('on Problem-Details error renders inline and stays open', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        problemResponse(400, {
          type: 'https://ancestry-manager.dev/errors/validation',
          title: 'Validation failed',
          status: 400,
          detail: 'create_evidence: surety "certain" reserved for human-approved Conclusions',
          instance: 'request:01HX',
        }),
      ),
    );
    const onClose = vi.fn();
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <EditApproveDialog
          open
          onClose={onClose}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
          operation="create_evidence"
          originalPayload={{
            target_source_id: 'S-01HX0000000000000000000000',
            statement: 'a claim',
            surety: 'medium',
          }}
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Save and approve$/i }));
    await waitFor(() =>
      expect(
        screen.getByText(/surety "certain" reserved for human-approved Conclusions/),
      ).toBeInTheDocument(),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('renders a fallback message for non-whitelisted operations', () => {
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <EditApproveDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
          operation="attach_to_entity"
          originalPayload={{}}
        />
      </Wrapper>,
    );
    expect(screen.getByText(/not supported/i)).toBeInTheDocument();
    expect(screen.getByText(/attach_to_entity/)).toBeInTheDocument();
  });

  it('exposes isEditableOperation helper for the parent to gate the button', () => {
    expect(isEditableOperation('create_source')).toBe(true);
    expect(isEditableOperation('create_evidence')).toBe(true);
    expect(isEditableOperation('update_conclusion')).toBe(true);
    expect(isEditableOperation('attach_to_entity')).toBe(false);
    expect(isEditableOperation('mark_disambiguation_relation')).toBe(false);
    expect(isEditableOperation('start_batch')).toBe(false);
  });
});
