import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ArtifactsListView } from './ArtifactsListView';

function jsonResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HXARTIFACTLISTTEST00000000',
      ...headers,
    },
  });
}

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ArtifactsListView (Story 4.1)', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders an empty state with a primary "Add the first artifact" action', async () => {
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }),
    );

    renderWith(<ArtifactsListView />);

    expect(await screen.findByRole('heading', { level: 2, name: 'Artifacts' })).toBeDefined();
    expect(await screen.findByText('No artifacts in the archive yet')).toBeDefined();
    expect(await screen.findByRole('button', { name: 'add first artifact' })).toBeDefined();
  });

  it('renders a populated table when /api/query returns rows', async () => {
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      jsonResponse({
        rows: [
          {
            id: 'A-01HXARTIFACT0000000000ABCD',
            type: 'artifact',
            schema_version: 1,
            display_name: 'Iron Cross',
            visibility: 'private',
            created: '2026-05-01T00:00:00.000Z',
            updated: '2026-05-02T00:00:00.000Z',
            created_by_kind: 'human',
            created_by_agent: null,
            updated_by_kind: 'human',
            updated_by_agent: null,
            ancestry_record_id: null,
            file_path: 'artifacts/A-01HXARTIFACT0000000000ABCD.md',
            source_type: null,
            tags: ['medal'],
          },
        ],
        total: 1,
      }),
    );

    renderWith(<ArtifactsListView />);

    expect(await screen.findByText('Iron Cross')).toBeDefined();
    expect(screen.getByText('Showing 1 of 1.')).toBeDefined();
  });
});
