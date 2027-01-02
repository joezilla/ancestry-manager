import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import type { BranchInfo, BranchList, MergePlan } from '../../api/branches';

vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  getBranches: vi.fn(),
  planBranchMerge: vi.fn(),
  mergeBranch: vi.fn(),
}));
vi.mock('../../api/diff', async (orig) => ({
  ...(await orig<object>()),
  getBranchChanges: vi.fn(() =>
    Promise.resolve({ data: { branch: 'ai/claude/keller', from_sha: 'a', to_sha: 'b', summary: { total: 3, counts: { person: { added: 2, modified: 1, deleted: 0, moved: 0 } }, ids: [] }, changes: [], names: {}, next_cursor: null }, request_id: 'x' }),
  ),
  getEntityDiff: vi.fn((id: string) =>
    Promise.resolve({ data: { from_sha: 'c', to_sha: 'a', change: { id, type: 'person', name: null, change: 'modified', fields: [{ path: '/nickname', before: null, after: 'Anni' }] }, names: {} }, request_id: 'x' }),
  ),
}));
vi.mock('../../api/entities', async (orig) => ({
  ...(await orig<object>()),
  listStagedWrites: vi.fn(() => Promise.resolve({ data: { rows: [], total: 0, limit: 50, offset: 0 }, request_id: 'x' })),
}));

import * as api from '../../api/branches';
import { ApiError } from '../../api';
import { BranchReviewView } from './BranchReviewView';
import { BranchReviewList } from './BranchReviewList';
import ReviewQueueBranch from '../../routes/review-queue-branch';
import { useBranchStore } from '../../branch/branch-store';
import { whenQueriesSettle } from '../../test-utils/queries';
import { useSession } from '../../auth/session-store';

/** Story 29.7 — branches in the review queue, decided record by record (invented names only). */
const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const NAME = 'ai/claude/keller';
const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const P2 = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';
const P3 = 'P-01AAAAAAAAAAAAAAAAAAAAAA03';
const TIP = 'a'.repeat(40);
const MAIN = 'b'.repeat(40);

const waiting = (over: Partial<BranchInfo> = {}): BranchInfo => ({
  name: NAME,
  ahead: 4,
  behind: 0,
  open: false,
  title: 'Keller letters',
  purpose: 'Three people from the letters',
  kind: 'ai',
  opened_by: 'Claude',
  review: { requested: true, summary: 'Three Keller records', by: 'Claude', at: new Date().toISOString() },
  pending_proposals: 0,
  yours: false,
  ...over,
});
const list = (...extra: BranchInfo[]): BranchList => ({
  branches: [{ name: 'main', ahead: 0, behind: 0, open: true }, waiting(), { name: 'dev', ahead: 1, behind: 0, open: false, title: 'Quiet', kind: 'plain', review: null, pending_proposals: 0 }, ...extra],
});
const plan = (): MergePlan => ({
  status: 'preview',
  branch: NAME,
  tip: TIP,
  main: MAIN,
  merge_base: 'c'.repeat(40),
  entries: [
    { id: P1, type: 'person', name: 'Emil Keller', change: 'added', main_changed: false, branch_changed: true, conflicts: [] },
    { id: P2, type: 'person', name: 'Anna Keller', change: 'modified', main_changed: true, branch_changed: true, conflicts: [{ path: '/display_name', base: 'Anna', main: 'Anna K. (main)', branch: 'Anna Keller (letters)' }] },
    { id: P3, type: 'person', name: 'Keller, unsure', change: 'added', main_changed: false, branch_changed: true, conflicts: [] },
  ],
  counts: { total: 3, with_conflicts: 1, added: 2, deleted: 0, modified: 1 },
  ignored_paths: 0,
});

function Where() {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
}
function renderAt(url: string, opts: { viewed?: string; route?: boolean } = {}) {
  useBranchStore.getState().setViewed(opts.viewed ?? 'main');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: '/review-queue', element: <><BranchReviewList /><Where /></> },
      { path: '/review-queue/branch', element: <>{opts.route ? <ReviewQueueBranch /> : <BranchReviewView />}<Where /></> },
      { path: '/history', element: <Where /> },
    ],
    { initialEntries: [url] },
  );
  const r = render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...r, router, qc };
}
const key = (k: string, opts: KeyboardEventInit = {}) => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...opts })));

beforeEach(() => {
  vi.clearAllMocks();
  mock(api.getBranches).mockResolvedValue(ok(list()));
  mock(api.planBranchMerge).mockResolvedValue(ok(plan()));
});

describe('branches in the review queue (Story 29.7)', () => {
  it('lists only branches whose review is requested, with who asked, the summary and counts; opens one (push)', async () => {
    const { router } = renderAt('/review-queue');
    const item = await screen.findByTestId(`branch-review-item-${NAME}`);
    expect(item).toHaveTextContent('Claude’s branch: Keller letters');
    expect(item).toHaveTextContent('Three Keller records');
    expect(item).toHaveTextContent('Review requested by Claude');
    expect(await within(item).findByTestId(`branch-review-counts-${NAME}`)).toHaveTextContent('3 records (People 3)');
    expect(screen.queryByText('Quiet')).toBeNull();
    // the branch name is behind the copy icon only (ui-rules §3.7)
    expect(item.textContent).not.toContain(NAME);
    fireEvent.click(within(item).getByRole('link'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/review-queue/branch?name=${encodeURIComponent(NAME)}`));
    expect(router.state.historyAction).toBe('PUSH');
  });

  it('shows nothing when no branch waits', async () => {
    mock(api.getBranches).mockResolvedValue(ok({ branches: [{ name: 'main', ahead: 0, behind: 0, open: true }] }));
    renderAt('/review-queue');
    await waitFor(() => expect(api.getBranches).toHaveBeenCalled());
    expect(screen.queryByTestId('branch-review-list')).toBeNull();
  });
});

describe('the branch review page (Story 29.7)', () => {
  const url = `/review-queue/branch?name=${encodeURIComponent(NAME)}`;

  it('shows the summary by type and the records, conflicts first, the first one open with its diff', async () => {
    renderAt(url);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Claude’s branch: Keller letters'));
    expect(await screen.findByTestId('branch-review-types')).toHaveTextContent('People: 2 added, 1 changed');
    const rows = screen.getAllByTestId(/^branch-record-P-/);
    expect(rows.map((r) => r.getAttribute('data-record'))).toEqual([P2, P1, P3]);
    expect(rows[0]).toHaveAttribute('aria-current', 'true');
    expect(within(rows[0]!).getByText('Anna Keller')).toBeInTheDocument();
    expect(await within(rows[0]!).findByTestId('branch-record-diff')).toHaveTextContent('Anni');
    expect(within(rows[0]!).getByTestId('conflict-/display_name')).toHaveTextContent('Anna K. (main)');
    expect(screen.getByTestId('branch-review-progress')).toHaveTextContent('0 of 3 decided');
  });

  it('j/k move the focus (replace); a click focuses (push); Back returns', async () => {
    const { router } = renderAt(url);
    await screen.findByTestId(`branch-record-${P2}`);
    key('j');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`record=${P1}`));
    expect(router.state.historyAction).toBe('REPLACE');
    key('k');
    await waitFor(() => expect(screen.getByTestId('where')).not.toHaveTextContent('record='));
    fireEvent.click(within(screen.getByTestId(`branch-record-${P3}`)).getByText('Keller, unsure'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`record=${P3}`));
    expect(router.state.historyAction).toBe('PUSH');
    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.getByTestId('where')).not.toHaveTextContent('record='));
  });

  it('a on a record with an open conflict asks for a choice; after one, a approves; r rejects with a required reason', async () => {
    renderAt(url);
    await screen.findByTestId(`branch-record-${P2}`);
    key('a');
    expect(await screen.findByTestId('branch-conflict-hint')).toBeInTheDocument();
    expect(screen.queryByTestId('record-reason')).toBeNull();

    fireEvent.click(screen.getByTestId('r0-0-conflict-edit'));
    fireEvent.change(screen.getByTestId('r0-0-conflict-text'), { target: { value: 'Anna Keller' } });
    fireEvent.click(document.body);
    key('a');
    const dialog = await screen.findByTestId('record-reason');
    expect(within(dialog).getByLabelText(/Reasoning \(optional\)/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByTestId('record-reason-confirm'));
    await waitFor(() => expect(screen.queryByTestId('record-reason')).toBeNull());
    // the focus moved to the next undecided record
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`record=${P1}`));
    expect(within(screen.getByTestId(`branch-record-${P2}`)).getByText('Approved')).toBeInTheDocument();
    // a decided record takes no key until its decision is changed
    fireEvent.click(within(screen.getByTestId(`branch-record-${P2}`)).getByText('Anna Keller'));
    await waitFor(() => expect(screen.getByTestId('where')).not.toHaveTextContent('record='));
    key('r');
    expect(screen.queryByTestId('record-reason')).toBeNull();
    key('j');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`record=${P1}`));

    key('r');
    const reject = await screen.findByTestId('record-reason');
    expect(within(reject).getByTestId('record-reason-confirm')).toBeDisabled();
    fireEvent.change(within(reject).getByTestId('record-reason-text'), { target: { value: 'Not in the letters' } });
    fireEvent.click(within(reject).getByTestId('record-reason-confirm'));
    await waitFor(() => expect(within(screen.getByTestId(`branch-record-${P1}`)).getByText('Rejected')).toBeInTheDocument());
    expect(screen.getByTestId('branch-review-progress')).toHaveTextContent('2 of 3 decided');
  });

  it('Shift+A approves the rest and merges with decisions, resolutions, all, tip and main; then back to the queue', async () => {
    mock(api.mergeBranch).mockResolvedValue(ok({ status: 'merged', branch: NAME, merge_commit: 'd', merged_tag: 't', branch_deleted: true, approved: [P2, P3], rejected: [P1], written: 2 }));
    renderAt(url);
    await screen.findByTestId(`branch-record-${P2}`);
    fireEvent.click(screen.getByTestId('r0-0-conflict-branch'));
    fireEvent.click(screen.getByTestId('branch-record-approve'));
    fireEvent.click(within(await screen.findByTestId('record-reason')).getByTestId('record-reason-confirm'));
    await waitFor(() => expect(screen.queryByTestId('record-reason')).toBeNull());
    fireEvent.click(await screen.findByTestId('branch-record-reject'));
    const rej = await screen.findByTestId('record-reason');
    fireEvent.change(within(rej).getByTestId('record-reason-text'), { target: { value: 'No source' } });
    fireEvent.click(within(rej).getByTestId('record-reason-confirm'));
    await waitFor(() => expect(screen.queryByTestId('record-reason')).toBeNull());

    key('A', { shiftKey: true });
    const dialog = await screen.findByTestId('branch-merge-dialog');
    expect(within(dialog).getByTestId('branch-merge-counts')).toHaveTextContent('2 records approved (1 not decided yet, approved now), 1 rejected.');
    expect(within(dialog).getByTestId('branch-merge-dialog-confirm')).toBeDisabled();
    fireEvent.change(within(dialog).getByTestId('branch-merge-dialog-text'), { target: { value: 'The letters name them' } });
    fireEvent.click(within(dialog).getByTestId('branch-merge-dialog-confirm'));
    await waitFor(() => expect(api.mergeBranch).toHaveBeenCalled());
    expect(mock(api.mergeBranch).mock.calls[0]![0]).toEqual({
      name: NAME,
      decisions: [
        { id: P1, decision: 'reject', reasoning: 'No source' },
        { id: P2, decision: 'approve', resolutions: { '/display_name': 'branch' } },
      ],
      all: 'approve',
      reasoning: 'The letters name them',
      keep_branch: false,
      tip: TIP,
      main: MAIN,
    });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/review-queue$/));
  });

  it('an undecided conflict blocks the merge and is named', async () => {
    renderAt(url);
    await screen.findByTestId(`branch-record-${P2}`);
    fireEvent.click(screen.getByTestId('branch-approve-all'));
    const dialog = await screen.findByTestId('branch-merge-dialog');
    expect(within(dialog).getByTestId('branch-merge-blocked')).toHaveTextContent('Anna Keller');
    fireEvent.change(within(dialog).getByTestId('branch-merge-dialog-text'), { target: { value: 'x' } });
    expect(within(dialog).getByTestId('branch-merge-dialog-confirm')).toBeDisabled();
  });

  it('a moved branch clears the decisions and loads the plan again', async () => {
    const moved = new ApiError({ problem: { type: 't', title: 'Not merged', status: 409, detail: 'changed', instance: 'i', code: 'branch_moved' } as never, request_id: 'r' as never });
    mock(api.mergeBranch).mockRejectedValue(moved);
    renderAt(url);
    await screen.findByTestId(`branch-record-${P2}`);
    fireEvent.click(screen.getByTestId('r0-0-conflict-main'));
    fireEvent.click(screen.getByTestId('branch-record-approve'));
    fireEvent.click(within(await screen.findByTestId('record-reason')).getByTestId('record-reason-confirm'));
    await waitFor(() => expect(screen.getByTestId('branch-review-progress')).toHaveTextContent('1 of 3 decided'));
    fireEvent.click(screen.getByTestId('branch-merge'));
    const dialog = await screen.findByTestId('branch-merge-dialog');
    fireEvent.change(within(dialog).getByTestId('branch-merge-dialog-text'), { target: { value: 'ok' } });
    fireEvent.click(within(dialog).getByTestId('branch-merge-dialog-confirm'));
    expect(await screen.findByTestId('branch-review-stale')).toBeInTheDocument();
    expect(screen.getByTestId('branch-review-progress')).toHaveTextContent('0 of 3 decided');
    await waitFor(() => expect(api.planBranchMerge).toHaveBeenCalledTimes(2));
  });

  it('lists the problems of an invalid merge by name', async () => {
    const invalid = new ApiError({ problem: { type: 't', title: 'Not merged', status: 422, detail: 'the merged archive would have 1 problem', instance: 'i', code: 'merge_invalid', problems: [{ id: P1, code: 'too_many_parents', detail: 'three birth parents' }] } as never, request_id: 'r' as never });
    mock(api.mergeBranch).mockRejectedValue(invalid);
    renderAt(url);
    await screen.findByTestId(`branch-record-${P2}`);
    fireEvent.click(screen.getByTestId('branch-record-reject'));
    const rej = await screen.findByTestId('record-reason');
    fireEvent.change(within(rej).getByTestId('record-reason-text'), { target: { value: 'later' } });
    fireEvent.click(within(rej).getByTestId('record-reason-confirm'));
    await waitFor(() => expect(screen.queryByTestId('record-reason')).toBeNull());
    fireEvent.click(screen.getByTestId('branch-merge'));
    const dialog = await screen.findByTestId('branch-merge-dialog');
    fireEvent.change(within(dialog).getByTestId('branch-merge-dialog-text'), { target: { value: 'ok' } });
    fireEvent.click(within(dialog).getByTestId('branch-merge-dialog-confirm'));
    expect(await within(dialog).findByTestId('branch-merge-error')).toHaveTextContent('Emil Keller: three birth parents');
  });

  it('waiting proposals disable the merge and link to them', async () => {
    mock(api.getBranches).mockResolvedValue(ok({ branches: [{ name: 'main', ahead: 0, behind: 0, open: true }, waiting({ pending_proposals: 2 })] }));
    renderAt(url);
    expect(await screen.findByTestId('branch-review-pending')).toHaveTextContent('2 proposals on this branch still wait');
    await screen.findByTestId(`branch-record-${P2}`);
    expect(screen.getByTestId('branch-merge')).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Open them' })).toHaveAttribute('href', `/review-queue?branch=${encodeURIComponent(NAME)}`);
  });

  it('is read only without approve', async () => {
    const before = useSession.getState();
    useSession.setState({ mode: 'auth', user: { username: 'gast', role: 'viewer' } as never });
    try {
      renderAt(url);
      await screen.findByTestId(`branch-record-${P2}`);
      expect(screen.queryByTestId('branch-merge')).toBeNull();
      expect(screen.queryByTestId('branch-record-approve')).toBeNull();
      expect(screen.getByText('Only owners and editors can approve or reject.')).toBeInTheDocument();
      key('a');
      expect(screen.queryByTestId('record-reason')).toBeNull();
    } finally {
      useSession.setState(before, true);
    }
  });

  // ── Code review 29.7 ──────────────────────────────────────────────────
  const approveFirst = async () => {
    await screen.findByTestId(`branch-record-${P2}`);
    fireEvent.click(screen.getByTestId('r0-0-conflict-branch'));
    fireEvent.click(screen.getByTestId('branch-record-approve'));
    fireEvent.click(within(await screen.findByTestId('record-reason')).getByTestId('record-reason-confirm'));
    await waitFor(() => expect(screen.queryByTestId('record-reason')).toBeNull());
  };
  const rejectWith = async (text: string) => {
    fireEvent.click(await screen.findByTestId('branch-record-reject'));
    const rej = await screen.findByTestId('record-reason');
    fireEvent.change(within(rej).getByTestId('record-reason-text'), { target: { value: text } });
    fireEvent.click(within(rej).getByTestId('record-reason-confirm'));
    await waitFor(() => expect(screen.queryByTestId('record-reason')).toBeNull());
  };

  it('keys work with the focus on a conflict choice; a decision moves the focus to the next record', async () => {
    renderAt(url);
    await screen.findByTestId(`branch-record-${P2}`);
    const radio = screen.getByTestId('r0-0-conflict-branch');
    fireEvent.click(radio);
    act(() => void radio.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })));
    fireEvent.click(within(await screen.findByTestId('record-reason')).getByTestId('record-reason-confirm'));
    await waitFor(() => expect(document.activeElement).toBe(within(screen.getByTestId(`branch-record-${P1}`)).getByRole('button', { name: /Emil Keller/ })));
    expect(document.activeElement).toHaveAttribute('aria-controls');
  });

  it('a approve asks for the first conflict still open', async () => {
    const two = plan();
    two.entries[1] = { ...two.entries[1]!, conflicts: [two.entries[1]!.conflicts[0]!, { path: '/nickname', base: null, main: 'Anni', branch: 'Nanni' }] };
    mock(api.planBranchMerge).mockResolvedValue(ok(two));
    renderAt(url);
    await screen.findByTestId(`branch-record-${P2}`);
    fireEvent.click(screen.getByTestId('r0-0-conflict-main'));
    fireEvent.click(screen.getByTestId('branch-record-approve'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('r0-1-conflict-main')));
  });

  it('an approved record’s choices are locked; Change decision keeps the earlier note', async () => {
    renderAt(url);
    await screen.findByTestId(`branch-record-${P2}`);
    fireEvent.click(screen.getByTestId('r0-0-conflict-branch'));
    fireEvent.click(screen.getByTestId('branch-record-approve'));
    const dialog = await screen.findByTestId('record-reason');
    fireEvent.change(within(dialog).getByTestId('record-reason-text'), { target: { value: 'The letters spell it so' } });
    fireEvent.click(within(dialog).getByTestId('record-reason-confirm'));
    await waitFor(() => expect(screen.queryByTestId('record-reason')).toBeNull());
    fireEvent.click(within(screen.getByTestId(`branch-record-${P2}`)).getByText('Anna Keller'));
    await waitFor(() => expect(screen.getByTestId('r0-0-conflict-main')).toBeDisabled());
    expect(screen.queryByText('Clear choice')).toBeNull();
    fireEvent.click(screen.getByTestId('branch-record-clear'));
    expect(screen.getByTestId('r0-0-conflict-main')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('branch-record-approve'));
    expect(within(await screen.findByTestId('record-reason')).getByTestId('record-reason-text')).toHaveValue('The letters spell it so');
  });

  it('the plan does not reload by itself under the decisions (window focus)', async () => {
    const { qc } = renderAt(url);
    await approveFirst();
    await whenQueriesSettle(qc); // Story 35.15 review: the next record's diff has loaded first
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    // Story 35.15 — a refetch on focus would start at once; the plan is not fetching (was: a 20 ms sleep).
    // Other queries may refetch on focus; only the plan must not.
    expect(qc.isFetching({ queryKey: ['branch-review-plan'] })).toBe(0);
    await whenQueriesSettle(qc); // a refetch scheduled a tick later would have run by now
    expect(api.planBranchMerge).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('branch-review-progress')).toHaveTextContent('1 of 3 decided');
    act(() => focusManager.setFocused(undefined));
  });

  it('a rejected record’s note shows while its row is closed', async () => {
    renderAt(url);
    await approveFirst();
    await rejectWith('Not in the letters');
    expect(within(screen.getByTestId(`branch-record-${P1}`)).getByText('Your note: Not in the letters')).toBeInTheDocument();
  });

  it('the merge dialog names what approve-all approves; an implicit deletion is confirmed on its own', async () => {
    const p = plan();
    p.entries.push({ id: 'P-01AAAAAAAAAAAAAAAAAAAAAA04', type: 'person', name: 'Old Keller', change: 'deleted', main_changed: false, branch_changed: true, conflicts: [] });
    p.counts.total = 4;
    mock(api.planBranchMerge).mockResolvedValue(ok(p));
    renderAt(url);
    await approveFirst();
    fireEvent.click(screen.getByTestId('branch-merge'));
    const dialog = await screen.findByTestId('branch-merge-dialog');
    const implicit = within(dialog).getByTestId('branch-merge-implicit');
    expect(implicit.textContent).toMatch(/^Old Keller \(deleted\).*Emil Keller \(added\).*Keller, unsure \(added\)/);
    fireEvent.change(within(dialog).getByTestId('branch-merge-dialog-text'), { target: { value: 'ok' } });
    expect(within(dialog).getByTestId('branch-merge-dialog-confirm')).toBeDisabled();
    fireEvent.click(within(dialog).getByTestId('branch-merge-deletions-ok'));
    expect(within(dialog).getByTestId('branch-merge-dialog-confirm')).not.toBeDisabled();
  });

  it('waiting proposals the list did not know of: the refusal brings up the page’s alert', async () => {
    const refused = new ApiError({ problem: { type: 't', title: 'Not merged', status: 409, detail: 'proposals wait', instance: 'i', code: 'branch_has_pending_proposals' } as never, request_id: 'r' as never });
    mock(api.mergeBranch).mockRejectedValue(refused);
    renderAt(url);
    await approveFirst();
    fireEvent.click(screen.getByTestId('branch-merge'));
    const dialog = await screen.findByTestId('branch-merge-dialog');
    fireEvent.change(within(dialog).getByTestId('branch-merge-dialog-text'), { target: { value: 'ok' } });
    fireEvent.click(within(dialog).getByTestId('branch-merge-dialog-confirm'));
    expect(await screen.findByTestId('branch-review-pending')).toHaveTextContent('Proposals on this branch still wait');
    expect(screen.queryByTestId('branch-merge-dialog')).toBeNull();
    expect(screen.getByTestId('branch-merge')).toBeDisabled();
    await waitFor(() => expect(api.getBranches).toHaveBeenCalledTimes(2));
  });

  it('any other refusal shows the problem; long lists end with “and N more”', async () => {
    const ids = Array.from({ length: 23 }, (_, k) => `P-01AAAAAAAAAAAAAAAAAAAAA${String(k).padStart(3, '0')}`);
    const refused = new ApiError({ problem: { type: 't', title: 'Not merged', status: 400, detail: 'decide every record', instance: 'i', code: 'decisions_incomplete', ids } as never, request_id: 'r' as never });
    mock(api.mergeBranch).mockRejectedValue(refused);
    renderAt(url);
    await approveFirst();
    fireEvent.click(screen.getByTestId('branch-merge'));
    const dialog = await screen.findByTestId('branch-merge-dialog');
    fireEvent.change(within(dialog).getByTestId('branch-merge-dialog-text'), { target: { value: 'ok' } });
    fireEvent.click(within(dialog).getByTestId('branch-merge-dialog-confirm'));
    const err = await within(dialog).findByTestId('branch-merge-error');
    expect(err).toHaveTextContent('Not merged');
    expect(err).toHaveTextContent('and 3 more');
  });

  it('after a merge the queue opens on main, not on the branch just closed; the success survives a failed refresh', async () => {
    mock(api.mergeBranch).mockResolvedValue(ok({ status: 'merged', branch: NAME, merge_commit: 'd', merged_tag: 't', branch_deleted: true, approved: [P2, P1, P3], rejected: [], written: 3 }));
    renderAt(`${url}&branch=${encodeURIComponent(NAME)}`, { viewed: NAME });
    await approveFirst();
    mock(api.getBranches).mockRejectedValue(new Error('offline'));
    key('A', { shiftKey: true });
    const dialog = await screen.findByTestId('branch-merge-dialog');
    fireEvent.change(within(dialog).getByTestId('branch-merge-dialog-text'), { target: { value: 'ok' } });
    fireEvent.click(within(dialog).getByTestId('branch-merge-dialog-confirm'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/review-queue$/));
    expect(screen.queryByTestId('navigation-guard-dialog')).toBeNull();
  });

  it('leaving with decisions asks first', async () => {
    renderAt(url);
    await approveFirst();
    fireEvent.click(screen.getByRole('link', { name: /Review queue/ }));
    expect(await screen.findByTestId('navigation-guard-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('navigation-guard-stay'));
    expect(screen.getByTestId('branch-review-progress')).toHaveTextContent('1 of 3 decided');
  });

  it('another branch in the same route starts with no decisions', async () => {
    const { router } = renderAt(url, { route: true });
    await approveFirst();
    expect(screen.getByTestId('branch-review-progress')).toHaveTextContent('1 of 3 decided');
    await act(() => router.navigate(`/review-queue/branch?name=${encodeURIComponent('dev')}`));
    await waitFor(() => expect(screen.getByTestId('branch-review-progress')).toHaveTextContent('0 of 3 decided'));
  });

  it('a branch without review requested is flagged; an untitled one is not named by its branch name', async () => {
    mock(api.getBranches).mockResolvedValue(ok({ branches: [{ name: 'main', ahead: 0, behind: 0, open: true }, waiting({ title: null, kind: 'plain', review: null })] }));
    renderAt(url);
    expect(await screen.findByTestId('branch-review-not-requested')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Untitled branch');
    expect(screen.getByRole('heading', { level: 1 }).textContent).not.toContain(NAME);
  });

  it('a branch that changed no records links to History, where it is closed', async () => {
    mock(api.planBranchMerge).mockResolvedValue(ok({ ...plan(), entries: [], counts: { total: 0, with_conflicts: 0, added: 0, deleted: 0, modified: 0 } }));
    renderAt(url);
    expect(await screen.findByTestId('branch-review-empty')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in History' })).toHaveAttribute('href', `/history?branch_name=${encodeURIComponent(NAME)}`);
  });

  it('a failed reload of the plan hides the old one', async () => {
    const moved = new ApiError({ problem: { type: 't', title: 'Not merged', status: 409, detail: 'changed', instance: 'i', code: 'branch_moved' } as never, request_id: 'r' as never });
    mock(api.mergeBranch).mockRejectedValue(moved);
    renderAt(url);
    await approveFirst();
    mock(api.planBranchMerge).mockRejectedValue(new ApiError({ problem: { type: 't', title: 'Not found', status: 404, detail: 'gone', instance: 'i' } as never, request_id: 'r' as never }));
    fireEvent.click(screen.getByTestId('branch-merge'));
    const dialog = await screen.findByTestId('branch-merge-dialog');
    fireEvent.change(within(dialog).getByTestId('branch-merge-dialog-text'), { target: { value: 'ok' } });
    fireEvent.click(within(dialog).getByTestId('branch-merge-dialog-confirm'));
    expect(await screen.findByTestId('branch-review-stale')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId(`branch-record-${P2}`)).toBeNull());
    expect(screen.queryByTestId('branch-merge')).toBeNull();
  });
});

describe('a hypothesis in the review queue (review 29.8)', () => {
  it('is promoted in the words of History’s promote dialog', async () => {
    const HYPO = 'hypo/bremen';
    mock(api.getBranches).mockResolvedValue(ok(list(waiting({ name: HYPO, kind: 'hypo', title: 'Hartmut was born in Bremen', opened_by: 'owner', yours: true }))));
    mock(api.planBranchMerge).mockResolvedValue(ok({ ...plan(), branch: HYPO, entries: [plan().entries[0]!], counts: { total: 1, with_conflicts: 0, added: 1, deleted: 0, modified: 0 } }));
    mock(api.mergeBranch).mockResolvedValue(ok({ status: 'merged', branch: HYPO, merge_commit: 'd', merged_tag: 't', branch_deleted: true, approved: [P1], rejected: [], written: 1 }));
    renderAt(`/review-queue/branch?name=${encodeURIComponent(HYPO)}`);
    await screen.findByTestId(`branch-record-${P1}`);
    await waitFor(() => expect(screen.getByTestId('branch-merge')).toHaveTextContent('Promote into main…'));
    key('A', { shiftKey: true });
    const dialog = await screen.findByTestId('branch-merge-dialog');
    expect(dialog).toHaveTextContent('Promote “Hartmut was born in Bremen” into main');
    expect(dialog).toHaveTextContent('Why does it hold? (required)');
    expect(dialog).toHaveTextContent('Keep the hypothesis open');
    expect(dialog).toHaveTextContent('The hypothesis is then closed; its last state is kept as a tag.');
    expect(within(dialog).getByTestId('branch-merge-dialog-confirm')).toHaveTextContent('Promote');
    fireEvent.change(within(dialog).getByTestId('branch-merge-dialog-text'), { target: { value: 'The 1871 letter holds' } });
    fireEvent.click(within(dialog).getByTestId('branch-merge-dialog-confirm'));
    await waitFor(() => expect(api.mergeBranch).toHaveBeenCalledWith(expect.objectContaining({ name: HYPO, keep_branch: false, reasoning: 'The 1871 letter holds' })));
  });
});
