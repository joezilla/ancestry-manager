import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BacklinksPanel } from './BacklinksPanel';
import { ApiError, type RequestId } from '../../api';
import type { Backlink } from './types';

function renderInRouter(children: React.ReactNode) {
  const router = createMemoryRouter([{ path: '/', element: children }], {
    initialEntries: ['/'],
  });
  return render(<RouterProvider router={router} />);
}

/**
 * Story 6.4: BacklinksPanel renders PromoteToEvidenceDialog which uses
 * TanStack Query — wrap in a QueryClientProvider so the mutation hook
 * doesn't crash with "No QueryClient set."
 */
function renderInRouterWithQuery(children: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [{ path: '/', element: <QueryClientProvider client={qc}>{children}</QueryClientProvider> }],
    { initialEntries: ['/'] },
  );
  return render(<RouterProvider router={router} />);
}

/** Story 6.4: default Backlink shape including the new tag fields. */
function bl(partial: Partial<Backlink> & Pick<Backlink, 'source_id' | 'link_kind'>): Backlink {
  return {
    display_name: null,
    source_tags: [],
    matched_tags: [],
    ...partial,
  };
}

describe('BacklinksPanel', () => {
  it('renders Skeleton when isLoading=true', () => {
    renderInRouter(<BacklinksPanel backlinks={undefined} isLoading />);
    expect(screen.getByText('Backlinks')).toBeInTheDocument();
  });

  it('renders "No backlinks." for empty list', () => {
    renderInRouter(<BacklinksPanel backlinks={[]} />);
    expect(screen.getByText('No backlinks.')).toBeInTheDocument();
  });

  it('renders a ProblemDetailsDisplay on error, with severity derived from status (Story 2.4 patch P7)', () => {
    const err = new ApiError({
      problem: {
        type: 'https://ancestry-manager.dev/errors/internal',
        title: 'Server failure',
        status: 500,
        detail: 'something went wrong',
        instance: 'request:01HXTESTERRORINSTANCE0000A',
      },
      request_id: '01HXTESTERRORINSTANCE0000A' as RequestId,
    });
    const { container } = renderInRouter(<BacklinksPanel backlinks={undefined} error={err} />);
    // ProblemDetailsDisplay renders an MUI Alert with the title text.
    expect(screen.getByText('Server failure')).toBeInTheDocument();
    // No hardcoded severity override — 5xx renders as red error, not yellow.
    expect(container.querySelector('.MuiAlert-colorError')).toBeInTheDocument();
    expect(container.querySelector('.MuiAlert-colorWarning')).toBeNull();
  });

  it('handles non-ApiError input (e.g., plain Error from network failure) — patch P13', () => {
    const plainErr = new Error('Failed to fetch');
    renderInRouter(<BacklinksPanel backlinks={undefined} error={plainErr} />);
    // ProblemDetailsDisplay's Error fallback path puts `.message` in the title.
    expect(screen.getByText('Failed to fetch')).toBeInTheDocument();
  });

  it('handles a single source appearing twice with different link_kind (composite key) — patch P8', () => {
    const sourceId = 'S-01HXSAMESOURCE000000000000';
    const backlinks: Backlink[] = [
      bl({ source_id: sourceId, link_kind: 'explicit', display_name: 'Same Source' }),
      bl({ source_id: sourceId, link_kind: 'tag_match', display_name: 'Same Source' }),
    ];
    // Suppress any "duplicate key" React warning so we'd notice if the fix
    // regressed. Spy and assert it was NOT called.
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderInRouter(<BacklinksPanel backlinks={backlinks} />);
    const dupeKeyWarning = consoleErrorSpy.mock.calls.find((c) =>
      String(c[0]).includes('Encountered two children with the same key'),
    );
    expect(dupeKeyWarning).toBeUndefined();
    consoleErrorSpy.mockRestore();
    // Both items rendered.
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[1].dataset.linkKind).toBe('tag_match');
  });

  it('renders an EntityLink for each backlink, using the JOINed display_name as visible text', () => {
    const backlinks: Backlink[] = [
      bl({ source_id: 'S-01HXSOURCE00000000000000AB', link_kind: 'explicit', display_name: '1900 Census' }),
      bl({ source_id: 'PL-01HXPLACE0000000000000000', link_kind: 'explicit', display_name: 'Cologne, Germany' }),
      bl({ source_id: 'A-01HXARTIFACT0000000000000A', link_kind: 'explicit', display_name: 'Family Bible' }),
    ];
    renderInRouter(<BacklinksPanel backlinks={backlinks} />);
    const sourceLink = screen.getByRole('link', { name: '1900 Census' });
    expect(sourceLink.getAttribute('href')).toBe('/sources/S-01HXSOURCE00000000000000AB');
    const placeLink = screen.getByRole('link', { name: 'Cologne, Germany' });
    expect(placeLink.getAttribute('href')).toBe('/places/PL-01HXPLACE0000000000000000');
    const artifactLink = screen.getByRole('link', { name: 'Family Bible' });
    expect(artifactLink.getAttribute('href')).toBe('/artifacts/A-01HXARTIFACT0000000000000A');
  });

  it('falls back to the stable ID when display_name is null', () => {
    const backlinks: Backlink[] = [
      bl({ source_id: 'S-01HXSOURCE00000000000000AB', link_kind: 'explicit', display_name: null }),
    ];
    renderInRouter(<BacklinksPanel backlinks={backlinks} />);
    expect(
      screen.getByRole('link', { name: 'S-01HXSOURCE00000000000000AB' }),
    ).toBeInTheDocument();
  });

  it('renders Event-prefixed (E-) backlinks via EntityLink as plain text (no link, with qualifier)', () => {
    const backlinks: Backlink[] = [
      bl({ source_id: 'E-01HXEVENT00000000000000000', link_kind: 'explicit', display_name: 'Wedding' }),
    ];
    renderInRouter(<BacklinksPanel backlinks={backlinks} />);
    expect(screen.queryByRole('link', { name: 'Wedding' })).toBeNull();
    expect(screen.getByText('Wedding')).toBeInTheDocument();
    expect(screen.getByText(/no detail page/i)).toBeInTheDocument();
  });

  it('sorts explicit before tag_match and marks tag_match with a label', () => {
    const backlinks: Backlink[] = [
      bl({ source_id: 'S-01HXBETA000000000000000000', link_kind: 'tag_match', display_name: 'Beta Source' }),
      bl({ source_id: 'S-01HXALPHA00000000000000000', link_kind: 'explicit', display_name: 'Alpha Source' }),
    ];
    renderInRouter(<BacklinksPanel backlinks={backlinks} />);
    const items = screen.getAllByRole('listitem');
    expect(items[0].textContent).toContain('Alpha Source');
    expect(items[1].textContent).toContain('Beta Source');
    // Design polish: tag matches are grouped under one caption instead of a
    // "(tag match)" label on every row.
    expect(items[1].dataset.linkKind).toBe('tag_match');
    expect(screen.getByText('Linked directly')).toBeInTheDocument();
    expect(screen.getByText(/^Shares (the tag|a tag)/)).toBeInTheDocument();
  });

  // ── Story 6.4: Promote-to-Evidence button visibility ──

  it('Story 6.4: shows a "Promote tag-match to Evidence" button on tag_match rows when targetType=person', () => {
    const backlinks: Backlink[] = [
      bl({
        source_id: 'S-01HX6_4SRC00000000000000A',
        link_kind: 'tag_match',
        display_name: 'Family Bible',
        source_tags: ['place:cologne', 'trip-2026'],
        matched_tags: ['place:cologne'],
      }),
    ];
    renderInRouterWithQuery(
      <BacklinksPanel
        backlinks={backlinks}
        targetId="P-01HX6_4PERS0000000000000A"
        targetType="person"
        targetDisplayName="Otto"
      />,
    );
    expect(
      screen.getByRole('button', { name: /Promote tag-match to Evidence/i }),
    ).toBeInTheDocument();
  });

  it('Story 6.4: hides the promote button on explicit rows', () => {
    const backlinks: Backlink[] = [
      bl({
        source_id: 'S-01HX6_4SRC00000000000000B',
        link_kind: 'explicit',
        display_name: 'Letter',
      }),
    ];
    renderInRouterWithQuery(
      <BacklinksPanel
        backlinks={backlinks}
        targetId="P-01HX6_4PERS0000000000000A"
        targetType="person"
      />,
    );
    expect(screen.queryByRole('button', { name: /Promote tag-match to Evidence/i })).toBeNull();
  });

  it('Story 6.4: hides the promote button when targetType !== person (e.g. on a Source page)', () => {
    const backlinks: Backlink[] = [
      bl({
        source_id: 'P-01HX6_4PERS0000000000000A',
        link_kind: 'tag_match',
        display_name: 'Otto',
        source_tags: ['place:cologne'],
        matched_tags: ['place:cologne'],
      }),
    ];
    renderInRouterWithQuery(
      <BacklinksPanel
        backlinks={backlinks}
        targetId="S-01HX6_4SRC00000000000000A"
        targetType="source"
      />,
    );
    expect(screen.queryByRole('button', { name: /Promote tag-match to Evidence/i })).toBeNull();
    // The tag-match group caption still renders so the distinction is preserved.
    expect(screen.getByText(/^Shares (the tag|a tag)/)).toBeInTheDocument();
  });

  it('Story 6.4: clicking the promote button opens the dialog with the matched-tags caption', () => {
    const backlinks: Backlink[] = [
      bl({
        source_id: 'S-01HX6_4SRC00000000000000C',
        link_kind: 'tag_match',
        display_name: 'Census Page',
        source_tags: ['event:1900-census', 'place:cologne'],
        matched_tags: ['event:1900-census', 'place:cologne'],
      }),
    ];
    renderInRouterWithQuery(
      <BacklinksPanel
        backlinks={backlinks}
        targetId="P-01HX6_4PERS0000000000000B"
        targetType="person"
        targetDisplayName="Anna"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Promote tag-match to Evidence/i }));
    // Dialog title + matched-tags chips render.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Promote to Evidence claim/i)).toBeInTheDocument();
    expect(screen.getByText(/Matched on:/i)).toBeInTheDocument();
    // Both matched-tag chips render as separate Chip elements.
    expect(screen.getAllByText('event:1900-census').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('place:cologne').length).toBeGreaterThanOrEqual(1);
  });
});
