import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { AcquisitionRecordsList } from './AcquisitionRecordsList';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import type { AcquisitionRecord } from '../person/types';

function renderList(
  records: AcquisitionRecord[],
  onRecordsChange: (next: AcquisitionRecord[]) => void = () => {},
) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={theme}>
        <AcquisitionRecordsList
          records={records}
          custodyChain={[]}
          onRecordsChange={onRecordsChange}
        />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

function makeRecord(overrides: Partial<AcquisitionRecord> = {}): AcquisitionRecord {
  return {
    id: 'ACQ-01HX5K3J9P0E2VKQ8M2NWNZA0X',
    method: 'inheritance',
    created: '2026-05-12T12:00:00.000Z',
    created_by: { kind: 'human' },
    ...overrides,
  };
}

describe('AcquisitionRecordsList (Story 4.3)', () => {
  it('renders the empty state with an "Add acquisition record" primary action', () => {
    renderList([]);
    expect(screen.getByText(/No acquisition records yet/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /add acquisition record/i })).toBeTruthy();
  });

  it('renders a populated record with method chip and backstory text', () => {
    renderList([
      makeRecord({
        id: 'ACQ-01HX5K3J9P0E2VKQ8M2NWNZA01',
        method: 'purchase',
        date: { precision: 'exact', value: '1962-04-01', surety: 'high' },
        location: 'Berlin estate sale',
        backstory: 'Bought at the estate sale of Otto Reppot.',
      }),
    ]);
    expect(screen.getByText(/Purchase/i)).toBeTruthy();
    expect(screen.getByText(/Berlin estate sale/)).toBeTruthy();
    expect(screen.getByText(/Bought at the estate sale of Otto Reppot/)).toBeTruthy();
  });

  it('sorts records by date — earliest first, undated records sink to the bottom', () => {
    renderList([
      makeRecord({
        id: 'ACQ-01HX5K3J9P0E2VKQ8M2NWNZA02',
        method: 'unknown',
        // No date — sorts last.
      }),
      makeRecord({
        id: 'ACQ-01HX5K3J9P0E2VKQ8M2NWNZA03',
        method: 'inheritance',
        date: { precision: 'circa', value: '1980', surety: 'medium' },
      }),
      makeRecord({
        id: 'ACQ-01HX5K3J9P0E2VKQ8M2NWNZA04',
        method: 'purchase',
        date: { precision: 'exact', value: '1962-04-01', surety: 'high' },
      }),
    ]);
    const chips = screen.getAllByText(/Purchase|Inheritance|Unknown/);
    expect(chips[0]?.textContent).toMatch(/Purchase/);
    expect(chips[1]?.textContent).toMatch(/Inheritance/);
    expect(chips[2]?.textContent).toMatch(/Unknown/);
  });

  it('clicking remove opens a confirmation dialog and onRecordsChange fires with the record filtered out', () => {
    const onRecordsChange = vi.fn();
    const record = makeRecord({ id: 'ACQ-01HX5K3J9P0E2VKQ8M2NWNZA05' });
    renderList([record], onRecordsChange);

    fireEvent.click(screen.getByRole('button', { name: /remove acquisition record ACQ/i }));
    expect(screen.getByText(/Remove this acquisition record/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Remove record$/i }));
    expect(onRecordsChange).toHaveBeenCalledWith([]);
  });
});
