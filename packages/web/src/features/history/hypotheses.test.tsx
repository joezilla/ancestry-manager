import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import type { BranchList, DiscardedBranch, MergePlan } from '../../api/branches';

vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  getBranches: vi.fn(),
  getDiscardedBranches: vi.fn(),
  openHypothesis: vi.fn(),
  discardBranch: vi.fn(),
  planBranchMerge: vi.fn(),
  mergeBranch: vi.fn(),
  getMerges: vi.fn(() => Promise.resolve({ data: { merges: [] }, request_id: 'x' })),
}));
vi.mock('../../api/snapshots', async (orig) => {
  const real = await orig<typeof import('../../api/snapshots')>();
  return { ...real, useSnapshotsResult: () => ({ list: [], error: null }), useSnapshots: () => [] };
});
vi.mock('../../api/diff', async (orig) => ({
  ...(await orig<object>()),
  getEntityDiff: vi.fn(),
  getBranchChanges: vi.fn(() => Promise.resolve({ data: { branch: 'hypo/bremen', from_sha: 'a', to_sha: 'b', changes: [], names: {}, next_cursor: null }, request_id: 'x' })),
}));
vi.mock('../../api/search', async (orig) => ({
  ...(await orig<object>()),
  searchEntities: vi.fn(() => Promise.resolve({ data: { hits: [{ id: P1, type: 'person', displayName: 'Hartmut Keller', snippet: '', rank: 0 }] }, request_id: 'x' })),
}));

import * as api from '../../api/branches';
import * as diff from '../../api/diff';
import { HistoryPage } from './HistoryPage';
import { BranchBanner } from '../settings/BranchBanner';
import { useBranchStore } from '../../branch/branch-store';
import { reviewItemTitle } from '../../branch/branch-words';
import { useToastStore } from '../smart-groups';

/** Story 29.8 — hypotheses on History: start, compare a person, promote, abandon; the banner and queue words (invented names). */
const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const HYPO = 'hypo/bremen';
const TAG = 'discarded/hypo/hamburg/2027-01-01T09-00-00-000Z';
const branches: BranchList = {
  branches: [
    { name: 'main', ahead: 0, behind: 0, open: true },
    { name: 'dev', ahead: 1, behind: 0, open: false, title: 'Letters import', kind: 'plain', review: null, pending_proposals: 0, yours: true, opened_by: 'owner' },
    { name: HYPO, ahead: 1, behind: 0, open: false, title: 'Hartmut was born in Bremen', purpose: 'The 1871 letter names Bremen', kind: 'hypo', review: null, pending_proposals: 0, yours: true, opened_by: 'owner' },
  ],
};
const abandoned: DiscardedBranch[] = [
  { tag: TAG, branch: 'hypo/hamburg', title: 'Hartmut died in Hamburg', kind: 'hypo', reasoning: 'The Hamburg burial is another Hartmut', discarded_by: 'owner', discarded_at: '2027-01-01T09:00:00.000Z', tip: 'e'.repeat(40) },
];
const plan: MergePlan = {
  status: 'preview',
  branch: HYPO,
  tip: 'a'.repeat(40),
  main: 'b'.repeat(40),
  merge_base: 'c'.repeat(40),
  entries: [{ id: P1, type: 'person', name: 'Hartmut Keller', change: 'modified', main_changed: false, branch_changed: true, conflicts: [] }],
  counts: { total: 1, with_conflicts: 0, added: 0, deleted: 0, modified: 1 },
  ignored_paths: 0,
};
const personDiff = ok({ from_sha: 'a', to_sha: 'b', change: { id: P1, type: 'person', name: 'Hartmut Keller', change: 'modified', fields: [{ path: '/birth_place', before: null, after: 'Bremen' }] }, names: {} });

function Where() {
  const l = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="where">{`${l.pathname}${l.search}`}</div>
      <button type="button" data-testid="go-back" onClick={() => void navigate(-1)}>
        back
      </button>
    </>
  );
}
async function pickPerson(input: HTMLElement) {
  input.focus();
  fireEvent.mouseDown(input);
  fireEvent.change(input, { target: { value: 'Hartmut' } });
  const option = await screen.findByRole('option', {}, { timeout: 2000 });
  fireEvent.click(option);
}
function renderAt(url: string, ui: React.ReactNode = <HistoryPage />) {
  useBranchStore.getState().setViewed(new URLSearchParams(url.split('?')[1] ?? '').get('branch') ?? 'main');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        {ui}
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useBranchStore.getState().setViewed('main');
  mock(api.getBranches).mockResolvedValue(ok(branches));
  mock(api.getDiscardedBranches).mockResolvedValue(ok({ discarded: abandoned }));
});

describe('hypotheses on History (Story 29.8)', () => {
  it('lists open and abandoned hypotheses in their own group, not under Branches', async () => {
    renderAt('/history');
    const panel = await screen.findByTestId('history-panel');
    await within(panel).findByText('Hartmut was born in Bremen');
    expect(within(panel).getByText('Letters import')).toBeInTheDocument();
    expect(within(panel).getByText('Hypotheses')).toBeInTheDocument();
    const gone = await within(panel).findByTestId(`history-abandoned-${TAG}`);
    expect(gone).toHaveTextContent('Hartmut died in Hamburg');
    expect(gone).toHaveTextContent('Abandoned · 1 Jan 2027');
    expect(api.getDiscardedBranches).toHaveBeenCalledWith({ kind: 'hypo', limit: 200 }, expect.anything());
    // the rows never show the branch name as text
    expect(panel).not.toHaveTextContent(HYPO);
  });

  it('New hypothesis previews the name, opens it with kind hypo and views it on its page', async () => {
    mock(api.openHypothesis).mockResolvedValue(ok({ name: 'hypo/anna-s-father-is-hartmut', title: 'Anna’s father is Hartmut', purpose: 'A letter', kind: 'hypo', opened_by: 'owner', commit: 'c', status: 'opened' }));
    renderAt('/history');
    fireEvent.click(await screen.findByTestId('history-new-hypothesis'));
    const dialog = await screen.findByTestId('new-hypothesis-dialog');
    fireEvent.change(within(dialog).getByTestId('hypothesis-title'), { target: { value: 'Anna’s father is Hartmut' } });
    expect(dialog).toHaveTextContent('Name: hypo/anna-s-father-is-hartmut');
    fireEvent.change(within(dialog).getByTestId('hypothesis-purpose'), { target: { value: 'A letter' } });
    fireEvent.click(within(dialog).getByTestId('hypothesis-save'));
    await waitFor(() => expect(api.openHypothesis).toHaveBeenCalledWith('Anna’s father is Hartmut', 'A letter'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/history?branch_name=hypo%2Fanna-s-father-is-hartmut&branch=hypo%2Fanna-s-father-is-hartmut'));
  });

  it('the hypothesis page: its statement, Promote and Abandon in its words, the name behind IdCopy', async () => {
    renderAt(`/history?branch_name=${encodeURIComponent(HYPO)}`);
    const page = await screen.findByTestId('branch-detail');
    expect(within(page).getByRole('heading', { level: 1 })).toHaveTextContent('Hartmut was born in Bremen');
    expect(within(page).getByTestId('branch-meta')).toHaveTextContent('Hypothesis · Opened by you · 1 change of its own');
    expect(within(page).getByTestId('branch-purpose')).toHaveTextContent('The 1871 letter names Bremen');
    expect(within(page).getByTestId('branch-merge')).toHaveTextContent('Promote into main…');
    expect(within(page).getByTestId('hypothesis-abandon')).toHaveTextContent('Abandon hypothesis…');
    expect(within(page).getByText('What this hypothesis changed')).toBeInTheDocument();
  });

  it('promote = the merge with the hypothesis closed, in its words', async () => {
    mock(api.planBranchMerge).mockResolvedValue(ok(plan));
    mock(api.mergeBranch).mockResolvedValue(ok({ status: 'merged', branch: HYPO, merge_commit: 'd'.repeat(40), merged_tag: 'merged/hypo/bremen/x', branch_deleted: true, approved: [P1], rejected: [], written: 1 }));
    renderAt(`/history?branch_name=${encodeURIComponent(HYPO)}`);
    fireEvent.click(await screen.findByTestId('branch-merge'));
    const dialog = await screen.findByTestId('merge-dialog');
    expect(dialog).toHaveTextContent('Promote “Hartmut was born in Bremen” into main');
    expect(await within(dialog).findByTestId('merge-counts')).toHaveTextContent('1 record changed on this hypothesis: 1 changed.');
    expect(dialog).toHaveTextContent('Keep the hypothesis open');
    expect(dialog).toHaveTextContent('The hypothesis is then closed; its last state is kept as a tag.');
    fireEvent.change(within(dialog).getByLabelText(/Why does it hold/), { target: { value: 'The 1871 letter holds' } });
    fireEvent.click(within(dialog).getByTestId('merge-save'));
    await waitFor(() => expect(api.mergeBranch).toHaveBeenCalledWith({ name: HYPO, all: 'approve', reasoning: 'The 1871 letter holds', keep_branch: false, tip: 'a'.repeat(40), main: 'b'.repeat(40) }));
    await waitFor(() => expect(useToastStore.getState().message).toBe('“Hartmut was born in Bremen” promoted into main'));
  });

  it('abandon needs a reason and lands on the abandoned page; Back returns to the hypothesis', async () => {
    mock(api.discardBranch).mockResolvedValue(ok({ discarded_tag: TAG }));
    renderAt(`/history?branch_name=${encodeURIComponent(HYPO)}`);
    fireEvent.click(await screen.findByTestId('hypothesis-abandon'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Abandon the hypothesis “Hartmut was born in Bremen”?');
    const confirm = within(dialog).getByRole('button', { name: 'Abandon hypothesis' });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.discardBranch).not.toHaveBeenCalled());
    fireEvent.change(within(dialog).getByTestId('branch-discard-reason'), { target: { value: 'The Bremen Hartmut died in 1850' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.discardBranch).toHaveBeenCalledWith(HYPO, 'The Bremen Hartmut died in 1850'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/history?abandoned=${encodeURIComponent(TAG)}`));
    expect(useToastStore.getState().message).toBe('Hypothesis “Hartmut was born in Bremen” abandoned');
    fireEvent.click(screen.getByTestId('go-back'));
    expect(screen.getByTestId('where')).toHaveTextContent(`/history?branch_name=${encodeURIComponent(HYPO)}`);
  });

  it('compare a person on the hypothesis: main beside the hypothesis, side by side', async () => {
    mock(diff.getEntityDiff).mockResolvedValue(personDiff);
    renderAt(`/history?branch_name=${encodeURIComponent(HYPO)}`);
    const section = await screen.findByTestId('hypothesis-compare');
    await pickPerson(within(section).getByRole('combobox'));
    const dialog = await screen.findByTestId('snapshot-compare');
    await waitFor(() => expect(diff.getEntityDiff).toHaveBeenCalledWith(P1, 'main', HYPO, expect.anything()));
    expect(dialog).toHaveTextContent('Main');
    expect(dialog).toHaveTextContent('Hypothesis');
    expect(dialog).toHaveTextContent('Bremen');
  });

  it('the abandoned page: why, who and when, and a person compared against its last state; Back returns to the list', async () => {
    mock(diff.getEntityDiff).mockResolvedValue(personDiff);
    renderAt('/history');
    fireEvent.click(await screen.findByTestId(`history-abandoned-${TAG}`));
    expect(screen.getByTestId('where')).toHaveTextContent(`/history?abandoned=${encodeURIComponent(TAG)}`);
    const page = await screen.findByTestId('abandoned-detail');
    expect(within(page).getByRole('heading', { level: 1 })).toHaveTextContent('Hartmut died in Hamburg');
    expect(within(page).getByTestId('abandoned-meta')).toHaveTextContent('Abandoned hypothesis · 1 Jan 2027 · by you');
    expect(within(page).getByTestId('abandoned-reasoning')).toHaveTextContent('The Hamburg burial is another Hartmut');
    await pickPerson(within(page).getByRole('combobox'));
    await waitFor(() => expect(diff.getEntityDiff).toHaveBeenCalledWith(P1, 'main', TAG, expect.anything()));
    fireEvent.click(screen.getByTestId('go-back'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/history$/);
  });

  it('an unknown abandoned tag says so', async () => {
    renderAt('/history?abandoned=discarded%2Fhypo%2Fnope%2Fx');
    expect(await screen.findByText('Hypothesis not found')).toBeInTheDocument();
  });
});

describe('words elsewhere (Story 29.8)', () => {
  it('the banner names a hypothesis by its title and compares a record with main', async () => {
    mock(diff.getEntityDiff).mockResolvedValue(personDiff);
    renderAt(`/people/${P1}?branch=${encodeURIComponent(HYPO)}`, <BranchBanner />);
    const banner = screen.getByTestId('branch-banner');
    await waitFor(() => expect(banner).toHaveTextContent('Viewing the hypothesis Hartmut was born in Bremen. Changes here stay on it.'));
    fireEvent.click(screen.getByTestId('banner-compare'));
    await waitFor(() => expect(diff.getEntityDiff).toHaveBeenCalledWith(P1, 'main', HYPO, expect.anything()));
    expect(await screen.findByTestId('snapshot-compare')).toHaveTextContent('Hypothesis');
  });

  it('a plain branch is named by its title in the banner and compares too', async () => {
    mock(diff.getEntityDiff).mockResolvedValue(ok({ from_sha: 'a', to_sha: 'b', change: { id: P1, type: 'person', name: 'Hartmut Keller', change: 'unchanged', fields: [] }, names: {} }));
    renderAt(`/people/${P1}?branch=dev`, <BranchBanner />);
    await waitFor(() => expect(screen.getByTestId('branch-banner')).toHaveTextContent('Viewing branch Letters import. Changes here stay on this branch.'));
    fireEvent.click(screen.getByTestId('banner-compare'));
    expect(await screen.findByTestId('snapshot-compare-unchanged')).toHaveTextContent('The same on main and on this branch.');
  });

  it('the review queue titles a hypothesis', () => {
    expect(reviewItemTitle({ title: 'Hartmut was born in Bremen', kind: 'hypo', opened_by: 'owner' })).toBe('Hypothesis: Hartmut was born in Bremen');
    expect(reviewItemTitle({ title: null, kind: 'hypo', opened_by: 'owner' })).toBe('Hypothesis: Untitled hypothesis');
  });
});
