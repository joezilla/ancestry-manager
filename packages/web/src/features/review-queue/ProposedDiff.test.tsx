import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ProposedDiff } from './ProposedDiff';
import { newRequestId } from '../../api/types';

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    );
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-request-id': newRequestId() },
  });
}

describe('ProposedDiff', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders a two-column diff for an update_* op against the current entity', async () => {
    const personId = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          frontmatter: {
            id: personId,
            type: 'person',
            display_name: 'Otto Reppot',
            birth_date: '1900-01-15',
          },
          body: '',
        }),
      ),
    );
    render(
      <ProposedDiff
        operation="update_conclusion"
        targetEntity={personId}
        payload={{
          display_name: 'Otto Reppot (revised)',
          birth_date: '1900-01-15', // unchanged
        }}
        body=""
      />,
      { wrapper: makeWrapper() },
    );

    await waitFor(() =>
      expect(screen.getByText('Otto Reppot (revised)')).toBeInTheDocument(),
    );

    // The current value renders too (left column).
    expect(screen.getAllByText('Otto Reppot').length).toBeGreaterThan(0);
    // Diff status chips: one "changed" (display_name), one "unchanged" (birth_date)
    expect(screen.getByText('changed')).toBeInTheDocument();
    expect(screen.getByText('unchanged')).toBeInTheDocument();
  });

  it('renders create_* ops as right-only key/value lists with "(new entity)" placeholder', () => {
    render(
      <ProposedDiff
        operation="create_source"
        targetEntity={null}
        payload={{
          title: 'A new source',
          source_type: 'photo',
        }}
        body=""
      />,
      { wrapper: makeWrapper() },
    );
    expect(screen.getByText('Proposed new source')).toBeInTheDocument();
    expect(screen.getByText('A new source')).toBeInTheDocument();
    expect(screen.getByText('photo')).toBeInTheDocument();
    // The "(new entity)" placeholder appears once per field row.
    expect(screen.getAllByText('(new entity)').length).toBe(2);
  });

  it('renders other ops (mark_disambiguation_relation) as a labeled list under "Proposed change"', () => {
    render(
      <ProposedDiff
        operation="mark_disambiguation_relation"
        targetEntity={null}
        payload={{
          entity_id_a: 'P-01HX0000000000000000000000',
          entity_id_b: 'P-01HX1111111111111111111111',
          relation: 'different',
        }}
        body=""
      />,
      { wrapper: makeWrapper() },
    );
    expect(
      screen.getByText('Proposed change (mark_disambiguation_relation)'),
    ).toBeInTheDocument();
    expect(screen.getByText('different')).toBeInTheDocument();
  });

  it('renders the markdown body below the diff as plain pre-formatted text', () => {
    render(
      <ProposedDiff
        operation="create_source"
        targetEntity={null}
        payload={{ title: 'x' }}
        body="This is a multi-line\nreasoning note from the AI peer."
      />,
      { wrapper: makeWrapper() },
    );
    expect(screen.getByText('Reasoning note')).toBeInTheDocument();
    expect(
      screen.getByText(/This is a multi-line\\nreasoning note from the AI peer\./),
    ).toBeInTheDocument();
  });

  it('detects entity-shaped values in payload fields and renders them as EntityLinks', () => {
    const sourceId = 'S-01HXSOURCE00000000000000AB';
    const personId = 'P-01HX0000000000000000000000';
    render(
      <ProposedDiff
        operation="create_evidence"
        targetEntity={null}
        payload={{
          target_source_id: sourceId,
          subject_refs: [personId],
          statement: 'something',
        }}
        body=""
      />,
      { wrapper: makeWrapper() },
    );
    // EntityLink renders as an anchor tag with href containing the id when
    // a route exists for the type prefix (S-/P-/A-/PL-).
    const sourceLink = screen.getByText(sourceId);
    expect(sourceLink).toBeInTheDocument();
    const personLink = screen.getByText(personId);
    expect(personLink).toBeInTheDocument();
  });

  it('shows the fact a delete_conclusion removes, with its reason (Story 21.7)', async () => {
    const personId = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    const conclusionId = 'CO-01HX5K3J9P0E2VKQ8M2NWNZA0Y';
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          frontmatter: {
            id: personId,
            type: 'person',
            display_name: 'Otto Reppot',
            conclusions: [{ id: conclusionId, fact: 'occupation', value: 'Baker', preferred: true }],
          },
          body: '',
        }),
      ),
    );
    render(
      <ProposedDiff
        operation="delete_conclusion"
        targetEntity={personId}
        payload={{ entity_id: personId, conclusion_id: conclusionId, reason: 'duplicate' }}
        body=""
      />,
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(screen.getByTestId('deleted-fact')).toBeTruthy());
    expect(screen.getByText(/Removes a fact from/)).toBeTruthy();
    expect(screen.getByText('occupation')).toBeTruthy();
    expect(screen.getByText(/Reason: duplicate/)).toBeTruthy();
  });
});
