import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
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

  it('with display_name null, reads "Unknown source", never the bare ID (Rootline 2.0)', () => {
    const backlinks: Backlink[] = [
      bl({ source_id: 'S-01HXSOURCE00000000000000AB', link_kind: 'explicit', display_name: null }),
    ];
    renderInRouter(<BacklinksPanel backlinks={backlinks} />);
    expect(
      screen.getByRole('link', { name: 'Unknown source' }),
    ).toHaveAttribute('href', '/sources/S-01HXSOURCE00000000000000AB');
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


  // Rootline 2.0: records that only share a tag are not listed.
  it('lists direct links only; tag-match rows (from an older server) are ignored', () => {
    renderInRouter(
      <BacklinksPanel
        backlinks={[
          bl({ source_id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X', link_kind: 'explicit', display_name: 'Family Bible' }),
          bl({ source_id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0Y', link_kind: 'tag_match', display_name: 'Shares a tag' }),
        ]}
      />,
    );
    expect(screen.getByRole('link', { name: 'Family Bible' })).toBeInTheDocument();
    expect(screen.queryByText('Shares a tag')).toBeNull();
    expect(screen.queryByText(/Shares the tag/)).toBeNull();
  });
});
