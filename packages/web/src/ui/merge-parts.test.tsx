import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ApiError } from '../api';
import { andMore, BranchGoneAlert, changeCounts, deletionsFirst, KeepBranchField, MOVED_REFUSALS, problemLines, refusalCode, STALE_MERGE_REFUSALS, STALE_UPDATE_REFUSALS } from './merge-parts';

/** Story 35.13 — the pieces the merge, update and branch-review dialogs share (invented names). */
const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const err = (extra: Record<string, unknown>) => new ApiError({ problem: { type: 'x', title: 'Not merged', status: 409, detail: 'x', ...extra } as never, request_id: 'x' as never });

describe('merge-parts', () => {
  it('refusal codes: moved, stale merge, stale update', () => {
    expect(refusalCode(err({ code: 'main_moved' }))).toBe('main_moved');
    expect(refusalCode(new Error('x'))).toBeUndefined();
    expect(MOVED_REFUSALS.has('branch_moved')).toBe(true);
    expect(STALE_MERGE_REFUSALS.has('decisions_incomplete')).toBe(true);
    expect(STALE_UPDATE_REFUSALS.has('invalid_resolution')).toBe(true);
    expect(STALE_MERGE_REFUSALS.has('invalid_resolution')).toBe(false);
  });

  it('counts, deletions first, "and N more"', () => {
    expect(changeCounts({ added: 1, modified: 2, deleted: 0 })).toBe('1 added, 2 changed');
    expect(deletionsFirst([{ change: 'added' }, { change: 'deleted' }, { change: 'modified' }]).map((e) => e.change)[0]).toBe('deleted');
    expect(andMore(20)).toBeNull();
    expect(andMore(23)).toBe('and 3 more');
  });

  it('problem lines name the record, never the bare id; a long list ends with "and N more"', () => {
    expect(problemLines(err({ problems: [{ id: P1, code: 'missing_ref', detail: 'refers to nothing' }] }), { [P1]: 'Anna Reppot' })).toEqual(['Anna Reppot: refers to nothing']);
    expect(problemLines(err({ ids: [P1] }))).toEqual(['Unknown person']);
    const many = Array.from({ length: 25 }, () => ({ id: P1, code: 'x' }));
    const lines = problemLines(err({ problems: many }), { [P1]: 'Anna Reppot' });
    expect(lines).toHaveLength(21);
    expect(lines.at(-1)).toBe('and 5 more');
    expect(problemLines(new Error('x'))).toEqual([]);
  });

  it('keep field says what happens to the branch or hypothesis', () => {
    const onChange = vi.fn();
    const { rerender } = render(<KeepBranchField keep={false} onChange={onChange} hypothesis={false} lead="Main gets one change." testId="keep" />);
    expect(screen.getByText('Main gets one change. The branch is then closed; its last state is kept as a tag.')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('keep'));
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<KeepBranchField keep onChange={onChange} hypothesis lead="Main gets one change." testId="keep" />);
    expect(screen.getByLabelText('Keep the hypothesis open')).toBeChecked();
    expect(screen.getByText('Main gets one change. The hypothesis stays.')).toBeInTheDocument();
  });

  it('branch gone alert', () => {
    render(<BranchGoneAlert hypothesis />);
    expect(screen.getByTestId('branch-gone')).toHaveTextContent('This hypothesis is gone: it was discarded or merged elsewhere. Nothing was changed here.');
  });
});
