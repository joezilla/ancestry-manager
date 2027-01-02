import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { MaintenancePage } from './MaintenancePage';
import { StatusCard } from './StatusCard';

/** Stories 26.4b and 32.7 — the Storage maintenance screen. */

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json', 'x-request-id': '01J0000000000000000000000Q' },
  });

const health = (configured: boolean) => ({ ok: true, version: 'x', blob_store: configured ? { configured: true, driver: 'local' } : { configured: false } });
const AT = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const AT2 = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Y';
const SRC = 'S-01HX5K3J9P0E2VKQ8M2NWNZA0Z';
const C = 'c'.repeat(64);
const healthyAudit = {
  missing_blobs: [],
  unreferenced_blobs: [{ sha256: A, size: 2048 }],
  size_mismatches: [],
  shared_blobs: [],
  invalid_records: [],
  totals: { records: 3, blob_records: 2, stored_blobs: 3, stored_bytes: 4096, staged_references: 0, queued: 0 },
  attachments: {},
};
const brokenAudit = {
  ...healthyAudit,
  missing_blobs: [{ attachment_id: AT, sha256: C }],
  size_mismatches: [{ attachment_id: AT2, sha256: B, record_size: 2048, stored_size: 1024 }],
  attachments: {
    [AT]: { name: 'brief-1912.pdf', used_by: [{ id: SRC, type: 'source', display_name: 'Letter from Karl to Hedda, 1912', role: 'primary_scan' }] },
    [AT2]: { name: 'taufregister.jpg', used_by: [] },
  },
};
const lastKnown = {
  [A]: { attachment_id: AT, original_filename: 'scan-0042-retake.jpg', mime: 'image/jpeg', kind: 'img', unused_since: '2026-12-02T10:00:00Z', last_used_by: { id: SRC, type: 'source', display_name: 'Postcard from Köln, 1915', deleted: false } },
};
const unreferenced = (deletable: unknown[]) => ({
  deletable,
  within_grace: [{ sha256: B, size: 10, age_days: 30, recently_used: true }],
  age_unknown: [],
  grace_days: 7,
  last_known: lastKnown,
});

function server(opts: { configured?: boolean; deleteResponse?: Response; audit?: unknown; upstream?: unknown; extra?: (url: string, init?: RequestInit) => Response | undefined } = {}) {
  let deleted = false;
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const extra = opts.extra?.(url, init);
    if (extra) return Promise.resolve(extra);
    if (url.includes('/api/health')) return Promise.resolve(json(health(opts.configured ?? true)));
    if (url.includes('/api/blobs/audit')) return Promise.resolve(json(opts.audit ?? healthyAudit));
    if (url.includes('/api/blobs/unreferenced')) return Promise.resolve(json({ ...unreferenced(deleted ? [] : [{ sha256: A, size: 2048, age_days: 30 }]), upstream: opts.upstream ?? { name: null, remotes: false } }));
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

async function openDeleteDialog() {
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select scan-0042-retake.jpg' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete 1 selected…' }));
  return screen.findByRole('dialog');
}

describe('MaintenancePage (Stories 26.4b, 32.7)', () => {
  it('no store: an explanation only, and no maintenance requests', async () => {
    const fetchMock = server({ configured: false });
    renderPage();
    expect(await screen.findByTestId('maintenance-no-store')).toHaveTextContent('Files are kept in git');
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/api/blobs/'))).toBe(false);
  });

  it('with file storage: the status shows the upload queue, and stuck files by name with the ID behind the copy icon', async () => {
    const s3Health = {
      ok: true,
      version: 'x',
      blob_store: {
        configured: true,
        driver: 's3',
        outbox: { pending: 12, bytes: 3 * 1024 * 1024, failed: 0, online: true, in_flight: 2, stuck: 1, stuck_reason: 'refused by file storage: x', sent_last_10_min: 40, oldest: new Date(Date.now() - 5 * 60_000).toISOString() },
      },
    };
    const fetchMock = server({
      extra: (url) => {
        if (url.includes('/api/health')) return json(s3Health);
        if (url.includes('/api/blob_queue')) {
          return json({
            configured: true,
            queued: [
              { sha256: C, size: 2048, state: 'stuck', attempts: 3, last_error: 'refused by file storage: blob store put failed (EntityTooLarge, HTTP 413)', attachment_id: AT, name: 'film-1958.mp4' },
              { sha256: B, size: 10, state: 'sending', attempts: 0 },
            ],
          });
        }
        return undefined;
      },
    });
    renderPage();
    const status = await screen.findByTestId('maintenance-status');
    await waitFor(() => expect(status).toHaveTextContent('sending now'));
    expect(status).toHaveTextContent('9waiting to upload');
    expect(status).toHaveTextContent('2sending now');
    expect(status).toHaveTextContent('1stuck');
    expect(status).toHaveTextContent('3.0 MBwaiting in all');
    expect(status).toHaveTextContent('40sent in the last 10 min');
    const stuck = await screen.findByTestId('maintenance-stuck');
    expect(within(stuck).getByText('film-1958.mp4')).toBeInTheDocument();
    expect(stuck).toHaveTextContent('EntityTooLarge');
    expect(stuck).not.toHaveTextContent(AT); // the ID sits behind IdCopy only
    expect(stuck).not.toHaveTextContent(B); // only stuck files are listed
    expect(fetchMock.mock.calls.some((c) => String(c[0]) === '/api/blob_queue?names=1')).toBe(true);
  });

  it('all good: the status says so, and unused files are listed by name with their last use', async () => {
    server();
    renderPage();
    const status = await screen.findByTestId('maintenance-status');
    expect(status).toHaveAttribute('data-state', 'ok');
    expect(status).toHaveTextContent('All 2 files are stored and intact');
    expect(status).toHaveTextContent('You can free 2.0 KB');
    expect(screen.queryByTestId('maintenance-attention')).not.toBeInTheDocument();
    const unused = await screen.findByTestId('maintenance-unused');
    expect(unused).toHaveTextContent('1 unused file · 2.0 KB');
    const rows = within(unused).getAllByTestId('maintenance-unused-row');
    expect(rows[0]).toHaveTextContent('scan-0042-retake.jpg');
    expect(within(rows[0]!).getByRole('link', { name: 'Postcard from Köln, 1915' })).toHaveAttribute('href', `/sources/${SRC}`);
    // A recently used file: listed, but it can't be ticked.
    expect(rows[1]).toHaveTextContent('File · name not known');
    expect(rows[1]).toHaveTextContent('Recent, kept');
    expect(within(rows[1]!).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(unused).not.toHaveTextContent(A.slice(0, 12));
  });

  it('behind GitHub: says to sync first, keeps Delete off, and the button syncs', async () => {
    let synced = false;
    const status = (behind: number) => ({ mode: 'local', remote: 'origin/main', has_remote: true, branch: 'main', on_main: true, ahead: 0, behind, checked_at: '2026-12-30T19:00:00Z', check_error: null, running: false, last_sync: null });
    server({
      extra: (url, init) => {
        if (url.includes('/api/sync/status')) return json(status(synced ? 0 : 422));
        if (url.endsWith('/api/sync') && init?.method === 'POST') {
          synced = true;
          return json({ ...status(0), last_sync: { at: '2026-12-30T19:01:00Z', outcome: 'pulled', pulled: 422, pushed: false } });
        }
        return undefined;
      },
    });
    renderPage();
    const notice = await screen.findByTestId('maintenance-sync');
    expect(notice).toHaveTextContent('422 new changes there');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select scan-0042-retake.jpg' }));
    expect(screen.getByRole('button', { name: 'Delete 1 selected…' })).toBeDisabled();
    fireEvent.click(within(notice).getByRole('button', { name: 'Sync with GitHub' }));
    expect(await screen.findByTestId('maintenance-sync-result')).toHaveTextContent('Got 422 changes from GitHub.');
    await waitFor(() => expect(screen.getByTestId('maintenance-sync')).toHaveTextContent('Up to date with GitHub'));
  });

  it('off main: says why nothing can be deleted, and offers no ticking', async () => {
    server({ extra: (url) => (url.includes('/api/blobs/unreferenced') ? json({ ...unreferenced([{ sha256: A, size: 2048, age_days: 30 }]), off_main_branch: 'test' }) : undefined) });
    renderPage();
    expect(await screen.findByTestId('maintenance-off-main')).toHaveTextContent('checkout is on “test”, not main');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Reattach…' }).length).toBeGreaterThan(0);
  });

  it('Story 29.10: other branches no longer block deleting (their files count as used)', async () => {
    server({ extra: (url) => (url.includes('/api/blobs/unreferenced') ? json({ ...unreferenced([{ sha256: A, size: 2048, age_days: 30 }]), other_branches: 2 }) : undefined) });
    renderPage();
    expect((await screen.findAllByRole('checkbox')).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('maintenance-off-main')).not.toBeInTheDocument();
  });

  it('problems: one card each, by file name and record name, with its fix', async () => {
    server({ audit: brokenAudit });
    renderPage();
    const status = await screen.findByTestId('maintenance-status');
    expect(status).toHaveAttribute('data-state', 'attention');
    expect(status).toHaveTextContent('2 files need attention');
    const cards = await screen.findAllByTestId('maintenance-problem');
    expect(cards[0]).toHaveTextContent('brief-1912.pdf');
    expect(cards[0]).toHaveTextContent('Missing from the store');
    expect(within(cards[0]!).getByRole('link', { name: 'Letter from Karl to Hedda, 1912' })).toBeInTheDocument();
    expect(within(cards[0]!).getByRole('button', { name: 'Upload the file again' })).toBeInTheDocument();
    expect(within(cards[0]!).getByRole('link', { name: 'Open the source' })).toHaveAttribute('href', `/sources/${SRC}`);
    expect(cards[1]).toHaveTextContent('taufregister.jpg');
    expect(cards[1]).toHaveTextContent('Not attached to any record.');
    expect(within(cards[1]!).getByRole('button', { name: 'Check the stored copy' })).toBeInTheDocument();
  });

  it('checking a mismatched file says what was found', async () => {
    server({ audit: brokenAudit, extra: (url) => (url.includes('/api/blobs/verify/') ? json({ sha256: B, ok: true, size: 1024 }) : undefined) });
    renderPage();
    const cards = await screen.findAllByTestId('maintenance-problem');
    fireEvent.click(within(cards[1]!).getByRole('button', { name: 'Check the stored copy' }));
    expect(await within(cards[1]!).findByTestId('maintenance-problem-note')).toHaveTextContent('The stored copy is intact');
  });

  it('re-uploading a different file fixes nothing and says so', async () => {
    server({ audit: brokenAudit, extra: (url) => (url.includes('/api/upload_attachment') ? json({ attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA10', sha256: 'd'.repeat(64), kind: 'doc', mime: 'application/pdf', size_bytes: 5, storage: 'blob' }) : undefined) });
    renderPage();
    const cards = await screen.findAllByTestId('maintenance-problem');
    const input = within(cards[0]!).getByTestId('maintenance-reupload-input');
    fireEvent.change(input, { target: { files: [new File(['other'], 'other.pdf', { type: 'application/pdf' })] } });
    expect(await within(cards[0]!).findByTestId('maintenance-problem-note')).toHaveTextContent('That is a different file');
  });

  it('only ticked files are deleted; the confirm needs the checkbox; success shows the result and refetches', async () => {
    const fetchMock = server();
    renderPage();
    expect(await screen.findByRole('button', { name: 'Delete selected…' })).toBeDisabled();
    const dialog = await openDeleteDialog();
    expect(within(dialog).getByTestId('delete-unused-list')).toHaveTextContent('scan-0042-retake.jpg');
    const confirm = within(dialog).getByRole('button', { name: 'Delete 1 file' });
    expect(confirm).toBeDisabled();
    fireEvent.click(within(dialog).getByLabelText(/permanently deleted/));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(await screen.findByTestId('maintenance-delete-result')).toHaveTextContent('Deleted 1 file, freeing 2.0 KB');
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/api/blobs/delete_unreferenced'))!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ sha256s: [A], confirmed: true });
    await waitFor(() => expect(screen.getByTestId('maintenance-unused')).toHaveTextContent('Nothing to delete yet · 1 unused file is kept for now'));
  });

  it('a refused delete (not level with upstream) shows the problem in the dialog', async () => {
    server({
      deleteResponse: json(
        { type: 'https://ancestry-manager.dev/errors/conflict', title: 'This copy is not up to date', status: 409, detail: 'this clone is 0 commit(s) ahead of and 1 behind origin/main', instance: 'request:x' },
        409,
      ),
    });
    renderPage();
    const dialog = await openDeleteDialog();
    fireEvent.click(within(dialog).getByLabelText(/permanently deleted/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 1 file' }));
    expect((await within(dialog).findAllByText(/This copy is not up to date/)).length).toBeGreaterThan(0);
  });

  it('Story 26.4b review: the dialog says which copy it checks, and opens again unticked', async () => {
    server({ upstream: { name: 'origin/main', remotes: true }, deleteResponse: json({ deleted: [], skipped: [{ sha256: A, reason: 'referenced' }], reclaimed_bytes: 0, upstream: 'origin/main' }) });
    renderPage();
    const dialog = await openDeleteDialog();
    expect(within(dialog).getByTestId('delete-unused-upstream')).toHaveTextContent('checked against origin/main');
    fireEvent.click(within(dialog).getByLabelText(/permanently deleted/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 1 file' }));
    await screen.findByTestId('maintenance-delete-result');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('reattach: pick a record and attach the stored file to it (a new attachment record, then the link)', async () => {
    const posted: Array<[string, unknown]> = [];
    server({
      extra: (url, init) => {
        if (url.includes('/api/search')) return json({ hits: [{ id: SRC, type: 'source', displayName: 'Postcard from Köln, 1915', snippet: '', rank: 0 }, { id: 'PH-01HX5K3J9P0E2VKQ8M2NWNZA11', type: 'photo', displayName: 'Not offered', snippet: '', rank: 1 }] });
        if (url.includes('/api/create_attachment') || url.includes('/api/attach_to_entity')) {
          posted.push([url, JSON.parse(String(init?.body))]);
          return json({ status: 'applied', request_id: '01J0000000000000000000000R' });
        }
        return undefined;
      },
    });
    renderPage();
    const rows = await screen.findAllByTestId('maintenance-unused-row');
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Reattach…' }));
    const dialog = await screen.findByTestId('unused-file-dialog');
    expect(within(dialog).getByRole('img', { name: 'Preview of scan-0042-retake.jpg' })).toHaveAttribute('src', `/api/blobs/content/${A}`);
    fireEvent.change(within(dialog).getByLabelText('Attach to'), { target: { value: 'Köln' } });
    const option = await within(dialog).findByRole('button', { name: /Postcard from Köln, 1915/ });
    expect(within(dialog).queryByText('Not offered')).not.toBeInTheDocument();
    fireEvent.click(option);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach to Postcard from Köln, 1915' }));
    expect(await screen.findByTestId('maintenance-attached')).toHaveTextContent('Attached scan-0042-retake.jpg to Postcard from Köln, 1915');
    expect(posted.map(([u]) => u.replace(/.*\/api\//, ''))).toEqual(['create_attachment', 'attach_to_entity']);
    const create = posted[0]![1] as Record<string, unknown>;
    expect(create).toMatchObject({ kind: 'img', mime: 'image/jpeg', storage: 'blob', sha256: A, size_bytes: 2048, original_filename: 'scan-0042-retake.jpg', direct_execute: true });
    expect(posted[1]![1]).toMatchObject({ target_entity: SRC, attachment_id: create.attachment_id, role: 'supporting_scan', direct_execute: true });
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
  it('the queue figures add up: waiting + sending + stuck = pending; files set aside get a figure of their own', () => {
    render(
      <StatusCard
        problems={0}
        intactFiles={3}
        checkedFiles={3}
        records={3}
        storedFiles={3}
        storedBytes={300}
        queued={10}
        freeable={0}
        outbox={{ pending: 10, bytes: 1000, failed: 2, online: true, in_flight: 3, stuck: 1, retrying: 0, sent_last_10_min: 0 }}
      />,
    );
    const status = screen.getByTestId('maintenance-status');
    expect(status).toHaveTextContent('6waiting to upload');
    expect(status).toHaveTextContent('3sending now');
    expect(status).toHaveTextContent('1stuck');
    expect(status).toHaveTextContent('2set aside (checksum)');
  });
});
