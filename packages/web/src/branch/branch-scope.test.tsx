import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ESLint } from 'eslint';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiGet } from '../api/client';
import { getAttachmentThumbnailUrl, getAttachmentUrl, getServeAttachmentUrl } from '../api/entities';
import { dropQueryClient, existingQueryClient, getQueryClient } from '../api/query-client';
import { LiveUpdatesProvider, useLiveUpdates } from '../live/LiveUpdatesProvider';
import type { StagedWriteEvent, StagedWritesStreamOptions } from '../api/sse';
import { useSession } from '../auth/session-store';
import { branchFromSearch, useBranchStore } from './branch-store';

/** Story 29.4 AC5/AC6 — the viewed branch reaches every request and every cache. */
const view = (b: string) => useBranchStore.getState().setViewed(b);

describe('requests follow the viewed branch', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchSpy = vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => view('main'));

  const sent = (): Record<string, string> => (fetchSpy.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;

  it('no header on main; the percent-encoded branch otherwise', async () => {
    await apiGet('/api/albums');
    expect(Object.keys(sent()).map((k) => k.toLowerCase())).not.toContain('x-rootline-branch');
    fetchSpy.mockClear();
    view('import/żółw');
    await apiGet('/api/albums');
    expect(sent()['x-rootline-branch']).toBe(encodeURIComponent('import/żółw'));
  });

  it('URLs the browser loads itself carry ?branch= off main', () => {
    expect(getAttachmentUrl('a/b.pdf')).toBe('/api/attachment?path=a%2Fb.pdf');
    view('dev');
    expect(getAttachmentUrl('a/b.pdf')).toBe('/api/attachment?path=a%2Fb.pdf&branch=dev');
    expect(getAttachmentThumbnailUrl('AT-1')).toBe('/api/attachment_thumbnail/AT-1?branch=dev');
    expect(getServeAttachmentUrl('AT-1')).toBe('/api/serve_attachment/AT-1?branch=dev');
  });

  it('reads refs/heads/<name> in the URL as <name>, as the server does', () => {
    expect(branchFromSearch('?branch=refs/heads/dev')).toBe('dev');
    expect(branchFromSearch('?branch=')).toBe('main');
  });
});

describe('one cache per branch', () => {
  it('main’s cached data survives a trip to a branch and back; a discarded branch starts empty', () => {
    const main = getQueryClient('main');
    main.setQueryData(['albums'], ['Main album']);
    const dev = getQueryClient('dev');
    expect(dev).not.toBe(main);
    expect(dev.getQueryData(['albums'])).toBeUndefined();
    dev.setQueryData(['albums'], ['Dev album']);
    expect(getQueryClient('main').getQueryData(['albums'])).toEqual(['Main album']);
    dropQueryClient('dev');
    expect(existingQueryClient('dev')).toBeUndefined();
    expect(getQueryClient('dev').getQueryData(['albums'])).toBeUndefined();
    dropQueryClient('dev');
  });

  it('a live event for another branch reaches no subscriber and leaves the viewed cache alone', () => {
    useSession.setState({ mode: 'local' });
    view('main');
    let opts!: StagedWritesStreamOptions;
    const qc = getQueryClient('main');
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const other = getQueryClient('dev');
    const otherSpy = vi.spyOn(other, 'invalidateQueries');
    const received: StagedWriteEvent[] = [];
    function Sub() {
      const live = useLiveUpdates();
      useEffect(() => live?.subscribe((e) => received.push(e)), [live]);
      return null;
    }
    render(
      <QueryClientProvider client={qc}>
        <LiveUpdatesProvider connect={(o) => ((opts = o), { close: () => undefined })} coalesceMs={10}>
          <Sub />
        </LiveUpdatesProvider>
      </QueryClientProvider>,
    );
    act(() => {
      opts.onEvent({ type: 'changed', at: 'x', request_id: 'r', operation: 'approve', actor: { kind: 'human', label: 'you' }, entities: [{ type: 'person', id: 'P-1', op: 'upsert' }], staged: [], branch: 'dev' });
      opts.onEvent({ type: 'staged', request_id: 'r2', target_entity: undefined, operation: 'create_album', batch_id: 'B', proposed_by_agent: 'a', proposed_at: 'x', branch: 'dev' });
    });
    expect(received).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    expect(otherSpy).toHaveBeenCalledWith({ refetchType: 'none' });
    dropQueryClient('dev');
  });
});

describe('ESLint keeps links on the branch', () => {
  it('refuses Link, NavLink, Navigate and useNavigate straight from react-router in app code', async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
    const eslint = new ESLint({ cwd: root });
    const [result] = await eslint.lintText("import { Link, useNavigate } from 'react-router';\nexport const x = [Link, useNavigate];\n", {
      filePath: path.join(root, 'packages/web/src/features/example/Example.tsx'),
    });
    const rules = result!.messages.map((m) => m.ruleId);
    expect(rules).toContain('no-restricted-imports');
  });
});
