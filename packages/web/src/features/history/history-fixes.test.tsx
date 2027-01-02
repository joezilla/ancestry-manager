import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router';
import type { BranchList } from '../../api/branches';
import type { BranchChanges } from '../../api/diff';

const snaps = vi.hoisted(() => ({ result: { list: [] as unknown[] | undefined, error: null as unknown } }));
vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  getBranches: vi.fn(),
  getDiscardedBranches: vi.fn(() => Promise.resolve({ data: { discarded: [] }, request_id: 'x' })),
  getMerges: vi.fn(() => Promise.resolve({ data: { merges: [] }, request_id: 'x' })),
}));
vi.mock('../../api/snapshots', async (orig) => {
  const real = await orig<typeof import('../../api/snapshots')>();
  return { ...real, useSnapshotsResult: () => snaps.result, useSnapshots: () => snaps.result.list ?? [] };
});
vi.mock('../../api/diff', async (orig) => ({ ...(await orig<object>()), getBranchChanges: vi.fn(), getEntityDiff: vi.fn() }));

import * as api from '../../api/branches';
import * as diff from '../../api/diff';
import { ApiError } from '../../api';
import { HistoryPage } from './HistoryPage';
import { CompareDialog } from '../../ui/CompareDialog';
import { useBranchStore } from '../../branch/branch-store';

/** Story 35.9 — the History screen's small fixes (invented names). */
const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const P2 = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';
const onlyMain: BranchList = { branches: [{ name: 'main', ahead: 0, behind: 0, open: true }] };
const withDev: BranchList = { branches: [{ name: 'main', ahead: 0, behind: 0, open: true }, { name: 'dev', ahead: 2, behind: 0, open: false, title: 'Holm letters', kind: 'plain', review: null, pending_proposals: 0, yours: true }] };
const page = (over: Partial<BranchChanges>): BranchChanges => ({ branch: 'dev', from_sha: 'a', to_sha: 'b', changes: [], names: {}, next_cursor: null, ...over });
const change = (id: string, name: string | null) => ({ id, type: 'person', name, change: 'modified' as const, fields: [{ path: '/display_name', from: 'a', to: 'b' }] as never });

function Where() {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search} ${useNavigationType()}`}</div>;
}

let lastQc: QueryClient;
function renderAt(url: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  lastQc = qc;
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
  snaps.result = { list: [], error: null };
  useBranchStore.getState().setViewed('main');
});

describe('History panel and lists (Story 35.9)', () => {
  it('"No other branches." waits for the branch list', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    mock(api.getBranches).mockReturnValue(new Promise((r) => (resolve = r)) as never);
    renderAt('/history');
    expect(screen.queryByText('No other branches.')).toBeNull();
    resolve(ok(onlyMain));
    expect(await screen.findByText('No other branches.')).toBeInTheDocument();
  });

  it('while snapshots load, a failed branch list does not turn into "No snapshots yet"', async () => {
    snaps.result = { list: undefined, error: null };
    mock(api.getBranches).mockRejectedValue(new ApiError({ problem: { type: 'x', title: 'Branches not read', status: 500, detail: 'x', instance: 'x' } as never, request_id: 'x' as never }));
    renderAt('/history');
    await waitFor(() => expect(api.getBranches).toHaveBeenCalled());
    await screen.findByText('Branches not read');
    expect(screen.queryByText('No snapshots yet')).toBeNull();
  });

  it('a change row shows the name or a type label (never the bare ID), with the ID behind IdCopy outside the button', async () => {
    mock(api.getBranches).mockResolvedValue(ok(withDev));
    mock(diff.getBranchChanges).mockResolvedValue(ok(page({ changes: [change(P1, 'Ida Holm'), change(P2, null)] })));
    renderAt('/history?branch_name=dev');
    const rows = await screen.findByTestId('history-changes');
    expect(within(rows).getByText('Ida Holm')).toBeInTheDocument();
    expect(within(rows).getByText('Unknown person')).toBeInTheDocument();
    expect(within(rows).queryByText(P2)).toBeNull();
    const button = screen.getByTestId(`history-change-${P2}`);
    expect(within(button).queryByTestId('id-copy')).toBeNull();
    expect(within(rows).getAllByTestId('id-copy').map((b) => b.getAttribute('data-id'))).toEqual([P1, P2]);
  });

  it('"Show more" aborts its request when the list unmounts', async () => {
    mock(api.getBranches).mockResolvedValue(ok(withDev));
    let seen: AbortSignal | undefined;
    mock(diff.getBranchChanges).mockImplementation(((_n: string, q: { cursor?: string }, o?: { signal?: AbortSignal }) => {
      if (!q.cursor) return Promise.resolve(ok(page({ changes: [change(P1, 'Ida Holm')], next_cursor: 'c2' })));
      seen = o?.signal;
      return new Promise(() => undefined);
    }) as never);
    const view = renderAt('/history?branch_name=dev');
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(seen).toBeDefined());
    expect(seen!.aborted).toBe(false);
    view.unmount();
    expect(seen!.aborted).toBe(true);
  });
  it('review 35.9 (AC6): "Show more" aborts its request when the first page changes (a refetch)', async () => {
    mock(api.getBranches).mockResolvedValue(ok(withDev));
    let seen: AbortSignal | undefined;
    mock(diff.getBranchChanges).mockImplementation(((_n: string, q: { cursor?: string }, o?: { signal?: AbortSignal }) => {
      if (!q.cursor) return Promise.resolve(ok(page({ changes: [change(P1, 'Ida Holm')], next_cursor: 'c2' })));
      seen = o?.signal;
      return new Promise(() => undefined);
    }) as never);
    renderAt('/history?branch_name=dev');
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(seen).toBeDefined());
    expect(seen!.aborted).toBe(false);
    await lastQc.refetchQueries({ queryKey: ['branch-changes'] });
    await waitFor(() => expect(seen!.aborted).toBe(true));
  });
});

describe('CompareDialog title (Story 35.9)', () => {
  it('is the type label when the record has no name, never the ID', async () => {
    mock(diff.getEntityDiff).mockResolvedValue(ok({ from_sha: 'a', to_sha: 'b', names: {}, change: { ...change(P2, null), fields: [] } }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <CompareDialog id={P2} from="main" to="dev" fromLabel="main" toLabel="Holm letters" columns={{ before: 'Main', after: 'Branch' }} onClose={() => undefined} />
      </QueryClientProvider>,
    );
    const title = await screen.findByText('Unknown person');
    expect(title.closest('#snap-compare-title')).not.toBeNull();
    expect(screen.queryByText(P2)).toBeNull();
  });
});

describe('History ?kind= cleanup', () => {
  it('an unknown kind, or one where it does not apply (main, the snapshot list), leaves the URL with replace; a valid one stays', async () => {
    mock(api.getBranches).mockResolvedValue(ok(withDev));
    mock(diff.getBranchChanges).mockResolvedValue(ok(page({})));
    for (const [from, to] of [
      ['/history?branch_name=dev&kind=junk', '/history?branch_name=dev'],
      ['/history?branch_name=dev&kind=moved', '/history?branch_name=dev'],
      ['/history?branch_name=main&kind=added', '/history?branch_name=main'],
      ['/history?kind=added', '/history'],
    ] as const) {
      const v = renderAt(from);
      await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`${to} REPLACE`));
      v.unmount();
    }
    renderAt('/history?branch_name=dev&kind=deleted');
    await screen.findByTestId('history-kind-filter');
    expect(screen.getByTestId('where')).toHaveTextContent('/history?branch_name=dev&kind=deleted POP');
  });
});

describe('History ?type=', () => {
  it('narrows a branch’s changes to one library’s records, with a chip that shows every type again; elsewhere it leaves the URL', async () => {
    mock(api.getBranches).mockResolvedValue(ok(withDev));
    mock(diff.getBranchChanges).mockResolvedValue(ok(page({})));
    const first = renderAt('/history?branch_name=dev&kind=deleted&type=source');
    const chip = await screen.findByTestId('history-type-filter');
    expect(chip).toHaveTextContent('Sources only');
    await waitFor(() => expect(diff.getBranchChanges).toHaveBeenCalledWith('dev', expect.objectContaining({ kinds: ['deleted'], types: ['source'] }), expect.anything()));
    fireEvent.click(chip);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/history?branch_name=dev&kind=deleted REPLACE'));
    first.unmount();
    for (const [from, to] of [
      ['/history?branch_name=dev&type=person', '/history?branch_name=dev'],
      ['/history?type=source', '/history'],
    ] as const) {
      const v = renderAt(from);
      await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`${to} REPLACE`));
      v.unmount();
    }
  });
});

