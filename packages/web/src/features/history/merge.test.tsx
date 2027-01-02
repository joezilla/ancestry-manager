import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router';
import type { BranchList, MergeInfo, MergePlan } from '../../api/branches';

vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  getBranches: vi.fn(),
  planBranchMerge: vi.fn(),
  mergeBranch: vi.fn(),
  updateBranchFromMain: vi.fn(),
  planBranchUpdate: vi.fn(),
  undoMerge: vi.fn(() => Promise.resolve({ data: { status: 'undone', commit: 'c', undone_ids: [] }, request_id: 'x' })),
  getMerges: vi.fn(() => Promise.resolve({ data: { merges: [] }, request_id: 'x' })),
}));
vi.mock('../../api/snapshots', async (orig) => {
  const real = await orig<typeof import('../../api/snapshots')>();
  return { ...real, useSnapshotsResult: () => ({ list: [], error: null }), useSnapshots: () => [] };
});
vi.mock('../../api/diff', async (orig) => ({
  ...(await orig<object>()),
  getBranchChanges: vi.fn(() => Promise.resolve({ data: { branch: 'dev', from_sha: 'a', to_sha: 'b', changes: [], names: {}, next_cursor: null }, request_id: 'x' })),
}));

import * as api from '../../api/branches';
import { ApiError } from '../../api';
import { HistoryPage } from './HistoryPage';
import { MergeDialog } from './HistoryDialogs';
import { useBranchStore } from '../../branch/branch-store';
import { useSession } from '../../auth/session-store';
import { useToastStore } from '../smart-groups';
import { existingQueryClient, getQueryClient } from '../../api/query-client';

/** Story 29.6 — Merge into main…, Update from main, and the Merges list on main's page (invented names). */
const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const P2 = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';
const TIP = 'a'.repeat(40);
const branches = (behind = 0): BranchList => ({
  branches: [
    { name: 'main', ahead: 0, behind: 0, open: true },
    { name: 'dev', ahead: 2, behind, open: false, title: 'Holm letters', kind: 'plain', review: null, pending_proposals: 0, yours: true },
  ],
});
const plan = (conflicts = false): MergePlan => ({
  status: 'preview',
  branch: 'dev',
  tip: TIP,
  main: 'b'.repeat(40),
  merge_base: 'c'.repeat(40),
  entries: [
    { id: P1, type: 'person', name: 'Ida Holm', change: 'added', main_changed: false, branch_changed: true, conflicts: [] },
    { id: P2, type: 'person', name: 'Karl Holm', change: 'modified', main_changed: conflicts, branch_changed: true, conflicts: conflicts ? [{ path: '/display_name', base: 'K', main: 'K1', branch: 'K2' }] : [] },
  ],
  counts: { total: 2, with_conflicts: conflicts ? 1 : 0, added: 1, deleted: 0, modified: 1 },
  ignored_paths: 0,
});

function Where() {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
}
function renderAt(url: string) {
  useBranchStore.getState().setViewed(new URLSearchParams(url.split('?')[1] ?? '').get('branch') ?? 'main');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <HistoryPage />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useBranchStore.getState().setViewed('main');
});

describe('Merge into main… (Story 29.6)', () => {
  it('runs the dry run first, needs a reason, merges with the tip and goes to main', async () => {
    mock(api.getBranches).mockResolvedValue(ok(branches()));
    mock(api.planBranchMerge).mockResolvedValue(ok(plan()));
    mock(api.mergeBranch).mockResolvedValue(ok({ status: 'merged', branch: 'dev', merge_commit: 'd'.repeat(40), merged_tag: 'merged/dev/x', branch_deleted: true, approved: [P1, P2], rejected: [], written: 2 }));
    renderAt('/history?branch_name=dev');
    fireEvent.click(await screen.findByTestId('branch-merge'));
    const dialog = await screen.findByTestId('merge-dialog');
    expect(await within(dialog).findByTestId('merge-counts')).toHaveTextContent('2 records changed on this branch: 1 added, 1 changed.');
    expect(api.planBranchMerge).toHaveBeenCalledWith('dev');
    expect(within(dialog).getByTestId('merge-save')).toBeDisabled();
    // review 29.6 — the records approved are listed, names first
    const records = within(dialog).getByTestId('merge-records');
    expect(records).toHaveTextContent('Karl Holm · Changed');
    expect(records).toHaveTextContent('Ida Holm · Added');
    fireEvent.change(within(dialog).getByTestId('merge-reasoning'), { target: { value: 'Both sourced' } });
    fireEvent.click(within(dialog).getByTestId('merge-save'));
    await waitFor(() => expect(api.mergeBranch).toHaveBeenCalledWith({ name: 'dev', all: 'approve', reasoning: 'Both sourced', keep_branch: false, tip: TIP, main: 'b'.repeat(40) }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/history?branch_name=main'));
    expect(useToastStore.getState().message).toBe('“Holm letters” merged into main');
  });

  it('story 35.13: the branch discarded elsewhere while the dialog is open: the dialog stays and says so; closing shows not found', async () => {
    mock(api.getBranches).mockResolvedValue(ok(branches()));
    mock(api.planBranchMerge).mockResolvedValue(ok(plan()));
    useBranchStore.getState().setViewed('main');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/history?branch_name=dev']}>
          <HistoryPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByTestId('branch-merge'));
    const dialog = await screen.findByTestId('merge-dialog');
    await within(dialog).findByTestId('merge-counts');
    mock(api.getBranches).mockResolvedValue(ok({ branches: [branches().branches[0]!] }));
    await qc.invalidateQueries();
    expect(await within(dialog).findByTestId('branch-gone')).toHaveTextContent('This branch is gone');
    fireEvent.change(within(dialog).getByTestId('merge-reasoning'), { target: { value: 'Both sourced' } });
    expect(within(dialog).getByTestId('merge-save')).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Branch not found')).toBeInTheDocument();
    expect(api.mergeBranch).not.toHaveBeenCalled();
  });

  it('review 35.13: the discard dialog is held too: the typed reason stays, the gone notice shows, Discard is off', async () => {
    mock(api.getBranches).mockResolvedValue(ok(branches()));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/history?branch_name=dev']}>
          <HistoryPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByTestId('history-more'));
    fireEvent.click(screen.getByTestId('branch-discard'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByTestId('branch-discard-reason'), { target: { value: 'Invented test letters, not needed' } });
    mock(api.getBranches).mockResolvedValue(ok({ branches: [branches().branches[0]!] }));
    await qc.invalidateQueries();
    expect(await within(dialog).findByTestId('branch-gone')).toHaveTextContent('This branch is gone');
    expect((within(dialog).getByTestId('branch-discard-reason') as HTMLTextAreaElement).value).toBe('Invented test letters, not needed');
    expect(within(dialog).getByTestId('confirm-delete')).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Branch not found')).toBeInTheDocument();
  });

  it('review 35.13: a merge that landed closes the dialog even when the refresh after it fails (never "gone … nothing changed")', async () => {
    mock(api.planBranchMerge).mockResolvedValue(ok(plan()));
    mock(api.mergeBranch).mockResolvedValue(ok({ status: 'merged', branch: 'dev', merge_commit: 'd'.repeat(40), merged_tag: 'merged/dev/x', branch_deleted: true, approved: [P1, P2], rejected: [], written: 2 }));
    const onClose = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MergeDialog name="dev" title="Holm letters" onClose={onClose} onMerged={() => Promise.reject(new Error('refresh failed'))} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const dialog = await screen.findByTestId('merge-dialog');
    await within(dialog).findByTestId('merge-counts');
    fireEvent.change(within(dialog).getByTestId('merge-reasoning'), { target: { value: 'Both sourced' } });
    fireEvent.click(within(dialog).getByTestId('merge-save'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('merge-error')).toBeNull();
  });

  it('review 35.13: a backdrop click keeps a typed merge reason; Escape still closes; buttons are 40 px', async () => {
    mock(api.planBranchMerge).mockResolvedValue(ok(plan()));
    const onClose = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <MergeDialog name="dev" title="Holm letters" onClose={onClose} onMerged={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const dialog = await screen.findByTestId('merge-dialog');
    await within(dialog).findByTestId('merge-counts');
    fireEvent.change(within(dialog).getByTestId('merge-reasoning'), { target: { value: 'A long rationale' } });
    fireEvent.click(document.querySelector('.MuiBackdrop-root')!);
    expect(onClose).not.toHaveBeenCalled();
    expect(within(dialog).getByTestId('merge-save')).toHaveStyle({ minHeight: '40px' });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('names the records with conflicts and does not merge', async () => {
    mock(api.getBranches).mockResolvedValue(ok(branches()));
    mock(api.planBranchMerge).mockResolvedValue(ok(plan(true)));
    renderAt('/history?branch_name=dev');
    fireEvent.click(await screen.findByTestId('branch-merge'));
    const alert = await screen.findByTestId('merge-conflicts');
    expect(alert).toHaveTextContent('Karl Holm · 1 conflict');
    expect(screen.queryByTestId('merge-reasoning')).toBeNull();
    expect(screen.getByTestId('merge-save')).toBeDisabled();
    // Story 29.7 — the records are decided field by field in the review queue
    fireEvent.click(within(alert).getByTestId('merge-review-link'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/review-queue/branch?name=dev'));
  });

  it('shows the problems of a refused merge', async () => {
    mock(api.getBranches).mockResolvedValue(ok(branches()));
    mock(api.planBranchMerge).mockResolvedValue(ok(plan()));
    mock(api.mergeBranch).mockRejectedValue(new ApiError({ problem: { type: 'x', title: 'Not merged', status: 422, detail: 'merge_invalid: the merged archive would have 1 problem', problems: [{ id: P1, code: 'missing_ref', detail: 'refers to a record that is nowhere' }] } as never, request_id: 'x' as never }));
    renderAt('/history?branch_name=dev');
    fireEvent.click(await screen.findByTestId('branch-merge'));
    fireEvent.change(await screen.findByTestId('merge-reasoning'), { target: { value: 'x' } });
    fireEvent.click(screen.getByTestId('merge-save'));
    const err = await screen.findByTestId('merge-error');
    expect(err).toHaveTextContent('refers to a record that is nowhere');
  });

  it('fetches the plan again when the branch moved since the dry run', async () => {
    mock(api.getBranches).mockResolvedValue(ok(branches()));
    mock(api.planBranchMerge).mockResolvedValue(ok(plan()));
    mock(api.mergeBranch).mockRejectedValue(new ApiError({ problem: { type: 'x', title: 'Not merged', status: 409, detail: 'branch "dev" changed since it was reviewed', code: 'branch_moved' } as never, request_id: 'x' as never }));
    renderAt('/history?branch_name=dev');
    fireEvent.click(await screen.findByTestId('branch-merge'));
    fireEvent.change(await screen.findByTestId('merge-reasoning'), { target: { value: 'x' } });
    fireEvent.click(screen.getByTestId('merge-save'));
    await screen.findByTestId('merge-error');
    await waitFor(() => expect(api.planBranchMerge).toHaveBeenCalledTimes(2));
  });

  it('lists the first 50 records with a way to show all, and names unknown records by type', async () => {
    const many = plan();
    many.entries = Array.from({ length: 60 }, (_, i) => ({ id: `P-01AAAAAAAAAAAAAAAAAAAAA${String(i).padStart(3, '0')}`, type: 'person', name: i === 0 ? null : `Person ${i}`, change: 'added' as const, main_changed: false, branch_changed: true, conflicts: [] }));
    mock(api.getBranches).mockResolvedValue(ok(branches()));
    mock(api.planBranchMerge).mockResolvedValue(ok(many));
    renderAt('/history?branch_name=dev');
    fireEvent.click(await screen.findByTestId('branch-merge'));
    const records = await screen.findByTestId('merge-records');
    expect(records.querySelectorAll('li')).toHaveLength(50);
    expect(records).toHaveTextContent('Unknown person · Added');
    fireEvent.click(screen.getByTestId('merge-records-all'));
    expect(screen.getByTestId('merge-records').querySelectorAll('li')).toHaveLength(60);
  });

  it('is not offered without approve, nor while proposals wait', async () => {
    const b = branches();
    b.branches[1] = { ...b.branches[1]!, pending_proposals: 1 };
    mock(api.getBranches).mockResolvedValue(ok(b));
    renderAt('/history?branch_name=dev');
    await screen.findByTestId('branch-pending');
    expect(screen.queryByTestId('branch-merge')).toBeNull();
    const before = useSession.getState();
    useSession.setState({ mode: 'auth', user: { username: 'schreiber', role: 'editor' } as never });
    try {
      mock(api.getBranches).mockResolvedValue(ok(branches()));
      renderAt('/history?branch_name=dev');
      await screen.findAllByTestId('branch-detail');
      expect(screen.queryByTestId('branch-merge')).toBeNull();
    } finally {
      useSession.setState(before, true);
    }
  });
});

describe('Update from main (Story 29.6; dialog since 35.9)', () => {
  it('is offered when main is ahead, from the alert and the ⋯ menu, and opens the update dialog', async () => {
    mock(api.getBranches).mockResolvedValue(ok(branches(2)));
    mock(api.planBranchUpdate).mockResolvedValue(ok({ ...plan(false), entries: [plan(false).entries[0]!], counts: { total: 1, with_conflicts: 0, added: 1, deleted: 0, modified: 0 } }));
    mock(api.updateBranchFromMain).mockResolvedValueOnce(ok({ status: 'updated', branch: 'dev', commit: 'e', updated: [P1] }));
    renderAt('/history?branch_name=dev');
    fireEvent.click(await screen.findByTestId('branch-update-inline'));
    expect(await screen.findByTestId('update-dialog')).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('update-save'));
    await waitFor(() => expect(api.updateBranchFromMain).toHaveBeenCalledWith({ name: 'dev', resolutions: {}, tip: TIP, main: 'b'.repeat(40) }, { request_id: expect.any(String) }));
    await waitFor(() => expect(useToastStore.getState().message).toBe('Brought main’s changes into “Holm letters”'));
    await waitFor(() => expect(screen.queryByTestId('update-dialog')).toBeNull());
    fireEvent.click(screen.getByTestId('history-more'));
    fireEvent.click(screen.getByTestId('branch-update'));
    expect(await screen.findByTestId('update-dialog')).toBeInTheDocument();
  });

  it('review 35.9 (#8): updating the branch being viewed keeps its cache client (refreshed, not dropped)', async () => {
    mock(api.getBranches).mockResolvedValue(ok(branches(2)));
    mock(api.planBranchUpdate).mockResolvedValue(ok({ ...plan(false), entries: [], counts: { total: 0, with_conflicts: 0, added: 0, deleted: 0, modified: 0 } }));
    mock(api.updateBranchFromMain).mockResolvedValueOnce(ok({ status: 'updated', branch: 'dev', commit: 'e', updated: [] }));
    renderAt('/history?branch_name=dev&branch=dev');
    const viewedClient = getQueryClient('dev');
    viewedClient.setQueryData(['people'], ['Ida Holm']);
    fireEvent.click(await screen.findByTestId('branch-update-inline'));
    await screen.findByTestId('update-nothing');
    fireEvent.click(screen.getByTestId('update-save'));
    await waitFor(() => expect(useToastStore.getState().message).toBe('Brought main’s changes into “Holm letters”'));
    expect(existingQueryClient('dev')).toBe(viewedClient);
    expect(viewedClient.getQueryState(['people'])?.isInvalidated).toBe(true);
  });

  it('review 35.9: the dialog tells the branch has pending proposals and Update stays disabled', async () => {
    const b = branches(2);
    b.branches[1] = { ...b.branches[1]!, pending_proposals: 1 };
    mock(api.getBranches).mockResolvedValue(ok(b));
    mock(api.planBranchUpdate).mockResolvedValue(ok({ ...plan(false), entries: [], counts: { total: 0, with_conflicts: 0, added: 0, deleted: 0, modified: 0 } }));
    renderAt('/history?branch_name=dev');
    fireEvent.click(await screen.findByTestId('branch-update-inline'));
    expect(await screen.findByTestId('update-pending')).toHaveTextContent('1 proposal on this branch still waits');
    await screen.findByTestId('update-nothing');
    expect(screen.getByTestId('update-save')).toBeDisabled();
  });
});

describe('Merges on main (Story 29.6)', () => {
  const merge: MergeInfo = {
    commit: 'f'.repeat(40),
    merged_at: '2026-12-31T10:00:00.000Z',
    branch: 'dev',
    title: 'Holm letters',
    tip: TIP,
    decided_by: 'owner',
    reasoning: 'Both sourced',
    decisions: [
      { id: P1, decision: 'approve' },
      { id: P2, decision: 'reject', reasoning: 'no source' },
    ],
    undone_ids: [],
    names: { [P1]: 'Ida Holm', [P2]: 'Karl Holm' },
  };

  it('lists merges with names; undo one record and revert a merge each ask why', async () => {
    mock(api.getBranches).mockResolvedValue(ok(branches()));
    mock(api.getMerges).mockResolvedValue(ok({ merges: [merge] }));
    renderAt('/history?branch_name=main');
    const card = await screen.findByTestId(`merge-${'f'.repeat(12)}`);
    expect(card).toHaveTextContent('Holm letters');
    expect(card).toHaveTextContent('decided by owner');
    expect(card).toHaveTextContent('Ida Holm · Approved');
    expect(card).toHaveTextContent('Karl Holm · Rejected');
    expect(within(card).queryByTestId(`merge-undo-${P2}`)).toBeNull();
    fireEvent.click(within(card).getByTestId(`merge-undo-${P1}`));
    const dialog = await screen.findByTestId('reason-dialog');
    expect(within(dialog).getByTestId('reason-save')).toBeDisabled();
    fireEvent.change(within(dialog).getByTestId('reason-text'), { target: { value: 'Wrong family' } });
    fireEvent.click(within(dialog).getByTestId('reason-save'));
    await waitFor(() => expect(api.undoMerge).toHaveBeenCalledWith('f'.repeat(40), 'Wrong family', P1));

    fireEvent.click(within(card).getByTestId('history-more'));
    fireEvent.click(await screen.findByTestId(`merge-revert-${'f'.repeat(12)}`));
    fireEvent.change(await screen.findByTestId('reason-text'), { target: { value: 'All wrong' } });
    fireEvent.click(screen.getByTestId('reason-save'));
    await waitFor(() => expect(api.undoMerge).toHaveBeenCalledWith('f'.repeat(40), 'All wrong', undefined));
  });

  it('offers no undo for a record main already had, nor a revert when the merge changed nothing', async () => {
    mock(api.getBranches).mockResolvedValue(ok(branches()));
    mock(api.getMerges).mockResolvedValue(ok({ merges: [{ ...merge, decisions: [{ id: P1, decision: 'approve', unchanged: true }, { id: P2, decision: 'reject' }], names: { [P1]: 'Ida Holm' } }] }));
    renderAt('/history?branch_name=main');
    const card = await screen.findByTestId(`merge-${'f'.repeat(12)}`);
    expect(card).toHaveTextContent('Ida Holm · Approved (main had it already)');
    expect(card).toHaveTextContent('Unknown person · Rejected');
    expect(within(card).queryByTestId(`merge-undo-${P1}`)).toBeNull();
    expect(within(card).queryByTestId('history-more')).toBeNull();
  });
});
