import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SourceMetadata } from './SourceMetadata';
import { newRequestId } from '../../api/types';
import type { SourceFrontmatter } from '../person/types';

function baseFrontmatter(overrides: Partial<SourceFrontmatter> = {}): SourceFrontmatter {
  return {
    id: 'S-01HXSOURCE00000000000000AB',
    type: 'source',
    schema_version: 1,
    visibility: 'private',
    created: '2026-05-01T00:00:00.000Z',
    updated: '2026-05-01T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
    ...overrides,
  };
}

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function renderWithRouter(node: React.ReactElement) {
  // Story 3.1 P17: SourceMetadata now calls `usePersonName` which needs a
  // QueryClientProvider. retry:false keeps test failures fast and explicit.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SourceMetadata', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    // Default mock: any /api/get_entity?id=P-... resolves with a deterministic
    // display_name. Tests that need a specific Person name override per-call.
    fetchSpy = vi.fn().mockResolvedValue(
      jsonResponse(
        { frontmatter: { id: 'P-01HXPERSN00000000000000AAB', type: 'person', display_name: 'Otto Reppot' }, body: '' },
        { 'x-request-id': newRequestId() },
      ),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders em-dash for every missing optional field', () => {
    renderWithRouter(<SourceMetadata frontmatter={baseFrontmatter()} />);
    expect(screen.getByText('Details')).toBeInTheDocument();
    // The title is the page heading and is not repeated in Details.
    expect(screen.queryByText('Title')).toBeNull();
    // em-dashes for type, author, repository, date.
    const dashCells = screen.getAllByText('—');
    expect(dashCells.length).toBeGreaterThanOrEqual(4);
  });

  it('renders provided source_type/repository as text (title is the page heading)', () => {
    renderWithRouter(
      <SourceMetadata
        frontmatter={baseFrontmatter({
          title: '1900 US Census, Reppot Family',
          source_type: 'census',
          repository: 'National Archives',
        })}
      />,
    );
    // Title lives in the page heading (SourceView), not in Details.
    expect(screen.queryByText('1900 US Census, Reppot Family')).toBeNull();
    expect(screen.getByText('census')).toBeInTheDocument();
    expect(screen.getByText('National Archives')).toBeInTheDocument();
  });

  it('renders author as plain text when not a [[person:P-...]] reference', () => {
    renderWithRouter(
      <SourceMetadata frontmatter={baseFrontmatter({ author: 'County Clerk' })} />,
    );
    expect(screen.getByText('County Clerk')).toBeInTheDocument();
  });

  it('renders author as <EntityLink> when it matches [[person:P-...]]', async () => {
    renderWithRouter(
      <SourceMetadata
        frontmatter={baseFrontmatter({ author: '[[person:P-01HXPERSN00000000000000AAB]]' })}
      />,
    );
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/people/P-01HXPERSN00000000000000AAB');
    // P17: once usePersonName resolves, the link text upgrades from the id to
    // the resolved display_name.
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Otto Reppot' })).toBeInTheDocument(),
    );
  });

  it('P8: accepts whitespace-padded [[person:...]] author references', async () => {
    renderWithRouter(
      <SourceMetadata
        frontmatter={baseFrontmatter({ author: '  [[person:P-01HXPERSN00000000000000AAB]]  ' })}
      />,
    );
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/people/P-01HXPERSN00000000000000AAB');
  });

  it('P8: accepts wikilink alias form [[person:P-...|Alias Name]] and prefers the alias', () => {
    renderWithRouter(
      <SourceMetadata
        frontmatter={baseFrontmatter({
          author: '[[person:P-01HXPERSN00000000000000AAB|My Custom Alias]]',
        })}
      />,
    );
    const link = screen.getByRole('link', { name: 'My Custom Alias' });
    expect(link.getAttribute('href')).toBe('/people/P-01HXPERSN00000000000000AAB');
    // With alias present, usePersonName is gated to undefined → no fetch.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('P11: tolerance_years=0 renders "(±0y)" instead of dropping the suffix', () => {
    renderWithRouter(
      <SourceMetadata
        frontmatter={baseFrontmatter({
          date_published: {
            precision: 'circa',
            value: '1900',
            tolerance_years: 0,
            surety: 'high',
          },
        })}
      />,
    );
    expect(screen.getByText('circa 1900 (±0y)')).toBeInTheDocument();
  });

  it('formats date_published precision variants', () => {
    const cases = [
      { dv: { precision: 'exact' as const, value: '1900-06-15', surety: 'high' as const }, expected: '15 Jun 1900' },
      {
        dv: { precision: 'circa' as const, value: '1900', tolerance_years: 5, surety: 'medium' as const },
        expected: 'circa 1900 (±5y)',
      },
      { dv: { precision: 'before' as const, value: '1910', surety: 'medium' as const }, expected: 'before 1910' },
      { dv: { precision: 'after' as const, value: '1890', surety: 'medium' as const }, expected: 'after 1890' },
      {
        dv: { precision: 'between' as const, from: '1890', to: '1900', surety: 'medium' as const },
        expected: '1890–1900',
      },
    ];
    for (const c of cases) {
      const { unmount } = renderWithRouter(
        <SourceMetadata frontmatter={baseFrontmatter({ date_published: c.dv })} />,
      );
      expect(screen.getByText(c.expected)).toBeInTheDocument();
      unmount();
    }
  });

  it('renders tags as a row of Chips', () => {
    renderWithRouter(
      <SourceMetadata frontmatter={baseFrontmatter({ tags: ['census', '1900', 'cologne'] })} />,
    );
    expect(screen.getByText('census')).toBeInTheDocument();
    expect(screen.getByText('1900')).toBeInTheDocument();
    expect(screen.getByText('cologne')).toBeInTheDocument();
  });

  it('renders visibility verbatim', () => {
    renderWithRouter(
      <SourceMetadata frontmatter={baseFrontmatter({ visibility: 'family_only' })} />,
    );
    expect(screen.getByText('family_only')).toBeInTheDocument();
  });

  it('renders ancestry_source_id only when present', () => {
    // Don't use rerender across two separate render-tree shapes — instead use
    // two distinct render calls. (rerender requires the new tree to share the
    // wrapper, and re-wrapping it manually is fragile across QueryClientProvider.)
    const { unmount } = renderWithRouter(
      <SourceMetadata frontmatter={baseFrontmatter({ ancestry_source_id: 'anc-id-42' })} />,
    );
    expect(screen.getByText('anc-id-42')).toBeInTheDocument();
    expect(screen.getByText('Ancestry ID')).toBeInTheDocument();
    unmount();

    renderWithRouter(<SourceMetadata frontmatter={baseFrontmatter()} />);
    expect(screen.queryByText('Ancestry ID')).not.toBeInTheDocument();
  });
});
