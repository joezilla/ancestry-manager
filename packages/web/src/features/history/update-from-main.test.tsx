import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MergePlan } from '../../api/branches';

vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  planBranchUpdate: vi.fn(),
  updateBranchFromMain: vi.fn(),
}));

import * as api from '../../api/branches';
import { ApiError } from '../../api';
import { UpdateFromMainDialog } from './HistoryDialogs';

/** Story 35.9 — Update from main settles conflicts in the web (invented names). */
const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const P2 = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';
const P3 = 'P-01AAAAAAAAAAAAAAAAAAAAAA03';
const plan = (over: Partial<MergePlan> = {}): MergePlan => ({
  status: 'preview',
  branch: 'dev',
  tip: 'a'.repeat(40),
  main: 'b'.repeat(40),
  merge_base: 'c'.repeat(40),
  entries: [
    { id: P1, type: 'person', name: 'Ida Holm', change: 'added', main_changed: true, branch_changed: false, conflicts: [] },
    {
      id: P2,
      type: 'person',
      name: 'Karl Holm',
      change: 'modified',
      main_changed: true,
      branch_changed: true,
      conflicts: [
        { path: '/display_name', base: 'Karl', main: 'Karl Holm (main)', branch: 'Karl Holm (branch)' },
        { path: '/sex', base: 'U', main: 'M', branch: 'F' },
      ],
    },
    { id: P3, type: 'person', name: null, change: 'modified', main_changed: true, branch_changed: true, conflicts: [{ path: '/occupation', base: 'x', main: 'Smith', branch: 'Baker' }] },
  ],
  counts: { total: 3, with_conflicts: 2, added: 1, deleted: 0, modified: 2 },
  ignored_paths: 0,
  ...over,
});

function renderDialog(onUpdated: () => Promise<void> = vi.fn(() => Promise.resolve()), onClose = vi.fn(), pending = 0) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <UpdateFromMainDialog name="dev" title="Holm letters" pending={pending} onClose={onClose} onUpdated={onUpdated} />
    </QueryClientProvider>,
  );
  return { onUpdated, onClose };
}
const TIPS = { tip: 'a'.repeat(40), main: 'b'.repeat(40) };
const sent = (i = 0) => mock(api.updateBranchFromMain).mock.calls[i] as unknown as [api.UpdateBranchBody, { request_id: string }];

const conflictErr = (code: string, extra: Record<string, unknown> = {}) => new ApiError({ problem: { type: 'x', title: 'Branch not updated', status: 409, detail: `${code}: …`, code, ...extra } as never, request_id: 'x' as never });

beforeEach(() => {
  mock(api.planBranchUpdate).mockReset();
  mock(api.updateBranchFromMain).mockReset();
});

describe('UpdateFromMainDialog (Story 35.9)', () => {
  it('shows the dry run: counts, conflicts by name (never the bare id), the other records', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan()));
    renderDialog();
    expect(await screen.findByTestId('update-counts')).toHaveTextContent('3 records changed on main since this branch left it: 1 added, 2 changed.');
    const conflicts = screen.getByTestId('update-conflicts');
    expect(within(conflicts).getByText('Karl Holm')).toBeInTheDocument();
    expect(within(conflicts).getByText('Unknown person')).toBeInTheDocument();
    expect(within(conflicts).queryByText(P3)).toBeNull();
    expect(within(conflicts).getAllByText('Take main’s').length).toBe(3);
    expect(within(conflicts).getAllByText('Keep the branch’s').length).toBe(3);
    expect(within(screen.getByTestId('update-records')).getByText('Ida Holm')).toBeInTheDocument();
    expect(api.planBranchUpdate).toHaveBeenCalledWith('dev', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('keeps Update disabled until every conflict has a choice, then sends only those resolutions', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan()));
    mock(api.updateBranchFromMain).mockResolvedValue(ok({ status: 'updated', branch: 'dev', commit: 'e', updated: [P1, P2, P3] }));
    const { onUpdated, onClose } = renderDialog();
    await screen.findByTestId('update-conflicts');
    expect(screen.getByTestId('update-save')).toBeDisabled();
    expect(screen.getByTestId('update-open')).toHaveTextContent('3 fields still to choose');
    fireEvent.click(screen.getByTestId('u0-0-conflict-main'));
    fireEvent.click(screen.getByTestId('u0-1-conflict-branch'));
    expect(screen.getByTestId('update-save')).toBeDisabled();
    fireEvent.click(screen.getByTestId('u1-0-conflict-main'));
    expect(screen.queryByTestId('update-open')).toBeNull();
    fireEvent.click(screen.getByTestId('update-save'));
    await waitFor(() =>
      expect(api.updateBranchFromMain).toHaveBeenCalledWith({ name: 'dev', resolutions: { [P2]: { '/display_name': 'main', '/sex': 'branch' }, [P3]: { '/occupation': 'main' } }, ...TIPS }, { request_id: expect.any(String) }),
    );
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith({ status: 'updated', branch: 'dev', commit: 'e', updated: [P1, P2, P3] }));
    expect(onClose).toHaveBeenCalled();
  });

  it('sends an edited value for a text field', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[1]!].map((e) => ({ ...e, conflicts: [e.conflicts[0]!] })), counts: { total: 1, with_conflicts: 1, added: 0, deleted: 0, modified: 1 } })));
    mock(api.updateBranchFromMain).mockResolvedValue(ok({ status: 'updated', branch: 'dev', commit: 'e', updated: [P2] }));
    renderDialog();
    fireEvent.click(await screen.findByTestId('u0-0-conflict-edit'));
    fireEvent.change(screen.getByTestId('u0-0-conflict-text'), { target: { value: 'Karl Holm' } });
    fireEvent.click(screen.getByTestId('update-save'));
    await waitFor(() => expect(api.updateBranchFromMain).toHaveBeenCalledWith({ name: 'dev', resolutions: { [P2]: { '/display_name': { value: 'Karl Holm' } } }, ...TIPS }, expect.anything()));
  });

  it('review 35.9: main moved (main_moved): fetches the plan again, keeps choices on unchanged values, asks again for changed ones; no Update while fetching', async () => {
    const first = plan({ entries: [plan().entries[1]!], counts: { total: 1, with_conflicts: 1, added: 0, deleted: 0, modified: 1 } });
    const moved = structuredClone(first);
    moved.main = 'd'.repeat(40);
    moved.entries[0]!.conflicts[1]!.main = 'U'; // main changed /sex again; /display_name is as before
    let release!: () => void;
    mock(api.planBranchUpdate)
      .mockResolvedValueOnce(ok(first))
      .mockImplementationOnce(() => new Promise((r) => (release = () => r(ok(moved)))));
    mock(api.updateBranchFromMain).mockRejectedValueOnce(conflictErr('main_moved')).mockResolvedValueOnce(ok({ status: 'updated', branch: 'dev', commit: 'e', updated: [P2] }));
    renderDialog();
    fireEvent.click(await screen.findByTestId('u0-0-conflict-main'));
    fireEvent.click(screen.getByTestId('u0-1-conflict-main'));
    fireEvent.click(screen.getByTestId('update-save'));
    expect(await screen.findByTestId('update-error')).toHaveTextContent('Main or this branch changed since you opened this');
    // the old plan is stale: no Update until the new one is here
    await waitFor(() => expect(api.planBranchUpdate).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('update-save')).toBeDisabled();
    release();
    await waitFor(() => expect(screen.getByTestId('update-open')).toHaveTextContent('1 field still to choose'));
    expect(screen.getByTestId('u0-0-conflict-main')).toBeChecked();
    expect(screen.getByTestId('u0-1-conflict-main')).not.toBeChecked();
    fireEvent.click(screen.getByTestId('u0-1-conflict-branch'));
    fireEvent.click(screen.getByTestId('update-save'));
    await waitFor(() => expect(api.updateBranchFromMain).toHaveBeenCalledTimes(2));
    expect(sent(1)[0]).toEqual({ name: 'dev', resolutions: { [P2]: { '/display_name': 'main', '/sex': 'branch' } }, tip: first.tip, main: 'd'.repeat(40) });
    // another plan and other choices: another request id
    expect(sent(1)[1].request_id).not.toBe(sent(0)[1].request_id);
  });

  it('review 35.9: invalid_resolution also fetches the plan again and shows the server\'s detail', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[2]!], counts: { total: 1, with_conflicts: 1, added: 0, deleted: 0, modified: 1 } })));
    mock(api.updateBranchFromMain).mockRejectedValueOnce(conflictErr('invalid_resolution'));
    renderDialog();
    fireEvent.click(await screen.findByTestId('u0-0-conflict-branch'));
    fireEvent.click(screen.getByTestId('update-save'));
    expect(await screen.findByTestId('update-error')).toHaveTextContent('invalid_resolution: …');
    await waitFor(() => expect(api.planBranchUpdate).toHaveBeenCalledTimes(2));
  });

  it('review 35.9: a lost answer keeps the plan; the retry sends the same request id (the server replays, never applies twice)', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[0]!], counts: { total: 1, with_conflicts: 0, added: 1, deleted: 0, modified: 0 } })));
    mock(api.updateBranchFromMain)
      .mockRejectedValueOnce(new ApiError({ problem: { type: 'x', title: 'Network error', status: 0, detail: 'Failed to fetch' } as never, request_id: 'x' as never }))
      .mockResolvedValueOnce(ok({ status: 'updated', branch: 'dev', commit: 'e', updated: [P1] }));
    const { onUpdated } = renderDialog();
    await screen.findByTestId('update-records');
    fireEvent.click(screen.getByTestId('update-save'));
    expect(await screen.findByTestId('update-error')).toHaveTextContent('The answer did not arrive');
    expect(api.planBranchUpdate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('update-save'));
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
    expect(sent(1)[1].request_id).toBe(sent(0)[1].request_id);
  });

  it('review 35.9: one click, one request (no double submit)', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[0]!], counts: { total: 1, with_conflicts: 0, added: 1, deleted: 0, modified: 0 } })));
    mock(api.updateBranchFromMain).mockImplementation(() => new Promise(() => undefined));
    renderDialog();
    await screen.findByTestId('update-records');
    const save = screen.getByTestId('update-save');
    fireEvent.click(save);
    fireEvent.click(save);
    fireEvent.submit(save.closest('form')!);
    await waitFor(() => expect(save).toBeDisabled());
    expect(api.updateBranchFromMain).toHaveBeenCalledTimes(1);
  });

  it('review 35.9: pending proposals: said up front, Update disabled (the server refuses it)', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[0]!], counts: { total: 1, with_conflicts: 0, added: 1, deleted: 0, modified: 0 } })));
    renderDialog(undefined, undefined, 2);
    expect(await screen.findByTestId('update-pending')).toHaveTextContent('2 proposals on this branch still wait for a decision');
    await screen.findByTestId('update-records');
    expect(screen.getByTestId('update-save')).toBeDisabled();
  });

  it('review 35.9: a failed refresh after a done update is not "could not be updated": the dialog closes', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[0]!], counts: { total: 1, with_conflicts: 0, added: 1, deleted: 0, modified: 0 } })));
    mock(api.updateBranchFromMain).mockResolvedValue(ok({ status: 'updated', branch: 'dev', commit: 'e', updated: [P1] }));
    const { onClose } = renderDialog(vi.fn(() => Promise.reject(new Error('refetch failed'))));
    await screen.findByTestId('update-records');
    fireEvent.click(screen.getByTestId('update-save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByTestId('update-error')).toBeNull();
    expect(api.updateBranchFromMain).toHaveBeenCalledTimes(1);
  });

  it('review 35.9: a failed dry run offers Try again', async () => {
    mock(api.planBranchUpdate).mockRejectedValueOnce(conflictErr('branch_conflict')).mockResolvedValueOnce(ok(plan()));
    renderDialog();
    fireEvent.click(await screen.findByTestId('update-plan-retry'));
    expect(await screen.findByTestId('update-counts')).toBeInTheDocument();
  });

  it('review 35.9: Enter in a one-line edited value does not submit the update', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[1]!].map((e) => ({ ...e, conflicts: [e.conflicts[0]!] })), counts: { total: 1, with_conflicts: 1, added: 0, deleted: 0, modified: 1 } })));
    renderDialog();
    fireEvent.click(await screen.findByTestId('u0-0-conflict-edit'));
    const input = screen.getByTestId('u0-0-conflict-text');
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('other refusals show in the dialog, problems named by record', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[0]!], counts: { total: 1, with_conflicts: 0, added: 1, deleted: 0, modified: 0 } })));
    mock(api.updateBranchFromMain).mockRejectedValueOnce(
      new ApiError({ problem: { type: 'x', title: 'Branch not updated', status: 422, detail: 'the updated branch would have 1 problem', code: 'merge_invalid', problems: [{ id: P1, code: 'missing_ref', detail: 'refers to a record that does not exist' }] } as never, request_id: 'x' as never }),
    );
    renderDialog();
    await screen.findByTestId('update-records');
    fireEvent.click(screen.getByTestId('update-save'));
    const err = await screen.findByTestId('update-error');
    expect(err).toHaveTextContent('the updated branch would have 1 problem');
    expect(err).toHaveTextContent('Ida Holm: refers to a record that does not exist');
    expect(api.planBranchUpdate).toHaveBeenCalledTimes(1);
  });

  it('review 35.9: more than 20 problems end with "and N more"', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[0]!], counts: { total: 1, with_conflicts: 0, added: 1, deleted: 0, modified: 0 } })));
    const problems = Array.from({ length: 23 }, () => ({ id: P1, code: 'missing_ref', detail: 'refers to a record that does not exist' }));
    mock(api.updateBranchFromMain).mockRejectedValueOnce(new ApiError({ problem: { type: 'x', title: 'Branch not updated', status: 422, detail: 'the updated branch would have 23 problems', code: 'merge_invalid', problems } as never, request_id: 'x' as never }));
    renderDialog();
    await screen.findByTestId('update-records');
    fireEvent.click(screen.getByTestId('update-save'));
    const err = await screen.findByTestId('update-error');
    expect(within(err).getAllByRole('listitem')).toHaveLength(21);
    expect(err).toHaveTextContent('and 3 more');
  });

  it('nothing record-shaped to bring in: says so and still updates', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [], counts: { total: 0, with_conflicts: 0, added: 0, deleted: 0, modified: 0 } })));
    mock(api.updateBranchFromMain).mockResolvedValue(ok({ status: 'up_to_date', branch: 'dev' }));
    const { onUpdated } = renderDialog();
    expect(await screen.findByTestId('update-nothing')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('update-save'));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith({ status: 'up_to_date', branch: 'dev' }));
    expect(api.updateBranchFromMain).toHaveBeenCalledWith({ name: 'dev', resolutions: {}, ...TIPS }, expect.anything());
  });

  it('story 35.13: Take main’s for all / Keep the branch’s for all set every conflict; a field can still be changed', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan()));
    mock(api.updateBranchFromMain).mockResolvedValue(ok({ status: 'updated', branch: 'dev', commit: 'e', updated: [P1, P2, P3] }));
    renderDialog();
    await screen.findByTestId('update-conflicts');
    fireEvent.click(screen.getByTestId('update-all-main'));
    expect(screen.queryByTestId('update-open')).toBeNull();
    fireEvent.click(screen.getByTestId('update-all-branch'));
    fireEvent.click(screen.getByTestId('u0-1-conflict-main'));
    fireEvent.click(screen.getByTestId('update-save'));
    await waitFor(() =>
      expect(api.updateBranchFromMain).toHaveBeenCalledWith({ name: 'dev', resolutions: { [P2]: { '/display_name': 'branch', '/sex': 'main' }, [P3]: { '/occupation': 'branch' } }, ...TIPS }, { request_id: expect.any(String) }),
    );
  });

  it('story 35.13: conflicted records show 20 at a time; choices on records not shown are kept and counted', async () => {
    const many = Array.from({ length: 45 }, (_, i) => ({
      id: `P-01AAAAAAAAAAAAAAAAAAAAA${String(100 + i)}`,
      type: 'person',
      name: `Anna Reppot ${i + 1}`,
      change: 'modified' as const,
      main_changed: true,
      branch_changed: true,
      conflicts: [{ path: '/occupation', base: 'x', main: 'Smith', branch: 'Baker' }],
    }));
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: many, counts: { total: 45, with_conflicts: 45, added: 0, deleted: 0, modified: 45 } })));
    renderDialog();
    await screen.findByTestId('update-conflicts');
    expect(screen.getByText('Anna Reppot 20')).toBeInTheDocument();
    expect(screen.queryByText('Anna Reppot 21')).toBeNull();
    expect(screen.getByTestId('update-conflicts-more')).toHaveTextContent('Show 20 more (25 left)');
    fireEvent.click(screen.getByTestId('update-all-main'));
    expect(screen.queryByTestId('update-open')).toBeNull();
    fireEvent.click(screen.getByTestId('u0-0-conflict-branch'));
    fireEvent.click(screen.getByTestId('update-conflicts-more'));
    fireEvent.click(screen.getByTestId('update-conflicts-more'));
    expect(screen.getByText('Anna Reppot 45')).toBeInTheDocument();
    expect(screen.queryByTestId('update-conflicts-more')).toBeNull();
    expect(screen.getByTestId('u0-0-conflict-branch')).toBeChecked();
    expect(screen.getByTestId('u44-0-conflict-main')).toBeChecked();
  });

  it('story 35.13: the branch gone while the dialog is open: said, Update disabled', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[0]!], counts: { total: 1, with_conflicts: 0, added: 1, deleted: 0, modified: 0 } })));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <UpdateFromMainDialog name="dev" title="Holm letters" gone onClose={vi.fn()} onUpdated={vi.fn()} />
      </QueryClientProvider>,
    );
    await screen.findByTestId('update-counts');
    expect(screen.getByTestId('branch-gone')).toHaveTextContent('This branch is gone: it was discarded or merged elsewhere. Nothing was changed here.');
    expect(screen.getByTestId('update-save')).toBeDisabled();
  });

  it('review 35.13: "for all" keeps the fields the user chose or edited; a second "for all" switches only its own choices', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan()));
    mock(api.updateBranchFromMain).mockResolvedValue(ok({ status: 'updated', branch: 'dev', commit: 'e', updated: [P2, P3] }));
    renderDialog();
    await screen.findByTestId('update-conflicts');
    expect(screen.getByTestId('update-all-scope')).toHaveTextContent('your own choices stay');
    fireEvent.click(screen.getByTestId('u0-0-conflict-edit'));
    fireEvent.change(screen.getByTestId('u0-0-conflict-text'), { target: { value: 'Karl Holm, typed' } });
    fireEvent.click(screen.getByTestId('u0-1-conflict-branch'));
    fireEvent.click(screen.getByTestId('update-all-main'));
    fireEvent.click(screen.getByTestId('update-all-branch'));
    expect((screen.getByTestId('u0-0-conflict-text') as HTMLInputElement).value).toBe('Karl Holm, typed');
    fireEvent.click(screen.getByTestId('update-save'));
    await waitFor(() =>
      expect(api.updateBranchFromMain).toHaveBeenCalledWith(
        { name: 'dev', resolutions: { [P2]: { '/display_name': { value: 'Karl Holm, typed' }, '/sex': 'branch' }, [P3]: { '/occupation': 'branch' } }, ...TIPS },
        expect.anything(),
      ),
    );
  });

  it('review 35.13: "for all" says how many fields it decides on records not shown', async () => {
    const many = Array.from({ length: 23 }, (_, i) => ({
      id: `P-01AAAAAAAAAAAAAAAAAAAAA${String(100 + i)}`,
      type: 'person',
      name: `Anna Reppot ${i + 1}`,
      change: 'modified' as const,
      main_changed: true,
      branch_changed: true,
      conflicts: [{ path: '/occupation', base: 'x', main: 'Smith', branch: 'Baker' }],
    }));
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: many, counts: { total: 23, with_conflicts: 23, added: 0, deleted: 0, modified: 23 } })));
    renderDialog();
    expect(await screen.findByTestId('update-all-scope')).toHaveTextContent('3 fields are on records not shown yet.');
  });

  it('review 35.13: gone: the "for all" buttons are off, no retry that cannot work, a hypothesis in its words', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan()));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <UpdateFromMainDialog name="hypo/holm" title="Karl is Ida's father" gone hypothesis onClose={vi.fn()} onUpdated={vi.fn()} />
      </QueryClientProvider>,
    );
    await screen.findByTestId('update-conflicts');
    expect(screen.getByTestId('branch-gone')).toHaveTextContent('This hypothesis is gone');
    expect(screen.getByTestId('update-all-main')).toBeDisabled();
    expect(screen.getByTestId('update-all-branch')).toBeDisabled();
    unmount();
    mock(api.planBranchUpdate).mockRejectedValue(new ApiError({ problem: { type: 'x', title: 'Not found', status: 404, detail: 'no branch' } as never, request_id: 'x' as never }));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <UpdateFromMainDialog name="dev" title="Holm letters" gone onClose={vi.fn()} onUpdated={vi.fn()} />
      </QueryClientProvider>,
    );
    await screen.findByTestId('branch-gone');
    await waitFor(() => expect(screen.queryByTestId('update-loading')).toBeNull());
    expect(screen.queryByTestId('update-plan-retry')).toBeNull();
  });

  it('review 35.13: a backdrop click keeps the choices made; Escape still closes', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan()));
    const { onClose } = renderDialog();
    await screen.findByTestId('update-conflicts');
    fireEvent.click(screen.getByTestId('u0-0-conflict-main'));
    fireEvent.click(document.querySelector('.MuiBackdrop-root')!);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

