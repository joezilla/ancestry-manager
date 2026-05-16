import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { CustodyChainEditor } from './CustodyChainEditor';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import type { CustodyChainEntry } from '../person/types';

function renderEditor(props: {
  readonly open: boolean;
  readonly initialEntry?: CustodyChainEntry;
  readonly onSubmit?: (entry: CustodyChainEntry) => void;
  readonly onCancel?: () => void;
  readonly isSaving?: boolean;
}) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={theme}>
        <CustodyChainEditor
          open={props.open}
          initialEntry={props.initialEntry}
          onSubmit={props.onSubmit ?? (() => {})}
          onCancel={props.onCancel ?? (() => {})}
          isSaving={props.isSaving ?? false}
        />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

function makeEntry(o: Partial<CustodyChainEntry> = {}): CustodyChainEntry {
  return {
    id: 'REL-01HX5K3J9P0E2VKQ8M2NWNZA01',
    kind: 'owned-by',
    surety: 'medium',
    created: '2026-05-12T12:00:00.000Z',
    created_by: { kind: 'human' },
    ...o,
  };
}

describe('CustodyChainEditor (Story 4.2)', () => {
  it('does not render when open is false', () => {
    renderEditor({ open: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders an Add dialog when no initialEntry is provided', () => {
    renderEditor({ open: true });
    expect(screen.getByText(/Add custody-chain entry/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Add to chain/i })).toBeTruthy();
  });

  it('renders an Edit dialog when initialEntry is provided', () => {
    renderEditor({ open: true, initialEntry: makeEntry() });
    expect(screen.getByText(/Edit custody-chain entry/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Save changes/i })).toBeTruthy();
  });

  it('on submit, calls onSubmit with a payload that has no undefined-valued keys', () => {
    const onSubmit = vi.fn();
    renderEditor({ open: true, onSubmit });
    fireEvent.click(screen.getByRole('button', { name: /Add to chain/i }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const payload = onSubmit.mock.calls[0]![0] as Record<string, unknown>;
    // The clean-payload pattern: only required keys present when nothing optional was supplied.
    expect(Object.keys(payload).sort()).toEqual(
      ['created', 'created_by', 'id', 'kind', 'surety'].sort(),
    );
  });

  it('strips `to` when kind is currently-held-by', () => {
    const onSubmit = vi.fn();
    renderEditor({
      open: true,
      initialEntry: makeEntry({
        kind: 'currently-held-by',
        // Even if `to` is in the initial entry, the editor must drop it on submit.
        to: { precision: 'exact', value: '2099-01-01', surety: 'medium' },
      }),
      onSubmit,
    });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));
    const payload = onSubmit.mock.calls[0]![0] as Record<string, unknown>;
    expect(payload.to).toBeUndefined();
    expect('to' in payload).toBe(false);
  });

  it('rejects a malformed evidence_refs line with an inline error', () => {
    const onSubmit = vi.fn();
    renderEditor({ open: true, onSubmit });
    const refsField = screen.getByLabelText(/Evidence refs/i);
    fireEvent.change(refsField, { target: { value: 'not-a-valid-ref' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to chain/i }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/doesn't match S-<ULID>#EV-<ULID>/i)).toBeTruthy();
  });

  it('Save button is disabled while isSaving is true', () => {
    renderEditor({ open: true, isSaving: true });
    const btn = screen.getByRole('button', { name: /Add to chain/i });
    expect(btn.hasAttribute('disabled')).toBe(true);
  });

  it('Cancel calls onCancel; submit is blocked after first click (isSubmitting guard)', () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    renderEditor({ open: true, onSubmit, onCancel });
    const submitBtn = screen.getByRole('button', { name: /Add to chain/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    expect(onCancel).toHaveBeenCalled();
  });
});
