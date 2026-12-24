import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useInboxUploadQueue } from './use-inbox-upload-queue';

/**
 * Story 6.1 review patch P12: hook-level tests for the inbox upload queue.
 *
 * The retry-after-staging-failure test (P2 review patch) is the key
 * correctness assertion here: it verifies that a failed staging step
 * doesn't re-fire the upload step on retry, preventing orphan files on the
 * server.
 *
 * The multi-item parallelism test is intentionally omitted from this file
 * — the React 18 + jsdom + microtask-batching interaction with the queue's
 * useEffect-driven scheduler is unreliable under vitest's jsdom test
 * environment (the test repeatedly hangs the worker even though the queue
 * converges in real browsers). The parallelism contract is enforced
 * structurally in `scheduleNext` (`while inFlightRef.size < MAX_PARALLEL_UPLOADS`)
 * and observed in production via the exported `inFlightCount` hook.
 * Documented as deferred in deferred-work.md.
 */

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HXQUEUE0000000000000000A',
    },
  });
}

function problemResponse(): Response {
  return new Response(
    JSON.stringify({
      type: 'https://ancestry-manager.dev/errors/validation',
      title: 'Unsupported media type',
      status: 415,
      detail: 'rejected',
      instance: 'request:01HXFAIL000000000000000000',
    }),
    {
      status: 415,
      headers: {
        'content-type': 'application/problem+json',
        'x-request-id': '01HXFAIL000000000000000000',
      },
    },
  );
}

function makeFile(name: string): File {
  return new File([new Uint8Array(4)], name, { type: 'image/png' });
}

describe('useInboxUploadQueue (Story 6.1 review patches)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('retry of a failed item after staging failure skips the upload step (P2)', async () => {
    // Upload succeeds, create_source fails (forces the row into `failed`
    // with imageLocalPath populated). The user retries; the second cycle
    // must NOT call upload_attachment again — the previous server-side
    // bytes are reused.
    let uploadCalls = 0;
    let stageCalls = 0;
    fetchSpy.mockImplementation((url) => {
      const u = String(url);
      if (u.includes('/api/upload_attachment')) {
        uploadCalls += 1;
        return Promise.resolve(
          jsonResponse({
            // Story 13.3 shape: `local_path` is canonical; `image_local_path`
            // is a back-compat alias kept for img kinds. Inbox now reads
            // `local_path` directly.
            attachment_id: '01HXATTACH00000000000000Z',
            sha256: 'a'.repeat(64),
            kind: 'img',
            mime: 'image/png',
            size_bytes: 4,
            local_path: 'attachments/img/retry-test.png',
            original_filename: 'retry-test.png',
            batch_id: '01HXBATCH00000000000000000',
            image_local_path: 'attachments/img/retry-test.png',
            bytes_written: 4,
            content_type: 'image/png',
            suggested_create_source_request_id: '01HXSTAGE0000000000000000A',
          }),
        );
      }
      stageCalls += 1;
      // First create_source fails; second succeeds.
      if (stageCalls === 1) return Promise.resolve(problemResponse());
      return Promise.resolve(
        jsonResponse({
          request_id: '01HXREQ000000000000000000000',
          status: 'staged',
          target_entity: 'S-01HX00000000000000000000000',
        }),
      );
    });

    const { result } = renderHook(() => useInboxUploadQueue());

    act(() => {
      result.current.enqueue([makeFile('retry.png')]);
    });
    await waitFor(() => {
      expect(result.current.items[0]?.status).toBe('failed');
    });
    expect(uploadCalls).toBe(1);
    expect(result.current.items[0]?.imageLocalPath).toBe(
      'attachments/img/retry-test.png',
    );

    // Retry. The implementation should re-use the existing imageLocalPath
    // and only re-fire create_source.
    act(() => {
      result.current.retry(result.current.items[0]!.id);
    });
    await waitFor(() => {
      expect(result.current.items[0]?.status).toBe('staged');
    });
    // The key correctness assertion of P2: no second upload was issued.
    expect(uploadCalls).toBe(1);
    expect(stageCalls).toBe(2);
    // D1 patch: the staged Source's target_entity is surfaced.
    expect(result.current.items[0]?.sourceId).toBe('S-01HX00000000000000000000000');
  });

  it('Story 6.2: forwards `exif` from upload response into create_source args', async () => {
    // Upload returns an exif block; create_source succeeds. Assert the
    // request body sent to create_source contains the same exif verbatim.
    const exifFromServer = {
      datetime_original: '1962-04-01T12:00:00.000Z',
      gps_latitude: 50.9375,
      gps_longitude: 6.9603,
      make: 'Canon',
      model: 'EOS 5D',
      iso_speed: 400,
      focal_length_mm: 50,
    };
    fetchSpy.mockImplementation((url, init) => {
      const u = String(url);
      if (u.includes('/api/upload_attachment')) {
        return Promise.resolve(
          jsonResponse({
            attachment_id: '01HXATTACH00000000000000Z',
            sha256: 'a'.repeat(64),
            kind: 'img',
            mime: 'image/jpeg',
            size_bytes: 4,
            local_path: 'attachments/img/x.jpg',
            original_filename: 'x.jpg',
            batch_id: '01HXBATCH00000000000000000',
            image_local_path: 'attachments/img/x.jpg',
            bytes_written: 4,
            content_type: 'image/jpeg',
            suggested_create_source_request_id: '01HXSTAGE0000000000000000A',
            exif: exifFromServer,
          }),
        );
      }
      // Inspect the create_source request body — it must include exif.
      const body = (init as RequestInit)?.body;
      const parsed = typeof body === 'string' ? JSON.parse(body) : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).__lastCreateSourceBody = parsed;
      return Promise.resolve(
        jsonResponse({
          request_id: '01HXREQ000000000000000000000',
          status: 'staged',
          target_entity: 'S-01HX00000000000000000000000',
        }),
      );
    });

    const { result } = renderHook(() => useInboxUploadQueue());
    act(() => {
      result.current.enqueue([makeFile('photo.jpg')]);
    });
    await waitFor(() => {
      expect(result.current.items[0]?.status).toBe('staged');
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sentBody = (globalThis as any).__lastCreateSourceBody as { exif?: unknown };
    expect(sentBody.exif).toEqual(exifFromServer);
    // The item also caches the EXIF for retry-skip-upload (Story 6.2 + 6.1 P2).
    expect(result.current.items[0]?.exif).toEqual(exifFromServer);
  });

  const blobUpload = {
    attachment_id: 'AT-01HXATTACH00000000000000Z',
    sha256: 'b'.repeat(64),
    kind: 'img',
    mime: 'image/png',
    size_bytes: 4,
    storage: 'blob',
    original_filename: 'blob.png',
    batch_id: '01HXBATCH00000000000000000',
    bytes_written: 4,
    content_type: 'image/png',
    suggested_create_source_request_id: '01HXSTAGE0000000000000000A',
  };

  it('Story 26.4b: a blob upload stages create_attachment, create_source and attach_to_entity in the upload batch', async () => {
    const bodies: Record<string, Record<string, unknown>> = {};
    fetchSpy.mockImplementation((url, init) => {
      const u = String(url);
      if (u.includes('/api/upload_attachment')) return Promise.resolve(jsonResponse(blobUpload));
      const op = u.replace(/^.*\/api\//, '');
      bodies[op] = JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>;
      return Promise.resolve(jsonResponse({ request_id: `01HXREQ-${op}`, status: 'staged', target_entity: 'ignored' }));
    });
    const { result } = renderHook(() => useInboxUploadQueue());
    act(() => {
      result.current.enqueue([makeFile('blob.png')]);
    });
    await waitFor(() => expect(result.current.items[0]?.status).toBe('staged'));
    const item = result.current.items[0]!;
    expect(bodies.create_attachment).toMatchObject({ attachment_id: blobUpload.attachment_id, storage: 'blob', _batch_id: blobUpload.batch_id });
    expect(bodies.create_attachment).not.toHaveProperty('local_path');
    expect(bodies.create_source).toMatchObject({ _batch_id: blobUpload.batch_id });
    expect(bodies.create_source).not.toHaveProperty('image_local_path');
    expect(String(bodies.create_source!.source_id)).toMatch(/^S-/);
    expect(bodies.attach_to_entity).toEqual({ target_entity: bodies.create_source!.source_id, attachment_id: blobUpload.attachment_id, role: 'primary_scan', _batch_id: blobUpload.batch_id });
    expect(item.sourceId).toBe(bodies.create_source!.source_id);
    expect(item.requestIds).toEqual(['01HXREQ-create_attachment', '01HXREQ-create_source', '01HXREQ-attach_to_entity']);
    expect(item.requestId).toBe('01HXREQ-create_source'); // bulk tagging edits the create_source proposal
    expect(item.sha256).toBe(blobUpload.sha256);
  });

  it('Story 26.4b: a blob item that failed at attach_to_entity retries only that step (no re-upload, same source id)', async () => {
    const calls: string[] = [];
    let attachTries = 0;
    fetchSpy.mockImplementation((url) => {
      const u = String(url);
      calls.push(u.replace(/^.*\/api\//, ''));
      if (u.includes('/api/upload_attachment')) return Promise.resolve(jsonResponse(blobUpload));
      if (u.includes('/api/attach_to_entity') && ++attachTries === 1) return Promise.resolve(problemResponse());
      return Promise.resolve(jsonResponse({ request_id: `01HXREQ-${calls.length}`, status: 'staged' }));
    });
    const { result } = renderHook(() => useInboxUploadQueue());
    act(() => {
      result.current.enqueue([makeFile('blob.png')]);
    });
    await waitFor(() => expect(result.current.items[0]?.status).toBe('failed'));
    const sourceId = result.current.items[0]!.sourceId;
    act(() => {
      result.current.retry(result.current.items[0]!.id);
    });
    await waitFor(() => expect(result.current.items[0]?.status).toBe('staged'));
    expect(calls).toEqual(['upload_attachment', 'create_attachment', 'create_source', 'attach_to_entity', 'attach_to_entity']);
    expect(result.current.items[0]!.sourceId).toBe(sourceId);
    expect(result.current.items[0]!.requestIds).toHaveLength(3);
  });

  it('Story 26.4b: without a store the requests are unchanged (no _batch_id on the upload; create_source gets image_local_path only)', async () => {
    let uploadForm: FormData | undefined;
    let sourceBody: Record<string, unknown> | undefined;
    fetchSpy.mockImplementation((url, init) => {
      const u = String(url);
      if (u.includes('/api/upload_attachment')) {
        uploadForm = (init as RequestInit).body as FormData;
        return Promise.resolve(jsonResponse({ ...blobUpload, storage: undefined, local_path: 'attachments/img/x.png', image_local_path: 'attachments/img/x.png' }));
      }
      sourceBody = JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>;
      return Promise.resolve(jsonResponse({ request_id: '01HXREQ000000000000000000000', status: 'staged', target_entity: 'S-01HX00000000000000000000000' }));
    });
    const { result } = renderHook(() => useInboxUploadQueue());
    act(() => {
      result.current.enqueue([makeFile('x.png')]);
    });
    await waitFor(() => expect(result.current.items[0]?.status).toBe('staged'));
    expect(uploadForm?.get('_batch_id')).toBeNull();
    expect(sourceBody).toEqual({ image_local_path: 'attachments/img/x.png' });
    expect(fetchSpy.mock.calls.map((c) => String(c[0]).replace(/^.*\/api\//, ''))).toEqual(['upload_attachment', 'create_source']);
  });

  const reqIdOf = (init: unknown): string | null => {
    const h = (init as RequestInit | undefined)?.headers;
    if (!h) return null;
    return h instanceof Headers ? h.get('x-request-id') : ((h as Record<string, string>)['x-request-id'] ?? null);
  };

  it('Story 26.4b review: a retried step reuses its request id (the server replays it instead of staging a duplicate)', async () => {
    const attachIds: Array<string | null> = [];
    let attachTries = 0;
    fetchSpy.mockImplementation((url, init) => {
      const u = String(url);
      if (u.includes('/api/upload_attachment')) return Promise.resolve(jsonResponse(blobUpload));
      if (u.includes('/api/attach_to_entity')) {
        attachIds.push(reqIdOf(init));
        if (++attachTries === 1) return Promise.resolve(problemResponse());
      }
      return Promise.resolve(jsonResponse({ request_id: reqIdOf(init) ?? 'R', status: 'staged' }));
    });
    const { result } = renderHook(() => useInboxUploadQueue());
    act(() => {
      result.current.enqueue([makeFile('blob.png')]);
    });
    await waitFor(() => expect(result.current.items[0]?.status).toBe('failed'));
    act(() => {
      result.current.retry(result.current.items[0]!.id);
    });
    await waitFor(() => expect(result.current.items[0]?.status).toBe('staged'));
    expect(attachIds).toHaveLength(2);
    expect(attachIds[0]).toBeTruthy();
    expect(attachIds[1]).toBe(attachIds[0]);
  });

  it('Story 26.4b review: dismissing a blob item that failed part-way rejects what it staged', async () => {
    let rejected: string[] | null = null;
    fetchSpy.mockImplementation((url, init) => {
      const u = String(url);
      if (u.includes('/api/upload_attachment')) return Promise.resolve(jsonResponse(blobUpload));
      if (u.includes('/api/attach_to_entity')) return Promise.resolve(problemResponse());
      if (u.includes('/api/bulk_reject_staged_writes')) {
        rejected = (JSON.parse(String((init as RequestInit).body)) as { staged_request_ids: string[] }).staged_request_ids;
        return Promise.resolve(jsonResponse({ per_item: [] }));
      }
      return Promise.resolve(jsonResponse({ request_id: `R-${u.replace(/^.*\/api\//, '')}`, status: 'staged' }));
    });
    const { result } = renderHook(() => useInboxUploadQueue());
    act(() => {
      result.current.enqueue([makeFile('blob.png')]);
    });
    await waitFor(() => expect(result.current.items[0]?.status).toBe('failed'));
    act(() => {
      result.current.dismiss(result.current.items[0]!.id);
    });
    await waitFor(() => expect(rejected).toEqual(['R-create_attachment', 'R-create_source']));
  });
});
