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
});
