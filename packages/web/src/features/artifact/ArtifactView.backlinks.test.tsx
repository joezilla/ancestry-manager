import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ArtifactView } from './ArtifactView';
import type { Backlink } from '../backlinks/types';
import type { ArtifactFrontmatter } from '../person/types';

/**
 * Story 8.4 — BacklinksPanel integration on ArtifactView.
 *
 * Covers AC #1 (panel renders), AC #6 (promote-to-Evidence is Person-only —
 * absent on Artifact targets), AC #9 (loading + error + empty symmetry).
 */

const ARTIFACT_ID = 'AR-01HXARTIFACT0000000000ABCD';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HXARTIFACTTEST000000000000',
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
      instance: 'request:01HXARTIFACTTEST000000000000',
    }),
    {
      status: 500,
      headers: {
        'content-type': 'application/problem+json',
        'x-request-id': '01HXARTIFACTTEST000000000000',
      },
    },
  );
}

function frontmatter(): ArtifactFrontmatter {
  return {
    id: ARTIFACT_ID,
    type: 'artifact',
    schema_version: 1,
    display_name: 'Iron Cross',
    description: 'A military medal.',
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

describe('ArtifactView — Backlinks panel (Story 8.4)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let originalFetch: typeof globalThis.fetch;
  beforeEach(() => {
    // Story 8.4 review patch P7: capture-and-restore `globalThis.fetch`.
    // `vi.restoreAllMocks()` does not restore raw global assignments — only
    // `vi.spyOn` mocks. Without an explicit restore, a later test's
    // `globalThis.fetch` would leak the previous stub on test-runner
    // re-ordering or partial run failures.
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
              explicitBacklink('S-01HXSOURCE000000000000003C', 'Letter, 1923'),
              tagMatchBacklink('S-01HXSOURCE000000000000004D', 'Tag-shared Source A', ['heirloom']),
              tagMatchBacklink('S-01HXSOURCE000000000000005E', 'Tag-shared Source B', ['heirloom']),
            ],
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(<ArtifactView id={ARTIFACT_ID} />);

    // Wait for the Backlinks heading to appear (panel rendered).
    expect(await screen.findByRole('heading', { level: 2, name: 'Backlinks' })).toBeInTheDocument();

    // All 5 backlink display names visible.
    await waitFor(() => {
      expect(screen.getByText('Otto Reppot')).toBeInTheDocument();
      expect(screen.getByText('Anna Reppot')).toBeInTheDocument();
      expect(screen.getByText('Letter, 1923')).toBeInTheDocument();
      expect(screen.getByText('Tag-shared Source A')).toBeInTheDocument();
      expect(screen.getByText('Tag-shared Source B')).toBeInTheDocument();
    });

    // Tag-match rows are grouped under one caption (design polish).
    expect(document.querySelectorAll('li[data-link-kind="tag_match"]')).toHaveLength(2);
    expect(screen.getByText(/^Shares (the tag|a tag)/)).toBeInTheDocument();
  });

  it('AC #6: promote-to-Evidence IconButton is absent on every tag-match row (Artifact target)', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(jsonResponse({ frontmatter: frontmatter(), body: '' }));
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(
          jsonResponse({
            backlinks: [
              tagMatchBacklink('S-01HXSOURCE000000000000001A', 'Tag-shared Source', ['heirloom']),
              tagMatchBacklink('S-01HXSOURCE000000000000002B', 'Another tag-shared', ['heirloom']),
            ],
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(<ArtifactView id={ARTIFACT_ID} />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Backlinks' })).toBeInTheDocument();

    // The promote IconButton aria-label is "Promote tag-match to Evidence: ...";
    // it must NOT exist for any of the two tag-match rows (Artifact targets
    // can't be the subject of Evidence per `create_evidence`'s argsSchema).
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

    renderWith(<ArtifactView id={ARTIFACT_ID} />);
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

    renderWith(<ArtifactView id={ARTIFACT_ID} />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Backlinks' })).toBeInTheDocument();
    // ProblemDetailsDisplay surfaces title + detail.
    expect(await screen.findByText(/Internal Server Error/)).toBeInTheDocument();
  });
});
