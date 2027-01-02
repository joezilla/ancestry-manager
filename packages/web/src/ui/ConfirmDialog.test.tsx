import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

describe('ConfirmDialog review fixes (35.13 code review)', () => {
  const backdrop = () => document.querySelector('.MuiBackdrop-root') as HTMLElement;

  it('sets no length limit unless the caller gives one (a paste is never cut silently)', () => {
    render(<ConfirmDialog title="Reject" reason={{ required: true }} confirmLabel="Reject" testId="n" onClose={() => undefined} onConfirm={() => undefined} />);
    expect(screen.getByTestId('n-text').getAttribute('maxlength')).toBeNull();
  });

  it('⌘/Ctrl+Enter submits only from the reasoning field: not from a button, not in a plain confirm, not on key repeat', () => {
    const onConfirm = vi.fn();
    const { unmount } = render(<ConfirmDialog title="Why" reason={{ required: true, initial: 'seeded' }} confirmLabel="Save" testId="k" onClose={() => undefined} onConfirm={onConfirm} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Enter', metaKey: true });
    fireEvent.keyDown(screen.getByTestId('k-text'), { key: 'Enter', metaKey: true, repeat: true });
    expect(onConfirm).not.toHaveBeenCalled();
    unmount();
    render(<ConfirmDeleteDialog title="Delete the album “Reppot summer”?" onClose={() => undefined} onConfirm={onConfirm}>Photos stay.</ConfirmDeleteDialog>);
    fireEvent.keyDown(screen.getByTestId('confirm-delete'), { key: 'Enter', metaKey: true });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Enter', ctrlKey: true });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('a second press before the first one settles does not confirm twice', () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog title="Why" reason={{ required: true, initial: 'because' }} confirmLabel="Save" testId="d" onClose={() => undefined} onConfirm={onConfirm} />);
    const field = screen.getByTestId('d-text');
    act(() => {
      fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
      fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('a synchronous throw from onConfirm is shown in the dialog', () => {
    render(
      <ConfirmDialog
        title="Discard"
        reason={{ required: true, initial: 'x' }}
        confirmLabel="Discard"
        testId="t"
        onClose={() => undefined}
        onConfirm={() => {
          throw new Error('Say why the branch is discarded.');
        }}
      />,
    );
    fireEvent.click(screen.getByTestId('t-confirm'));
    expect(screen.getByText('Say why the branch is discarded.')).toBeTruthy();
  });

  it('a new `initial` while open keeps what was typed', () => {
    const props = { title: 'Reject', confirmLabel: 'Reject', testId: 'i', onClose: () => undefined, onConfirm: () => undefined };
    const { rerender } = render(<ConfirmDialog {...props} reason={{ required: true, initial: 'old note' }} />);
    fireEvent.change(screen.getByTestId('i-text'), { target: { value: 'my long reason' } });
    rerender(<ConfirmDialog {...props} reason={{ required: true, initial: 'refetched note' }} />);
    expect((screen.getByTestId('i-text') as HTMLTextAreaElement).value).toBe('my long reason');
    // Closed and opened again: the seed applies.
    rerender(<ConfirmDialog {...props} open={false} reason={{ required: true, initial: 'refetched note' }} />);
    rerender(<ConfirmDialog {...props} open reason={{ required: true, initial: 'refetched note' }} />);
    expect((screen.getByTestId('i-text') as HTMLTextAreaElement).value).toBe('refetched note');
  });

  it('a backdrop click does not throw typed reasoning away; Escape and Cancel still close', () => {
    const onClose = vi.fn();
    render(<ConfirmDialog title="Merge" reason={{ required: true }} confirmLabel="Merge" testId="bd" onClose={onClose} onConfirm={() => undefined} />);
    fireEvent.click(backdrop());
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByTestId('bd-text'), { target: { value: 'a long merge rationale' } });
    fireEvent.click(backdrop());
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('the consequence text describes the dialog (aria-describedby)', () => {
    render(
      <ConfirmDeleteDialog title="Delete the album “Reppot summer”?" onClose={() => undefined} onConfirm={async () => undefined}>
        This can’t be undone.
      </ConfirmDeleteDialog>,
    );
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('This can’t be undone.');
  });

  it('does not call onClose again when the caller closed it itself', async () => {
    const onClose = vi.fn();
    let finish: () => void = () => undefined;
    const props = { title: 'Revert', confirmLabel: 'Revert', testId: 'c2', onClose, onConfirm: () => new Promise<void>((r) => (finish = r)) };
    const { rerender } = render(<ConfirmDialog {...props} open />);
    fireEvent.click(screen.getByTestId('c2-confirm'));
    rerender(<ConfirmDialog {...props} open={false} />);
    await act(async () => finish());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('its form is a flex column, so the actions stay pinned when the content scrolls', () => {
    render(<ConfirmDialog title="Bulk" reason={{ required: false }} confirmLabel="Approve" testId="f" onClose={() => undefined} onConfirm={() => undefined} />);
    const form = screen.getByRole('dialog').querySelector('form') as HTMLFormElement;
    expect(form.style.display).toBe('flex');
    expect(form.style.flexDirection).toBe('column');
    expect(form.style.minHeight).toBe('0px');
  });
});
