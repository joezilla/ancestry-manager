import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfirmDialog } from './ConfirmDialog';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog';

describe('ConfirmDialog (Story 35.13)', () => {
  it('a required reason keeps the confirm disabled until text is typed, then sends it trimmed', () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog title="Reject Anna Reppot" reason={{ required: true }} confirmLabel="Reject" testId="rd" onClose={() => undefined} onConfirm={onConfirm} />);
    expect(screen.getByLabelText(/Reasoning \(required\)/)).toBeTruthy();
    const confirm = screen.getByTestId('rd-confirm') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('rd-text'), { target: { value: '  not the same ship  ' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith('not the same ship');
  });

  it('an optional reason allows an empty confirm; the title names the dialog', () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog title="Approve Anna Reppot" reason={{ required: false }} confirmLabel="Approve" testId="ad" onClose={() => undefined} onConfirm={onConfirm} />);
    expect(screen.getByRole('dialog', { name: 'Approve Anna Reppot' })).toBeTruthy();
    expect(screen.getByLabelText(/Reasoning \(optional\)/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('ad-confirm'));
    expect(onConfirm).toHaveBeenCalledWith('');
  });

  it('seeds the field from initial and counts characters', () => {
    render(<ConfirmDialog title="Why" reason={{ required: true, initial: 'earlier note', counter: true, maxLength: 100 }} confirmLabel="Save" testId="c" onClose={() => undefined} onConfirm={() => undefined} />);
    expect((screen.getByTestId('c-text') as HTMLTextAreaElement).value).toBe('earlier note');
    expect(screen.getByText('12 / 100')).toBeTruthy();
  });

  it('⌘/Ctrl+Enter submits when allowed', () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog title="Why" reason={{ required: true }} confirmLabel="Save" testId="k" onClose={() => undefined} onConfirm={onConfirm} />);
    const field = screen.getByTestId('k-text');
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: 'because' } });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(onConfirm).toHaveBeenCalledWith('because');
  });

  it('managed: a rejected promise is shown and the dialog stays open; success closes it', async () => {
    const onClose = vi.fn();
    let fail = true;
    const onConfirm = vi.fn(async () => {
      if (fail) throw new Error('The branch is gone');
    });
    render(<ConfirmDialog title="Revert" reason={{ required: true }} confirmLabel="Revert" testId="m" onClose={onClose} onConfirm={onConfirm} />);
    fireEvent.change(screen.getByTestId('m-text'), { target: { value: 'wrong merge' } });
    fireEvent.click(screen.getByTestId('m-confirm'));
    expect(await screen.findByText('The branch is gone')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    fail = false;
    fireEvent.click(screen.getByTestId('m-confirm'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('busy blocks closing and confirming; extra actions get the text', () => {
    const onClose = vi.fn();
    render(
      <ConfirmDialog title="Bulk" reason={{ required: false, initial: 'x' }} confirmLabel="Approve 3" testId="b" busy onClose={onClose} onConfirm={() => undefined} extraActions={(t) => <button type="button">retry {t}</button>} />,
    );
    expect((screen.getByTestId('b-confirm') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'retry x' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('confirmDisabled and after', () => {
    render(<ConfirmDialog title="Merge" confirmLabel="Merge" testId="x" confirmDisabled after={<p>Blocked by conflicts</p>} onClose={() => undefined} onConfirm={() => undefined} />);
    expect((screen.getByTestId('x-confirm') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Blocked by conflicts')).toBeTruthy();
  });
});

describe('ConfirmDeleteDialog on ConfirmDialog', () => {
  it('keeps its ids and shows a failed delete', async () => {
    const onClose = vi.fn();
    render(
      <ConfirmDeleteDialog title="Delete the album “Reppot summer”?" onClose={onClose} onConfirm={async () => Promise.reject(new Error(''))}>
        Photos stay.
      </ConfirmDeleteDialog>,
    );
    expect(screen.getByRole('dialog', { name: 'Delete the album “Reppot summer”?' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('confirm-delete'));
    expect(await screen.findByText('Could not delete')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
