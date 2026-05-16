import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { AcquisitionRecordEditor } from './AcquisitionRecordEditor';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import type { AcquisitionRecord, CustodyChainEntry } from '../person/types';

function renderEditor(props: {
  readonly open: boolean;
  readonly initialRecord?: AcquisitionRecord;
  readonly custodyChain?: CustodyChainEntry[];
  readonly onSubmit?: (record: AcquisitionRecord) => void;
  readonly onCancel?: () => void;
  readonly isSaving?: boolean;
}) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={theme}>
        <AcquisitionRecordEditor
          open={props.open}
          initialRecord={props.initialRecord}
          custodyChain={props.custodyChain ?? []}
          onSubmit={props.onSubmit ?? (() => {})}
          onCancel={props.onCancel ?? (() => {})}
          isSaving={props.isSaving ?? false}
        />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

function makeRecord(o: Partial<AcquisitionRecord> = {}): AcquisitionRecord {
  return {
    id: 'ACQ-01HX5K3J9P0E2VKQ8M2NWNZA01',
    method: 'inheritance',
    created: '2026-05-12T12:00:00.000Z',
    created_by: { kind: 'human' },
    ...o,
  };
}

function makeChainEntry(o: Partial<CustodyChainEntry> = {}): CustodyChainEntry {
  return {
    id: 'REL-01HX5K3J9P0E2VKQ8M2NWNZA02',
    kind: 'owned-by',
    surety: 'medium',
    created: '2026-05-12T12:00:00.000Z',
    created_by: { kind: 'human' },
    ...o,
  };
}

describe('AcquisitionRecordEditor (Story 4.3)', () => {
  it('renders an Add dialog when no initialRecord is provided', () => {
    renderEditor({ open: true });
    expect(screen.getByText(/Add acquisition record/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Add record/i })).toBeTruthy();
  });

  it('on submit, calls onSubmit with a clean payload (only required keys when nothing else is supplied)', () => {
    const onSubmit = vi.fn();
    renderEditor({ open: true, onSubmit });
    fireEvent.click(screen.getByRole('button', { name: /Add record/i }));
    const payload = onSubmit.mock.calls[0]![0] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(
      ['created', 'created_by', 'id', 'method'].sort(),
    );
  });

  it('clears a stale custody_chain_link on open when the linked REL is gone', () => {
    const onSubmit = vi.fn();
    const record = makeRecord({ custody_chain_link: 'REL-01HXSTALE0000000000000000' });
    renderEditor({
      open: true,
      initialRecord: record,
      custodyChain: [makeChainEntry({ id: 'REL-01HXVALID0000000000000000' })],
      onSubmit,
    });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));
    const payload = onSubmit.mock.calls[0]![0] as Record<string, unknown>;
    // The stale link must not survive into the submitted payload.
    expect(payload.custody_chain_link).toBeUndefined();
    expect('custody_chain_link' in payload).toBe(false);
  });

  it('keeps a valid custody_chain_link on open when the linked REL is present', () => {
    const onSubmit = vi.fn();
    const validRel = 'REL-01HXVALID0000000000000000';
    renderEditor({
      open: true,
      initialRecord: makeRecord({ custody_chain_link: validRel }),
      custodyChain: [makeChainEntry({ id: validRel })],
      onSubmit,
    });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));
    const payload = onSubmit.mock.calls[0]![0] as Record<string, unknown>;
    expect(payload.custody_chain_link).toBe(validRel);
  });

  it('Save button is disabled while isSaving is true', () => {
    renderEditor({ open: true, isSaving: true });
    const btn = screen.getByRole('button', { name: /Add record/i });
    expect(btn.hasAttribute('disabled')).toBe(true);
  });

  it('submit is blocked after first click (isSubmitting guard)', () => {
    const onSubmit = vi.fn();
    renderEditor({ open: true, onSubmit });
    const submitBtn = screen.getByRole('button', { name: /Add record/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
