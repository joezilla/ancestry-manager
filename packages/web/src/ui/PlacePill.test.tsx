import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../theme/rootlineTheme';
import { PlacePill } from './PlacePill';

vi.mock('../api/entities', () => ({
  getPlaceById: vi.fn(),
}));

import { getPlaceById } from '../api/entities';

function freshClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
}

function renderWith(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <QueryClientProvider client={freshClient()}>{ui}</QueryClientProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  (getPlaceById as unknown as ReturnType<typeof vi.fn>).mockReset();
});

describe('PlacePill', () => {
  it('renders nothing when placeId is undefined', () => {
    const { container } = renderWith(<PlacePill placeId={undefined} year="1894" />);
    expect(container.textContent).toBe('');
  });

  it('renders the historical name and year tag when a names[] entry matches', async () => {
    (getPlaceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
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
        },
      },
      requestId: 'req',
    });

    renderWith(<PlacePill placeId="PL-X" year="1894" />);
    await waitFor(() => {
      expect(screen.getByText('Skibbereen, Cork, UKGBI')).toBeInTheDocument();
    });
    expect(screen.getByText('(1894)')).toBeInTheDocument();
    // Anchor element points at the place detail route.
    const anchor = screen.getByRole('link');
    expect(anchor.getAttribute('href')).toBe('/places/PL-X');
  });
});
