import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SourceView } from '../source/SourceView';
import { ArtifactView } from '../artifact/ArtifactView';
import { PlaceView } from '../place/PlaceView';
import { OverviewTab } from '../person/OverviewTab';
import type { ArtifactFrontmatter, PersonFrontmatter, PlaceFrontmatter, SourceFrontmatter } from '../person/types';

/**
 * Story 8.5 Task 8.6 — per-view smoke tests asserting `<EntityBodyContent>`
 * is wired into the four entity detail surfaces:
 *   - SourceView      (Source detail page)
 *   - ArtifactView    (Artifact detail page)
 *   - PlaceView       (Place detail page)
 *   - OverviewTab     (PersonView's Overview tab — Person's body surface)
 *
 * Each smoke asserts the directive renders to a `data-testid="smart-group-embed"`
 * node when the body contains `{{smart-group: …}}`.
 */

const SOURCE_ID = 'S-01HXSOURCE000000000000000A';
const ARTIFACT_ID = 'AR-01HXARTIFACT00000000000A';
const PLACE_ID = 'PL-01HXPLACE000000000000000A';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX85SMOKE000000000000000000',
    },
  });
}

function sourceFrontmatter(): SourceFrontmatter {
  return {
    id: SOURCE_ID,
    type: 'source',
    schema_version: 1,
    visibility: 'private',
    created: '2026-05-01T00:00:00.000Z',
    updated: '2026-05-01T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
  } as SourceFrontmatter;
}

function artifactFrontmatter(): ArtifactFrontmatter {
  return {
    id: ARTIFACT_ID,
    type: 'artifact',
    schema_version: 1,
    display_name: 'Iron Cross',
    visibility: 'private',
    created: '2026-05-01T00:00:00.000Z',
    updated: '2026-05-01T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
  };
}

function placeFrontmatter(): PlaceFrontmatter {
  return {
    id: PLACE_ID,
    type: 'place',
    schema_version: 1,
    display_name: 'Cologne',
    visibility: 'private',
    created: '2026-05-01T00:00:00.000Z',
    updated: '2026-05-01T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
  };
}

function personFrontmatter(): PersonFrontmatter {
  return {
    id: 'P-01HXPERSON00000000000000A',
    type: 'person',
    schema_version: 1,
    display_name: 'Otto Reppot',
    visibility: 'private',
    created: '2026-05-01T00:00:00.000Z',
    updated: '2026-05-01T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
    conclusions: [],
    relations: [],
  } as PersonFrontmatter;
}

function renderWith(children: ReactNode, initialPath = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialPath]}>{c}</MemoryRouter>
    </QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

function mockFetch(fm: { type: 'source' | 'artifact' | 'place'; entity: unknown; body: string }) {
  const fetchSpy = vi.fn();
  fetchSpy.mockImplementation((url: string) => {
    if (url.startsWith('/api/get_entity')) {
      return Promise.resolve(jsonResponse({ frontmatter: fm.entity, body: fm.body }));
    }
    if (url.startsWith('/api/get_backlinks')) {
      return Promise.resolve(jsonResponse({ backlinks: [] }));
    }
    if (url.startsWith('/api/smart_groups?slug=')) {
      // Resolve every embed to not_found so the smoke just confirms the
      // directive was parsed and routed to `<SmartGroupEmbed>` — the embed's
      // own data path is tested in SmartGroupEmbed.test.tsx.
      return Promise.resolve(jsonResponse({ rows: [], match_count: 0 }));
    }
    return Promise.resolve(jsonResponse({}));
  });
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
  return fetchSpy;
}

describe('EntityBodyContent — per-view wiring smokes (Story 8.5 AC #8)', () => {
  let originalFetch: typeof globalThis.fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('SourceView renders the embed directive from the source body', async () => {
    mockFetch({
      type: 'source',
      entity: sourceFrontmatter(),
      body: 'Source notes.\n\n{{smart-group: living-reppots}}\n\nMore notes.',
    });
    // SourceView reads the id via useParams — mount it under a real route.
    renderWith(
      <Routes>
        <Route path="/sources/:id" element={<SourceView />} />
      </Routes>,
      `/sources/${SOURCE_ID}`,
    );
    const embed = await screen.findByTestId('smart-group-embed');
    expect(embed.getAttribute('data-slug')).toBe('living-reppots');
  });

  it('ArtifactView renders the embed directive from the artifact body', async () => {
    mockFetch({
      type: 'artifact',
      entity: artifactFrontmatter(),
      body: 'Backstory.\n\n{{smart-group: heirloom-related}}',
    });
    renderWith(<ArtifactView id={ARTIFACT_ID} />);
    const embed = await screen.findByTestId('smart-group-embed');
    expect(embed.getAttribute('data-slug')).toBe('heirloom-related');
  });

  it('PlaceView renders the embed directive from the place body', async () => {
    mockFetch({
      type: 'place',
      entity: placeFrontmatter(),
      body: '{{smart-group: cologne-events}}',
    });
    renderWith(<PlaceView id={PLACE_ID} />);
    const embed = await screen.findByTestId('smart-group-embed');
    expect(embed.getAttribute('data-slug')).toBe('cologne-events');
  });

  it('PersonView OverviewTab renders the embed directive from the person body', async () => {
    // OverviewTab is the Person body's render site (PersonView line 147+
    // passes `body` into OverviewTab). Render the tab directly with a body
    // containing an embed.
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.startsWith('/api/smart_groups?slug=')) {
        return Promise.resolve(jsonResponse({ rows: [], match_count: 0 }));
      }
      return Promise.resolve(jsonResponse({}));
    }) as unknown as typeof fetch;
    renderWith(
      <OverviewTab
        person={personFrontmatter()}
        backlinks={[]}
        isLoading={false}
        onJumpToTab={() => {}}
        // JSX string attributes don't process `\n` escapes — use a JS
        // expression so the newlines are real (Story 8.5 review patch P2;
        // matches the EntityBodyContent JSX-vs-JS-string footnote).
        body={'Bio paragraph.\n\n{{smart-group: family-hub}}'}
      />,
    );
    await waitFor(() => {
      const embed = screen.getByTestId('smart-group-embed');
      expect(embed.getAttribute('data-slug')).toBe('family-hub');
    });
  });
});
