import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { CustodyChainTimeline } from './CustodyChainTimeline';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import type { CustodyChainEntry } from '../person/types';

function renderTimeline(
  chain: CustodyChainEntry[],
  onChainChange: (next: CustodyChainEntry[]) => void = () => {},
) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={theme}>
        <CustodyChainTimeline chain={chain} onChainChange={onChainChange} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

function makeEntry(overrides: Partial<CustodyChainEntry> = {}): CustodyChainEntry {
  return {
    id: 'REL-01HX5K3J9P0E2VKQ8M2NWNZA0X',
    kind: 'currently-held-by',
    surety: 'medium',
    created: '2026-05-12T12:00:00.000Z',
    created_by: { kind: 'human' },
    ...overrides,
  };
}

describe('CustodyChainTimeline (Story 4.2)', () => {
  it('renders the empty state with an "Add custody link" primary action', () => {
    renderTimeline([]);
    expect(screen.getByText(/No custody chain recorded yet/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /add custody link/i })).toBeTruthy();
  });

  it('renders a populated chain with its kind chip and date label', () => {
    renderTimeline([
      makeEntry({
        id: 'REL-01HX5K3J9P0E2VKQ8M2NWNZA01',
        kind: 'inherited-by',
        person_name_freeform: 'Otto Reppot',
        from: { precision: 'exact', value: '1962-04-01', surety: 'high' },
      }),
    ]);
    expect(screen.getByText(/Inherited by/i)).toBeTruthy();
    expect(screen.getByText('Otto Reppot')).toBeTruthy();
  });

  it('sorts entries chronologically — earliest first, open-ended `from` to the start', () => {
    renderTimeline([
      makeEntry({
        id: 'REL-01HX5K3J9P0E2VKQ8M2NWNZA02',
        kind: 'currently-held-by',
        from: { precision: 'exact', value: '2010-06-15', surety: 'high' },
      }),
      makeEntry({
        id: 'REL-01HX5K3J9P0E2VKQ8M2NWNZA03',
        kind: 'made-by',
        // No `from` → sorts to the start.
      }),
      makeEntry({
        id: 'REL-01HX5K3J9P0E2VKQ8M2NWNZA04',
        kind: 'inherited-by',
        from: { precision: 'exact', value: '1962-04-01', surety: 'high' },
      }),
    ]);
    const chips = screen.getAllByText(/Made by|Inherited by|Currently held by/);
    expect(chips[0]?.textContent).toMatch(/Made by/);
    expect(chips[1]?.textContent).toMatch(/Inherited by/);
    expect(chips[2]?.textContent).toMatch(/Currently held by/);
  });

  it('clicking remove opens a confirmation dialog and onChainChange fires with the entry filtered out', () => {
    const onChainChange = vi.fn();
    const entry = makeEntry({ id: 'REL-01HX5K3J9P0E2VKQ8M2NWNZA05' });
    renderTimeline([entry], onChainChange);

    fireEvent.click(screen.getByRole('button', { name: /remove custody-chain entry REL/i }));
    expect(screen.getByText(/Remove this custody-chain entry/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Remove from chain$/i }));
    expect(onChainChange).toHaveBeenCalledWith([]);
  });
});
