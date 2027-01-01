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

function renderDialog(onUpdated = vi.fn(() => Promise.resolve()), onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <UpdateFromMainDialog name="dev" title="Holm letters" onClose={onClose} onUpdated={onUpdated} />
    </QueryClientProvider>,
  );
  return { onUpdated, onClose };
}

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
    expect(api.planBranchUpdate).toHaveBeenCalledWith('dev');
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
      expect(api.updateBranchFromMain).toHaveBeenCalledWith('dev', { [P2]: { '/display_name': 'main', '/sex': 'branch' }, [P3]: { '/occupation': 'main' } }),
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
    await waitFor(() => expect(api.updateBranchFromMain).toHaveBeenCalledWith('dev', { [P2]: { '/display_name': { value: 'Karl Holm' } } }));
  });

  it('main moved (merge_conflicts / invalid_resolution): fetches the plan again and clears the choices', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [plan().entries[2]!], counts: { total: 1, with_conflicts: 1, added: 0, deleted: 0, modified: 1 } })));
    mock(api.updateBranchFromMain).mockRejectedValueOnce(conflictErr('invalid_resolution'));
    renderDialog();
    fireEvent.click(await screen.findByTestId('u0-0-conflict-branch'));
    fireEvent.click(screen.getByTestId('update-save'));
    expect(await screen.findByTestId('update-error')).toHaveTextContent('Main changed since you opened this; choose again.');
    await waitFor(() => expect(api.planBranchUpdate).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('update-save')).toBeDisabled();
    expect(screen.getByTestId('update-open')).toHaveTextContent('1 field still to choose');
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

  it('nothing record-shaped to bring in: says so and still updates', async () => {
    mock(api.planBranchUpdate).mockResolvedValue(ok(plan({ entries: [], counts: { total: 0, with_conflicts: 0, added: 0, deleted: 0, modified: 0 } })));
    mock(api.updateBranchFromMain).mockResolvedValue(ok({ status: 'up_to_date', branch: 'dev' }));
    const { onUpdated } = renderDialog();
    expect(await screen.findByTestId('update-nothing')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('update-save'));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith({ status: 'up_to_date', branch: 'dev' }));
    expect(api.updateBranchFromMain).toHaveBeenCalledWith('dev', {});
  });
});
