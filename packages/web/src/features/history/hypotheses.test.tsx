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
import { ApiError } from '../../api';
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
    expect(within(page).getByTestId('abandoned-meta')).toHaveTextContent('Abandoned · 1 Jan 2027 · by you');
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

describe('review 29.8', () => {
  const OLD = 'discarded/hypo/old-line/2026-01-01T09-00-00-000Z';
  const old: DiscardedBranch = { tag: OLD, branch: 'hypo/old-line', title: 'Greta came from Lübeck', kind: 'hypo', reasoning: 'No Lübeck record', discarded_by: 'owner', discarded_at: '2026-01-01T09:00:00.000Z', tip: 'f'.repeat(40), promoted_before: null };

  it('a deep link to an abandoned hypothesis older than the list reads that one tag', async () => {
    mock(api.getDiscardedBranches).mockImplementation((async (q: { tag?: string }) => ok({ discarded: q.tag === OLD ? [old] : abandoned })) as never);
    renderAt(`/history?abandoned=${encodeURIComponent(OLD)}`);
    const page = await screen.findByTestId('abandoned-detail');
    expect(within(page).getByRole('heading', { level: 1 })).toHaveTextContent('Greta came from Lübeck');
    expect(api.getDiscardedBranches).toHaveBeenCalledWith({ tag: OLD }, expect.anything());
  });

  it('the panel lists the newest 20 abandoned and offers the rest', async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ ...old, tag: `discarded/hypo/line-${i}/2026-01-01T09-00-00-000Z`, title: `Line ${i}` }));
    mock(api.getDiscardedBranches).mockResolvedValue(ok({ discarded: many }));
    renderAt('/history');
    const panel = await screen.findByTestId('history-panel');
    await within(panel).findByText('Line 0');
    expect(within(panel).queryByText('Line 24')).toBeNull();
    fireEvent.click(within(panel).getByTestId('history-abandoned-all'));
    expect(within(panel).getByText('Line 24')).toBeInTheDocument();
    expect(within(panel).queryByTestId('history-abandoned-all')).toBeNull();
  });

  it('no false “No hypotheses yet” while the abandoned list loads or after it failed', async () => {
    mock(api.getBranches).mockResolvedValue(ok({ branches: [branches.branches[0]!] }));
    let fail: (e: unknown) => void = () => {};
    mock(api.getDiscardedBranches).mockReturnValue(new Promise((_, rej) => (fail = rej)) as never);
    renderAt('/history');
    const panel = await screen.findByTestId('history-panel');
    await within(panel).findByText('No other branches.');
    expect(within(panel).getByTestId('history-abandoned-loading')).toBeInTheDocument();
    expect(panel).not.toHaveTextContent('No hypotheses yet.');
    fail(new Error('offline'));
    expect(await within(panel).findByTestId('history-abandoned-error')).toHaveTextContent('Abandoned hypotheses could not be loaded.');
    expect(panel).not.toHaveTextContent('No hypotheses yet.');
  });

  it('the abandoned page lists what it changed and compares those records with main now; an earlier promote is said', async () => {
    mock(api.getDiscardedBranches).mockResolvedValue(ok({ discarded: [{ ...abandoned[0]!, promoted_before: 'merged/hypo/hamburg/2026-12-30T09-00-00-000Z' }] }));
    mock(diff.getBranchChanges).mockResolvedValue(ok({ branch: TAG, from_sha: 'a', to_sha: 'b', summary: { total: 1, counts: {}, ids: [] }, changes: [{ id: P1, type: 'person', name: 'Greta Keller', change: 'added', fields: [] }], names: {}, next_cursor: null }) as never);
    mock(diff.getEntityDiff).mockResolvedValue(personDiff);
    renderAt(`/history?abandoned=${encodeURIComponent(TAG)}`);
    const page = await screen.findByTestId('abandoned-detail');
    expect(within(page).getByTestId('abandoned-note')).toHaveTextContent('Part of it was promoted into main before it was abandoned');
    // Each row carries its change mark in the hypothesis's words, whatever the viewed branch.
    const mark = await within(page).findByTestId(`history-mark-${P1}`);
    expect(mark).toHaveAttribute('data-kind', 'added');
    expect(mark).toHaveTextContent('New on this hypothesis');
    fireEvent.click(await within(page).findByText('Greta Keller'));
    await waitFor(() => expect(diff.getEntityDiff).toHaveBeenCalledWith(P1, 'main', TAG, expect.anything()));
    expect(diff.getBranchChanges).toHaveBeenCalledWith(TAG, { limit: 50 }, expect.anything());
    expect(await screen.findByTestId('snapshot-compare')).toHaveTextContent('Main now');
  });

  it('the same hypothesis again says its first purpose was kept', async () => {
    mock(api.openHypothesis).mockResolvedValue(ok({ name: HYPO, title: 'Hartmut was born in Bremen', purpose: 'The 1871 letter names Bremen', kind: 'hypo', opened_by: 'owner', commit: 'c', status: 'exists' }));
    renderAt('/history');
    fireEvent.click(await screen.findByTestId('history-new-hypothesis'));
    const dialog = await screen.findByTestId('new-hypothesis-dialog');
    fireEvent.change(within(dialog).getByTestId('hypothesis-title'), { target: { value: 'Hartmut was born in Bremen' } });
    fireEvent.click(within(dialog).getByTestId('hypothesis-save'));
    await waitFor(() => expect(useToastStore.getState().message).toBe('“Hartmut was born in Bremen” is already open; its first purpose was kept'));
  });

  it('the title preview names a generated name for a script the slug can’t spell; a refused title with letters is not asked for letters', async () => {
    mock(api.openHypothesis).mockRejectedValue(new ApiError({ problem: { type: 'x', title: 'Branch not opened', status: 400, detail: 'invalid_title: control characters', code: 'invalid_title' } as never, request_id: 'x' }));
    renderAt('/history');
    fireEvent.click(await screen.findByTestId('history-new-hypothesis'));
    const dialog = await screen.findByTestId('new-hypothesis-dialog');
    fireEvent.change(within(dialog).getByTestId('hypothesis-title'), { target: { value: 'Анна — дочь Хартмута' } });
    expect(dialog).toHaveTextContent('Name: hypo/branch-… (made from the title)');
    fireEvent.click(within(dialog).getByTestId('hypothesis-save'));
    expect(await within(dialog).findByText('Use one line of text, without tabs or special characters')).toBeInTheDocument();
  });

  it('the abandon reason has the server’s limit and a counter', async () => {
    renderAt(`/history?branch_name=${encodeURIComponent(HYPO)}`);
    fireEvent.click(await screen.findByTestId('hypothesis-abandon'));
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByTestId('branch-discard-reason');
    expect(field).toHaveAttribute('maxlength', '2000');
    fireEvent.change(field, { target: { value: 'Too far' } });
    expect(dialog).toHaveTextContent('7 / 2000');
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
