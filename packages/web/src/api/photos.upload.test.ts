import { describe, expect, it, vi } from 'vitest';
import { uploadImage } from './photos';

/** Story 26.4b review — uploadImage's create_attachment body: storage blob for a blob upload, the old body otherwise. */

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': '01J0000000000000000000000Q' } });

async function createBody(upload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve(url.includes('/api/upload_attachment') ? json(upload) : json({ status: 'applied' })),
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  await uploadImage(new File(['x'], 'p.png', { type: 'image/png' }));
  const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/api/create_attachment')) as unknown as [string, RequestInit];
  return JSON.parse(String(call[1].body)) as Record<string, unknown>;
}

const base = { attachment_id: 'AT-1', kind: 'img', mime: 'image/png', sha256: 'a'.repeat(64), size_bytes: 1, original_filename: 'p.png', batch_id: 'B' };

describe('uploadImage (Story 26.4b)', () => {
  it('blob upload: storage blob, no local_path, applied directly', async () => {
    const body = await createBody({ ...base, storage: 'blob' });
    expect(body).toEqual({ attachment_id: 'AT-1', kind: 'img', mime: 'image/png', storage: 'blob', sha256: 'a'.repeat(64), size_bytes: 1, original_filename: 'p.png', direct_execute: true });
  });

  it('git upload (no store): exactly the old body, keys in the old order', async () => {
    const body = await createBody({ ...base, storage: 'git', local_path: 'attachments/img/p.png' });
    expect(Object.keys(body)).toEqual(['attachment_id', 'kind', 'mime', 'local_path', 'sha256', 'size_bytes', 'original_filename', 'direct_execute']);
    expect(body).not.toHaveProperty('storage');
  });
});
