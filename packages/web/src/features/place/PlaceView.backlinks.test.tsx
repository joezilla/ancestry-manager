import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PlaceView } from './PlaceView';
import type { Backlink } from '../backlinks/types';
import type { PlaceFrontmatter } from '../person/types';

/**
 * Story 8.4 — BacklinksPanel integration on PlaceView.
 *
 * Mirrors ArtifactView.backlinks.test.tsx. Covers AC #1 (panel renders),
 * AC #6 (promote-to-Evidence is Person-only — absent on Place targets),
 * AC #9 (loading + error + empty symmetry).
 */

const PLACE_ID = 'PL-01HXPLACE000000000000ABCD';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HXPLACETEST000000000000000',
    },
  });
}

function problemResponse(): Response {
  return new Response(
    JSON.stringify({
      type: 'https://example.com/probs/internal',
      title: 'Internal Server Error',
      status: 500,
      detail: 'Index unavailable.',
      instance: 'request:01HXPLACETEST000000000000000',
    }),
    {
      status: 500,
      headers: {
        'content-type': 'application/problem+json',
        'x-request-id': '01HXPLACETEST000000000000000',
      },
    },
  );
}

function frontmatter(): PlaceFrontmatter {
  return {
    id: PLACE_ID,
    type: 'place',
    schema_version: 1,
    display_name: 'Cologne, Germany',
    visibility: 'private',
    created: '2026-05-01T00:00:00.000Z',
    updated: '2026-05-01T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
  };
}

function explicitBacklink(sourceId: string, displayName: string): Backlink {
  return {
    source_id: sourceId,
    link_kind: 'explicit',
    display_name: displayName,
    source_tags: [],
    matched_tags: [],
  };
}

function tagMatchBacklink(sourceId: string, displayName: string, matched: string[]): Backlink {
  return {
    source_id: sourceId,
    link_kind: 'tag_match',
    display_name: displayName,
    source_tags: matched,
    matched_tags: matched,
  };
}

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{c}</MemoryRouter>
    </QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

describe('PlaceView — Backlinks panel (Story 8.4)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let originalFetch: typeof globalThis.fetch;
  beforeEach(() => {
    // Story 8.4 review patch P7: capture-and-restore `globalThis.fetch`.
    // See ArtifactView.backlinks.test.tsx for the rationale.
    originalFetch = globalThis.fetch;
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('AC #1 + #9: renders 3 explicit + 2 tag-match rows from /api/get_backlinks', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(jsonResponse({ frontmatter: frontmatter(), body: '' }));
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(
          jsonResponse({
            backlinks: [
              explicitBacklink('P-01HXPERSON000000000000001A', 'Otto Reppot'),
              explicitBacklink('P-01HXPERSON000000000000002B', 'Anna Reppot'),
              explicitBacklink('S-01HXSOURCE000000000000003C', 'Cologne registry, 1857'),
              tagMatchBacklink('S-01HXSOURCE000000000000004D', 'Cologne-tagged Source A', ['cologne']),
              tagMatchBacklink('S-01HXSOURCE000000000000005E', 'Cologne-tagged Source B', ['cologne']),
            ],
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(<PlaceView id={PLACE_ID} />);

    expect(await screen.findByRole('heading', { level: 2, name: 'Backlinks' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Otto Reppot')).toBeInTheDocument();
      expect(screen.getByText('Anna Reppot')).toBeInTheDocument();
      expect(screen.getByText('Cologne registry, 1857')).toBeInTheDocument();
      expect(screen.getByText('Cologne-tagged Source A')).toBeInTheDocument();
      expect(screen.getByText('Cologne-tagged Source B')).toBeInTheDocument();
    });

    // Tag-match rows are grouped under one caption (design polish).
    expect(document.querySelectorAll('li[data-link-kind="tag_match"]')).toHaveLength(2);
    expect(screen.getByText(/^Shares (the tag|a tag)/)).toBeInTheDocument();
  });

  it('AC #6: promote-to-Evidence IconButton is absent on every tag-match row (Place target)', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(jsonResponse({ frontmatter: frontmatter(), body: '' }));
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(
          jsonResponse({
            backlinks: [
              tagMatchBacklink('S-01HXSOURCE000000000000001A', 'Cologne-tagged Source', ['cologne']),
              tagMatchBacklink('S-01HXSOURCE000000000000002B', 'Another cologne source', ['cologne']),
            ],
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(<PlaceView id={PLACE_ID} />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Backlinks' })).toBeInTheDocument();

    const promoteButtons = screen.queryAllByLabelText(/Promote tag-match to Evidence/);
    expect(promoteButtons).toHaveLength(0);
  });

  it('AC #9: empty backlinks show the "No backlinks." copy', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(jsonResponse({ frontmatter: frontmatter(), body: '' }));
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(<PlaceView id={PLACE_ID} />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Backlinks' })).toBeInTheDocument();
    expect(await screen.findByText('No backlinks.')).toBeInTheDocument();
  });

  it('AC #9: 500 from get_backlinks renders ProblemDetailsDisplay inline', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(jsonResponse({ frontmatter: frontmatter(), body: '' }));
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(problemResponse());
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(<PlaceView id={PLACE_ID} />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Backlinks' })).toBeInTheDocument();
    expect(await screen.findByText(/Internal Server Error/)).toBeInTheDocument();
  });
});
