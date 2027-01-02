import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { PlacePill } from './PlacePill';
import type { PlaceResponse } from '../features/person/types';
import { mockFetch, problem, reply } from '../test-utils/fetch';
import { renderWithProviders } from '../test-utils/render';

// The real API client runs against a stubbed fetch (no vi.mock of api/entities); mockFetch
// restores fetch itself and fails a test that asked a route it has no handler for.

const skibbereen: PlaceResponse = {
  frontmatter: {
    id: 'PL-X',
    type: 'place',
    display_name: 'Skibbereen, Co. Cork, Ireland',
    names: [
      {
        name: 'Skibbereen, Cork, UKGBI',
        from: { precision: 'exact', value: '1801', surety: 'medium' },
        to: { precision: 'exact', value: '1922', surety: 'medium' },
      },
    ],
  } as PlaceResponse['frontmatter'],
  body: '',
};

describe('PlacePill', () => {
  it('renders nothing when placeId is undefined (and asks nothing)', () => {
    const api = mockFetch();
    const { container } = renderWithProviders(<PlacePill placeId={undefined} year="1894" />);
    expect(container.textContent).toBe('');
    expect(api.calls).toEqual([]);
  });

  it('renders the historical name and year tag when a names[] entry matches', async () => {
    const api = mockFetch({ 'GET /api/get_entity': () => reply<PlaceResponse>(skibbereen) });

    renderWithProviders(<PlacePill placeId="PL-X" year="1894" />);
    await waitFor(() => {
      expect(screen.getByText('Skibbereen, Cork, UKGBI')).toBeInTheDocument();
    });
    expect(screen.getByText('(1894)')).toBeInTheDocument();
    // Anchor element points at the place detail route.
    const anchor = screen.getByRole('link');
    expect(anchor.getAttribute('href')).toBe('/places/PL-X');
    expect(api.callsTo('GET /api/get_entity').map((c) => c.query.get('id'))).toEqual(['PL-X']);
  });

  it('renders nothing when the place cannot be loaded', async () => {
    const api = mockFetch({ 'GET /api/get_entity': () => problem(404, 'Not found') });
    const { container } = renderWithProviders(<PlacePill placeId="PL-GONE" year="1894" />);
    await waitFor(() => expect(api.calls).toHaveLength(1));
    // The 404 came from the place route itself, not from a route nobody answers.
    expect(api.callsTo('GET /api/get_entity').map((c) => c.query.get('id'))).toEqual(['PL-GONE']);
    await waitFor(() => expect(screen.queryByTestId('place-pill-skeleton')).toBeNull());
    expect(container.textContent).toBe('');
  });
});
