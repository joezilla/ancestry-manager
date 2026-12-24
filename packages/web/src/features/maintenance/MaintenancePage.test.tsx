import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { MaintenancePage } from './MaintenancePage';

/** Story 26.4b — the Storage maintenance screen. */

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json', 'x-request-id': '01J0000000000000000000000Q' },
  });

const health = (configured: boolean) => ({ ok: true, version: 'x', blob_store: configured ? { configured: true, driver: 'local' } : { configured: false } });
const audit = {
  missing_blobs: [],
  unreferenced_blobs: [{ sha256: A, size: 2048 }],
  size_mismatches: [],
  shared_blobs: [],
  invalid_records: [],
  totals: { records: 3, blob_records: 2, stored_blobs: 3, stored_bytes: 4096, staged_references: 0, queued: 0 },
};
const unreferenced = (deletable: unknown[]) => ({
  deletable,
  within_grace: [{ sha256: B, size: 10, age_days: 30, recently_used: true }],
  age_unknown: [],
  grace_days: 7,
});

function server(opts: { configured?: boolean; deleteResponse?: Response } = {}) {
  let deleted = false;
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.includes('/api/health')) return Promise.resolve(json(health(opts.configured ?? true)));
    if (url.includes('/api/blobs/audit')) return Promise.resolve(json(audit));
    if (url.includes('/api/blobs/unreferenced')) return Promise.resolve(json({ ...unreferenced(deleted ? [] : [{ sha256: A, size: 2048, age_days: 30 }]), upstream: { name: null, remotes: false } }));
    if (url.includes('/api/blobs/delete_unreferenced')) {
      expect(init?.method).toBe('POST');
      deleted = true;
      return Promise.resolve(
        opts.deleteResponse ?? json({ deleted: [{ sha256: A, size: 2048 }], skipped: [], reclaimed_bytes: 2048, report_path: 'reports/maintenance/x.md', upstream: null }),
      );
    }
    return Promise.resolve(json({}));
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <MaintenancePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('MaintenancePage (Story 26.4b)', () => {
  it('no store: an explanation only, and no maintenance requests', async () => {
    const fetchMock = server({ configured: false });
    renderPage();
    expect(await screen.findByTestId('maintenance-no-store')).toHaveTextContent('Files are kept in git');
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/api/blobs/'))).toBe(false);
  });

  it('shows the audit and the unused files', async () => {
    server();
    renderPage();
    expect(await screen.findByTestId('maintenance-audit')).toHaveTextContent('3 records (2 in the store)');
    expect(screen.getByText(/Every record.s file is in the store/)).toBeInTheDocument();
    const unused = await screen.findByTestId('maintenance-unused');
    expect(unused).toHaveTextContent('1 can be deleted (2.0 KB)');
    expect(within(unused).getByRole('table', { name: 'Too recent (kept)' })).toHaveTextContent('used or uploaded recently');
  });

  it('Delete is enabled only after ticking the checkbox; success shows the result and refetches', async () => {
    const fetchMock = server();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete 1 unused file…' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('delete-unused-list')).toHaveTextContent(`${A.slice(0, 12)}…`);
    const confirm = within(dialog).getByRole('button', { name: 'Delete 1 file' });
    expect(confirm).toBeDisabled();
    fireEvent.click(within(dialog).getByLabelText(/permanently deleted/));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(await screen.findByTestId('maintenance-delete-result')).toHaveTextContent('Deleted 1 file, freeing 2.0 KB');
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/api/blobs/delete_unreferenced'))!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ sha256s: [A], confirmed: true });
    await waitFor(() => expect(screen.getByTestId('maintenance-unused')).toHaveTextContent('0 can be deleted'));
  });

  it('a refused delete (not level with upstream) shows the problem in the dialog', async () => {
    server({
      deleteResponse: json(
        { type: 'https://ancestry-manager.dev/errors/conflict', title: 'This copy is not up to date', status: 409, detail: 'this clone is 0 commit(s) ahead of and 1 behind origin/main', instance: 'request:x' },
        409,
      ),
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete 1 unused file…' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText(/permanently deleted/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 1 file' }));
    expect((await within(dialog).findAllByText(/This copy is not up to date/)).length).toBeGreaterThan(0);
  });

  it('Story 26.4b review: after a delete the dialog opens again unticked, and says which copy it checks', async () => {
    let round = 0;
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('/api/health')) return Promise.resolve(json(health(true)));
      if (url.includes('/api/blobs/audit')) return Promise.resolve(json(audit));
      if (url.includes('/api/blobs/unreferenced')) return Promise.resolve(json({ ...unreferenced([{ sha256: A, size: 2048, age_days: 30 }]), upstream: { name: 'origin/main', remotes: true } }));
      round += 1;
      return Promise.resolve(json({ deleted: [], skipped: [{ sha256: A, reason: 'referenced' }], reclaimed_bytes: 0, upstream: 'origin/main' }));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete 1 unused file…' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('delete-unused-upstream')).toHaveTextContent('checked against origin/main');
    fireEvent.click(within(dialog).getByLabelText(/permanently deleted/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 1 file' }));
    await screen.findByTestId('maintenance-delete-result');
    expect(round).toBe(1);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete 1 unused file…' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/permanently deleted/)).not.toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Delete 1 file' })).toBeDisabled();
  });
});

describe('deleteUnreferencedBlobsInBatches (Story 26.4b review)', () => {
  it('splits a list over the server cap into batches and merges the results', async () => {
    const { deleteUnreferencedBlobsInBatches, DELETE_BATCH_MAX } = await import('../../api/blob-maintenance');
    const shas = Array.from({ length: DELETE_BATCH_MAX + 2 }, (_, i) => i.toString(16).padStart(64, '0'));
    const sizes: number[] = [];
    globalThis.fetch = vi.fn((_url: string, init?: RequestInit) => {
      const sent = (JSON.parse(String(init?.body)) as { sha256s: string[] }).sha256s;
      sizes.push(sent.length);
      return Promise.resolve(json({ deleted: sent.map((s) => ({ sha256: s, size: 1 })), skipped: [], reclaimed_bytes: sent.length, report_path: `r${sizes.length}.md`, upstream: null }));
    }) as unknown as typeof fetch;
    const r = await deleteUnreferencedBlobsInBatches(shas);
    expect(sizes).toEqual([DELETE_BATCH_MAX, 2]);
    expect(r.deleted).toHaveLength(DELETE_BATCH_MAX + 2);
    expect(r.reclaimed_bytes).toBe(DELETE_BATCH_MAX + 2);
    expect(r.report_path).toBe('r1.md, r2.md');
  });
});
