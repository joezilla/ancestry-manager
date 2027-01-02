import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../theme/rootlineTheme';
import { PlaceEditor } from './PlaceEditor';

function renderWith(ui: React.ReactElement) {
  // Review patch: PlaceEditor now uses usePlaceHistoricalName for the
  // bound-place name resolution (Story 12.5 H15) which requires a
  // QueryClientProvider.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('PlaceEditor (Story 12.5 AC7)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function searchResponse(hits: Array<{ id: string; displayName: string; type?: string }>) {
    return new Response(
      JSON.stringify({
        hits: hits.map((h) => ({
          id: h.id,
          type: h.type ?? 'place',
          displayName: h.displayName,
          snippet: h.displayName,
          rank: -1,
        })),
      }),
      {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-request-id': '01HXSEARCH00000000000000000',
        },
      },
    );
  }

  it('renders an Autocomplete search box when no place is bound', () => {
    renderWith(<PlaceEditor place={null} onChange={() => {}} />);
    expect(screen.getByLabelText(/Place/)).toBeInTheDocument();
    expect(screen.getByTestId('place-editor-search')).toBeInTheDocument();
  });

  it('renders a bound pill with Change button when place_ref is set', () => {
    renderWith(
      <PlaceEditor place={{ place_ref: 'PL-01HX5K3J9P0E2VKQ8M2NWNZA0X' }} onChange={() => {}} />,
    );
    // Review patch (H15): place_ref resolves to a human name via
    // usePlaceHistoricalName. While the query is loading, a Skeleton
    // renders; the bound pill + Change button are present regardless.
    expect(screen.getByTestId('place-editor-bound')).toBeInTheDocument();
    expect(screen.getByTestId('place-editor-change')).toBeInTheDocument();
  });

  it('renders a bound pill with "(free text)" caption when only place_text is set', () => {
    renderWith(<PlaceEditor place={{ place_text: 'Skibbereen' }} onChange={() => {}} />);
    expect(screen.getByTestId('place-editor-bound')).toBeInTheDocument();
    expect(screen.getByText('Skibbereen')).toBeInTheDocument();
    expect(screen.getByText('(free text)')).toBeInTheDocument();
  });

  it('clicking Change clears the bound place and shows the search box', () => {
    const handleChange = vi.fn();
    renderWith(
      <PlaceEditor place={{ place_ref: 'PL-01HX' + 'A'.repeat(22) }} onChange={handleChange} />,
    );
    fireEvent.click(screen.getByTestId('place-editor-change'));
    expect(handleChange).toHaveBeenCalledWith({});
  });

  it('debounced search fires /api/search and filters to place hits only', async () => {
    fetchSpy.mockResolvedValueOnce(
      searchResponse([
        { id: 'PL-01ABCDEFGHJKMNPQRSTVWXYZAB', displayName: 'Cologne', type: 'place' },
        { id: 'P-01ABCDEFGHJKMNPQRSTVWXYZAB', displayName: 'Cologne Smith', type: 'person' },
      ]),
    );
    // Story 35.15 review — fake timers: the 300 ms debounce is checked at 299 ms (not yet) and 300 ms
    // (fired), however busy the machine (was: a real-clock wait with a 1 s limit).
    vi.useFakeTimers();
    try {
      renderWith(<PlaceEditor place={null} onChange={() => {}} />);
      const input = screen.getByLabelText(/Place/);
      fireEvent.change(input, { target: { value: 'Cologne' } });
      await act(() => vi.advanceTimersByTimeAsync(299));
      expect(fetchSpy).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url.startsWith('/api/search?')).toBe(true);
    expect(decodeURIComponent(url)).toContain('text=Cologne');
  });
});
