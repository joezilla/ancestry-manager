import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEvidenceImage } from './use-evidence-image';
import type { Evidence, SourceFrontmatter } from '../person/types';

const AT_PRIMARY = 'AT-01JAAAAAAAAAAAAAAAAAAAAAAA';
const AT_OTHER = 'AT-01JBBBBBBBBBBBBBBBBBBBBBBB';
const AT_PDF = 'AT-01JCCCCCCCCCCCCCCCCCCCCCCC';

const AT_BLOB = 'AT-01JDDDDDDDDDDDDDDDDDDDDDDD';
const att: Record<string, { kind: string; local_path?: string; storage?: string }> = {
  [AT_BLOB]: { kind: 'img', storage: 'blob' },
  [AT_PRIMARY]: { kind: 'img', local_path: 'attachments/img/primary.jpg' },
  [AT_OTHER]: { kind: 'img', local_path: 'attachments/img/other.jpg' },
  [AT_PDF]: { kind: 'doc', local_path: 'attachments/doc/transcript.pdf' },
};

function mockFetch() {
  globalThis.fetch = vi.fn((url: string) => {
    const id = new URL(url, 'http://x').searchParams.get('id')!;
    return Promise.resolve(
      new Response(JSON.stringify({ frontmatter: { id, type: 'attachment', ...att[id] }, body: '' }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-request-id': '01J0000000000000000000000Q' },
      }),
    );
  }) as unknown as typeof fetch;
}

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
}

const source = (over: Partial<SourceFrontmatter>) => ({ id: 'S-X', type: 'source', ...over }) as SourceFrontmatter;
const ev = (over: Partial<Evidence> = {}) =>
  ({ id: 'EV-X', statement: 's', surety: 'high', created: '', created_by: { kind: 'human' }, ...over }) as Evidence;

describe('useEvidenceImage', () => {
  afterEach(() => vi.restoreAllMocks());

  it('uses the primary scan when the evidence cites none (skipping non-images)', async () => {
    mockFetch();
    const s = source({
      attachments: [
        { attachment_id: AT_PDF, role: 'transcript' },
        { attachment_id: AT_OTHER, role: 'supporting_scan' },
        { attachment_id: AT_PRIMARY, role: 'primary_scan' },
      ],
    });
    const { result } = renderHook(() => useEvidenceImage(s, ev()), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.url).toBe(`/api/serve_attachment/${AT_PRIMARY}`);
  });

  it('a blob image (no local_path) is chosen and served by id (Story 26.4b)', async () => {
    mockFetch();
    const s = source({ attachments: [{ attachment_id: AT_BLOB, role: 'primary_scan' }] });
    const { result } = renderHook(() => useEvidenceImage(s, ev()), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.url).toBe(`/api/serve_attachment/${AT_BLOB}`);
  });

  it('prefers the scan the evidence cites', async () => {
    mockFetch();
    const s = source({
      attachments: [
        { attachment_id: AT_PRIMARY, role: 'primary_scan' },
        { attachment_id: AT_OTHER, role: 'supporting_scan' },
      ],
    });
    const { result } = renderHook(() => useEvidenceImage(s, ev({ attachment_ids: [AT_OTHER] })), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.url).toBe(`/api/serve_attachment/${AT_OTHER}`);
    expect(result.current.attachmentId).toBe(AT_OTHER);
  });

  it('a viewer page in external_image_url is a link, never an image', () => {
    const s = source({ external_image_url: 'https://app.arkivdigital.se/volume/v222415?image=18150' });
    const { result } = renderHook(() => useEvidenceImage(s, ev()), { wrapper });
    expect(result.current.url).toBeNull();
    expect(result.current.externalPage).toBe('https://app.arkivdigital.se/volume/v222415?image=18150');
  });

  it('an external URL that is an image file is shown', () => {
    const s = source({ external_image_url: 'https://example.com/scan.jpg' });
    const { result } = renderHook(() => useEvidenceImage(s, ev()), { wrapper });
    expect(result.current.url).toBe('https://example.com/scan.jpg');
  });
});
