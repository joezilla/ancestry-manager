import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { useState } from 'react';
import type { MergeConflict, MergeResolution } from '../../api/branches';
import { MergeConflictField } from './MergeConflictField';

/** Story 29.7 — one conflict: keep main's, take the branch's, or edit (invented names). */
function Harness({ conflict, spy, names }: { conflict: MergeConflict; spy: (r: MergeResolution | undefined) => void; names?: Record<string, string> }) {
  const [v, setV] = useState<MergeResolution | undefined>(undefined);
  return (
    <MemoryRouter>
      <MergeConflictField conflict={conflict} idBase="x" value={v} {...(names ? { names } : {})} onChange={(r) => (setV(r), spy(r))} />
    </MemoryRouter>
  );
}

describe('MergeConflictField', () => {
  it('shows both sides and the base; picks main, the branch or an edited value', () => {
    const spy = vi.fn();
    render(<Harness spy={spy} conflict={{ path: '/display_name', base: 'Anna', main: 'Anna K.', branch: 'Anna Keller' }} />);
    const field = screen.getByTestId('conflict-/display_name');
    expect(field).toHaveTextContent('display_name');
    expect(field).toHaveTextContent('Anna K.');
    expect(field).toHaveTextContent('Anna Keller');
    fireEvent.click(screen.getByTestId('x-conflict-main'));
    expect(spy).toHaveBeenLastCalledWith('main');
    fireEvent.click(screen.getByTestId('x-conflict-branch'));
    expect(spy).toHaveBeenLastCalledWith('branch');
    fireEvent.click(screen.getByTestId('x-conflict-edit'));
    expect(spy).toHaveBeenLastCalledWith({ value: 'Anna Keller' });
    fireEvent.change(screen.getByTestId('x-conflict-text'), { target: { value: '' } });
    expect(spy).toHaveBeenLastCalledWith({ value: null });
    fireEvent.click(screen.getByText('Clear choice'));
    expect(spy).toHaveBeenLastCalledWith(undefined);
  });

  it('the whole record and lists take main or the branch only', () => {
    render(<Harness spy={vi.fn()} conflict={{ path: 'entity', base: {}, main: null, branch: { a: 1 } }} />);
    expect(screen.getByText('The whole record')).toBeInTheDocument();
    expect(screen.getByText('Deleted')).toBeInTheDocument();
    expect(screen.queryByTestId('x-conflict-edit')).toBeNull();
  });

  it('notes are edited as text', () => {
    const spy = vi.fn();
    render(<Harness spy={spy} conflict={{ path: 'body', base: 'one', main: 'one two', branch: 'one three' }} />);
    expect(screen.getByText('Notes')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('x-conflict-edit'));
    fireEvent.change(screen.getByTestId('x-conflict-text'), { target: { value: 'one two three' } });
    expect(spy).toHaveBeenLastCalledWith({ value: 'one two three' });
  });

  it('review 29.7: record ids show as names and are not typed', () => {
    const a = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
    const b = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';
    render(<Harness spy={vi.fn()} names={{ [a]: 'Ida Lund', [b]: 'Ole Lund' }} conflict={{ path: '/father', base: null, main: a, branch: b }} />);
    const field = screen.getByTestId('conflict-/father');
    expect(field).toHaveTextContent('Ida Lund');
    expect(field).toHaveTextContent('Ole Lund');
    expect(screen.queryByTestId('x-conflict-edit')).toBeNull();
  });

  it('review 29.7: the base of a whole-record conflict reads Present', () => {
    render(<Harness spy={vi.fn()} conflict={{ path: 'entity', base: 'present', main: null, branch: 'present' }} />);
    expect(screen.getByText('Present')).toBeInTheDocument();
  });

  it('review 35.9: the server\'s words for a whole-record conflict: "deleted" is Deleted, "changed" is kept; unreadable files', () => {
    const { unmount } = render(<Harness spy={vi.fn()} conflict={{ path: 'entity', base: 'present', main: 'deleted', branch: 'changed' }} />);
    const field = screen.getByTestId('conflict-entity');
    expect(within(screen.getByTestId('x-conflict-main').closest('label')!).getByText('Deleted')).toBeInTheDocument();
    expect(within(screen.getByTestId('x-conflict-branch').closest('label')!).getByText('Kept, with its changes')).toBeInTheDocument();
    expect(field).toHaveTextContent('Before both changes:Present');
    unmount();
    render(<Harness spy={vi.fn()} conflict={{ path: 'entity', base: 'readable', main: 'unreadable', branch: 'readable' }} />);
    expect(within(screen.getByTestId('x-conflict-main').closest('label')!).getByText('Can’t be read')).toBeInTheDocument();
    expect(within(screen.getByTestId('x-conflict-branch').closest('label')!).getByText('Readable')).toBeInTheDocument();
  });

  it('review 35.9: Enter in a one-line edit is kept from submitting a form', () => {
    const submit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={submit}>
        <Harness spy={vi.fn()} conflict={{ path: '/display_name', base: 'Anna', main: 'Anna K.', branch: 'Anna Keller' }} />
      </form>,
    );
    fireEvent.click(screen.getByTestId('x-conflict-edit'));
    const input = screen.getByTestId('x-conflict-text');
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('review 29.7: an emptied translation says it is removed', () => {
    render(<Harness spy={vi.fn()} conflict={{ path: 'file:translations/AT-01/de.md', base: 'a', main: 'b', branch: 'c' }} />);
    fireEvent.click(screen.getByTestId('x-conflict-edit'));
    expect(screen.getByText('Leave it empty to remove the translation.')).toBeInTheDocument();
  });
});
