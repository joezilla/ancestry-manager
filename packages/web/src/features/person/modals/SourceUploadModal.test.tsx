import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { SourceUploadModal } from './SourceUploadModal';

function renderWith(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
}

function stagedResponse() {
  return new Response(
    JSON.stringify({ request_id: '01HXSTUB000000000000000000', status: 'staged' }),
    {
      status: 202,
      headers: {
        'content-type': 'application/json',
        'x-request-id': '01HXSTUB000000000000000000',
      },
    },
  );
}

// Story 13.7: upload response now returns the Story 13.3+13.6 shape. The
// helper takes overrides so each test can pick the kind/mime/path it needs.
function uploadResponse(overrides?: {
  kind?: 'img' | 'doc' | 'audio' | 'video' | 'text' | 'gedcom' | 'bin';
  mime?: string;
  local_path?: string;
  size_bytes?: number;
  original_filename?: string;
  batch_id?: string;
  /** Story 26.4b — a blob upload: `storage: 'blob'`, no local_path / image_local_path. */
  blob?: boolean;
}) {
  const kind = overrides?.kind ?? 'img';
  const mime = overrides?.mime ?? 'image/jpeg';
  const local_path = overrides?.local_path ?? `attachments/${kind}/01HXATTACH00000000000000Z-scan.jpg`;
  const size_bytes = overrides?.size_bytes ?? 1024;
  const original_filename = overrides?.original_filename ?? 'scan.jpg';
  const batch_id = overrides?.batch_id ?? '01HXBATCH00000000000000000';
  return new Response(
    JSON.stringify({
      attachment_id: '01HXATTACH00000000000000Z',
      sha256: 'a'.repeat(64),
      kind,
      mime,
      size_bytes,
      ...(overrides?.blob ? { storage: 'blob' } : { local_path }),
      original_filename,
      batch_id,
      ...(kind === 'img' && !overrides?.blob ? { image_local_path: local_path } : {}),
      bytes_written: size_bytes,
      content_type: mime,
      suggested_create_source_request_id: '01HXSTUB000000000000000000',
    }),
    {
      status: 201,
      headers: {
        'content-type': 'application/json',
        'x-request-id': '01HXSTUB000000000000000000',
      },
    },
  );
}

// `usePersonName` (SubjectChip on Step 2) calls `/api/get_entity?id=...`;
// tests that progress past Step 1 with `waitFor` advance the query far
// enough for `query.data` to be populated, and the hook destructures
// `data.frontmatter.display_name`. The mock must return a shape with a
// readable `frontmatter` to avoid a runtime TypeError.
function personEntityResponse(personId: string) {
  return new Response(
    JSON.stringify({
      id: personId,
      type: 'person',
      slug: personId.toLowerCase(),
      frontmatter: { id: personId, display_name: 'Test Person' },
      body: '',
      created: '2026-05-19T00:00:00Z',
      updated: '2026-05-19T00:00:00Z',
    }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-request-id': '01HXSTUB000000000000000000',
      },
    },
  );
}

function setupFetchMock(uploadOverrides?: Parameters<typeof uploadResponse>[0]) {
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (url.includes('/api/upload_attachment')) {
      return Promise.resolve(uploadResponse(uploadOverrides));
    }
    // Story 13.7 chained pipeline endpoints all stage cleanly in the
    // success-path tests below.
    if (
      url.includes('/api/create_source') ||
      url.includes('/api/create_evidence') ||
      url.includes('/api/create_attachment') ||
      url.includes('/api/attach_to_entity')
    ) {
      return Promise.resolve(stagedResponse());
    }
    if (url.includes('/api/get_entity')) {
      // Parse the id out of the query string so the response echoes it.
      const match = url.match(/[?&]id=([^&]+)/);
      const id = match ? decodeURIComponent(match[1]!) : 'P-UNKNOWN';
      return Promise.resolve(personEntityResponse(id));
    }
    return Promise.resolve(new Response('{}', { status: 200 }));
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function fileOfType(name: string, mime: string, size = 1024): File {
  const blob = new Blob([new Uint8Array(size)], { type: mime });
  return new File([blob], name, { type: mime });
}

// Review patch (P14): for tests that only need to exercise the size-check
// path, allocating a 120 MiB Uint8Array per run is wasteful (~125 MB heap).
// Construct a tiny File and override its `size` getter — JSDOM doesn't read
// the bytes for the size check, and the test only asserts on the validation
// error path before any upload happens.
function fileWithSyntheticSize(name: string, mime: string, size: number): File {
  const file = new File([new Uint8Array(0)], name, { type: mime });
  Object.defineProperty(file, 'size', { value: size, configurable: true });
  return file;
}

describe('SourceUploadModal (Story 12.7 AC2)', () => {
  beforeEach(() => {
    setupFetchMock();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders Step 1 by default with stepper + drop zone + kind picker + title field', () => {
    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    expect(screen.getByTestId('source-upload-modal')).toBeInTheDocument();
    expect(screen.getByTestId('source-upload-stepper')).toBeInTheDocument();
    expect(screen.getByTestId('source-upload-dropzone')).toBeInTheDocument();
    expect(screen.getByTestId('source-upload-kinds')).toBeInTheDocument();
    expect(screen.getByLabelText('Title *')).toBeInTheDocument();
    // Step 1 button is "Continue", disabled until title typed.
    const continueBtn = screen.getByTestId('source-upload-continue');
    expect(continueBtn).toBeDisabled();
  });

  it('Continue enables once title is non-empty + advances to Step 2', () => {
    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    fireEvent.change(screen.getByLabelText('Title *'), {
      target: { value: 'Marriage record' },
    });
    const continueBtn = screen.getByTestId('source-upload-continue');
    expect(continueBtn).not.toBeDisabled();
    fireEvent.click(continueBtn);
    // Step 2 visible: save button morphs to "Save source" since statement is empty.
    expect(screen.getByTestId('source-upload-save')).toBeInTheDocument();
    expect(screen.getByText('Save source')).toBeInTheDocument();
    expect(screen.getByTestId('source-upload-back')).toBeInTheDocument();
  });

  it('Save button morphs to "Save source & evidence" when Step 2 has a statement', () => {
    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Title' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.change(screen.getByTestId('source-upload-statement'), {
      target: { value: 'a transcribed line' },
    });
    expect(screen.getByText('Save source & evidence')).toBeInTheDocument();
  });

  it('focal person is pre-seeded in the subject chips', () => {
    const FOCAL = 'P-FOCAL000000000000000000A';
    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId={FOCAL}
      />,
    );
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Title' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    expect(
      screen.getByTestId(`source-upload-subject-${FOCAL.slice(0, 12)}`),
    ).toBeInTheDocument();
  });

  it('Save fires createSource (only) when statement empty', async () => {
    const handleClose = vi.fn();
    renderWith(
      <SourceUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Title' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.click(screen.getByTestId('source-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = fetchMock.mock.calls.map((c) => c[0] as string);
    expect(calls.some((u) => u.includes('/api/create_source'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/create_evidence'))).toBe(false);
  });

  // Review patch (HIGH-P5): verify the chained createEvidence's target_source_id
  // equals the createSource's source_id (no orphan evidence).
  it('AC2: createEvidence target_source_id matches the createSource source_id (no orphan)', async () => {
    const handleClose = vi.fn();
    renderWith(
      <SourceUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Title' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.change(screen.getByTestId('source-upload-statement'), {
      target: { value: 'a statement' },
    });
    fireEvent.click(screen.getByTestId('source-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const sourceCall = fetchMock.mock.calls.find((c) =>
      (c[0] as string).includes('/api/create_source'),
    );
    const evidenceCall = fetchMock.mock.calls.find((c) =>
      (c[0] as string).includes('/api/create_evidence'),
    );
    expect(sourceCall).toBeDefined();
    expect(evidenceCall).toBeDefined();
    const sourceBody = JSON.parse(sourceCall![1]!.body as string);
    const evidenceBody = JSON.parse(evidenceCall![1]!.body as string);
    expect(sourceBody.source_id).toMatch(/^S-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(evidenceBody.target_source_id).toBe(sourceBody.source_id);
  });

  // Review patch (LOW-AC6): stepper click-to-jump back from Step 2.
  it('AC2: stepper Back button returns to Step 1', () => {
    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Title' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    // Now in Step 2.
    expect(screen.getByTestId('source-upload-back')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('source-upload-back'));
    // Back to Step 1.
    expect(screen.getByTestId('source-upload-continue')).toBeInTheDocument();
    expect(screen.queryByTestId('source-upload-back')).toBeNull();
  });

  it('Save fires createSource AND createEvidence when statement non-empty', async () => {
    const handleClose = vi.fn();
    renderWith(
      <SourceUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Title' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.change(screen.getByTestId('source-upload-statement'), {
      target: { value: 'a statement' },
    });
    fireEvent.click(screen.getByTestId('source-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = fetchMock.mock.calls.map((c) => c[0] as string);
    expect(calls.some((u) => u.includes('/api/create_source'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/create_evidence'))).toBe(true);
  });
});

// ──────────────────────────────────────────────────────────────────────
// Story 13.7 — Multi-format upload tests.
//
// Each scenario validates a different facet of the chained upload pipeline:
// the AC #4 four-step staged-write sequence, the role mapping per kind,
// the legacy `image_local_path` dual-write for img only, the non-image
// filename preview, the per-kind size cap, and shared _batch_id chaining.
// ──────────────────────────────────────────────────────────────────────

describe('SourceUploadModal — Story 13.7 multi-format upload', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AC #1: <input accept> is derived from KIND_RULES (covers pdf + audio + video + gedcom)', () => {
    setupFetchMock();
    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    // Spot-check that the accept attribute is no longer the hardcoded
    // 'image/*,application/pdf,.tiff' triple — it now enumerates each
    // KIND_RULES mime explicitly. We don't pin the full string (would couple
    // to KIND_RULES order) but every kind's representative mime must appear.
    expect(input.accept).toContain('application/pdf');
    expect(input.accept).toContain('image/jpeg');
    expect(input.accept).toContain('audio/mpeg');
    expect(input.accept).toContain('video/mp4');
    expect(input.accept).toContain('text/plain');
    // GEDCOM 7 vendor MIME is `text/vnd.familysearch.gedcom`; legacy GEDCOM 5
    // ships as `application/gedcom+zip`. Both must appear.
    expect(input.accept).toContain('text/vnd.familysearch.gedcom');
  });

  it('AC #2: non-image upload renders filename preview with kind label (not a dataUrl <img>)', async () => {
    setupFetchMock({ kind: 'doc', mime: 'application/pdf' });
    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    const pdf = fileOfType('death-cert.pdf', 'application/pdf');
    fireEvent.change(input, { target: { files: [pdf] } });
    // File row appears; the preview block is annotated with the detected kind.
    const preview = await screen.findByTestId('source-upload-file-preview');
    expect(preview).toBeInTheDocument();
    expect(preview).toHaveAttribute('data-kind', 'doc');
    // Caption includes the human kind label.
    expect(preview.textContent).toContain('PDF / document');
    expect(preview.textContent).toContain('death-cert.pdf');
  });

  it('AC #3: image upload sets image_local_path on Source AND chains attach_to_entity (back-compat dual-write)', async () => {
    setupFetchMock({
      kind: 'img',
      mime: 'image/jpeg',
      local_path: 'attachments/img/01HXATTACH00000000000000Z-scan.jpg',
    });
    const handleClose = vi.fn();
    renderWith(
      <SourceUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [fileOfType('scan.jpg', 'image/jpeg')] },
    });
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Scan' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.click(screen.getByTestId('source-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const sourceCall = fetchMock.mock.calls.find((c) =>
      (c[0] as string).includes('/api/create_source'),
    );
    const attachCall = fetchMock.mock.calls.find((c) =>
      (c[0] as string).includes('/api/attach_to_entity'),
    );
    expect(sourceCall).toBeDefined();
    expect(attachCall).toBeDefined();
    const sourceBody = JSON.parse(sourceCall![1]!.body as string);
    expect(sourceBody.image_local_path).toBe('attachments/img/01HXATTACH00000000000000Z-scan.jpg');
    const attachBody = JSON.parse(attachCall![1]!.body as string);
    expect(attachBody.role).toBe('primary_scan');
  });

  async function saveImageUpload(blob: boolean) {
    setupFetchMock({ kind: 'img', mime: 'image/jpeg', blob });
    const handleClose = vi.fn();
    renderWith(<SourceUploadModal open onClose={handleClose} focalPersonId="P-FOCAL000000000000000000A" />);
    fireEvent.change(screen.getByTestId('source-upload-file-input') as HTMLInputElement, { target: { files: [fileOfType('scan.jpg', 'image/jpeg')] } });
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Scan' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.click(screen.getByTestId('source-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const calls = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;
    const body = (path: string) => JSON.parse(calls.find((c) => (c[0] as string).includes(path))![1]!.body as string) as Record<string, unknown>;
    return { createAttachment: body('/api/create_attachment'), createSource: body('/api/create_source'), attach: body('/api/attach_to_entity') };
  }

  it('Story 26.4b: a blob upload sends storage blob (no local_path) and no image_local_path, and still links the scan', async () => {
    const b = await saveImageUpload(true);
    expect(b.createAttachment.storage).toBe('blob');
    expect(b.createAttachment).not.toHaveProperty('local_path');
    expect(b.createSource).not.toHaveProperty('image_local_path');
    expect(b.attach.role).toBe('primary_scan');
  });

  it('Story 26.4b: without a store the create_attachment request is unchanged (same keys, same order, no storage)', async () => {
    const b = await saveImageUpload(false);
    expect(Object.keys(b.createAttachment)).toEqual(['attachment_id', 'kind', 'mime', 'local_path', 'sha256', 'size_bytes', 'original_filename', '_batch_id']);
    expect(b.createSource.image_local_path).toBe('attachments/img/01HXATTACH00000000000000Z-scan.jpg');
  });

  it('AC #3: PDF upload does NOT set image_local_path on Source (no legacy dual-write for non-img)', async () => {
    setupFetchMock({
      kind: 'doc',
      mime: 'application/pdf',
      local_path: 'attachments/doc/01HXATTACH00000000000000Z-doc.pdf',
    });
    const handleClose = vi.fn();
    renderWith(
      <SourceUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [fileOfType('death-cert.pdf', 'application/pdf')] },
    });
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Death cert' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.click(screen.getByTestId('source-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const sourceCall = fetchMock.mock.calls.find((c) =>
      (c[0] as string).includes('/api/create_source'),
    );
    expect(sourceCall).toBeDefined();
    const sourceBody = JSON.parse(sourceCall![1]!.body as string);
    expect(sourceBody.image_local_path).toBeUndefined();
  });

  it('AC #4: chained pipeline fires uploadAttachment + createAttachment + createSource + attachToEntity, all sharing _batch_id', async () => {
    setupFetchMock({
      kind: 'audio',
      mime: 'audio/mpeg',
      local_path: 'attachments/audio/01HXATTACH00000000000000Z-clip.mp3',
    });
    const handleClose = vi.fn();
    renderWith(
      <SourceUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [fileOfType('clip.mp3', 'audio/mpeg')] },
    });
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Oral history clip' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.click(screen.getByTestId('source-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = fetchMock.mock.calls;
    const urls = calls.map((c) => c[0] as string);
    expect(urls.some((u) => u.includes('/api/upload_attachment'))).toBe(true);
    expect(urls.some((u) => u.includes('/api/create_attachment'))).toBe(true);
    expect(urls.some((u) => u.includes('/api/create_source'))).toBe(true);
    expect(urls.some((u) => u.includes('/api/attach_to_entity'))).toBe(true);

    // Story 13.7 AC #4 — chained writes share a single _batch_id.
    const createAttachBody = JSON.parse(
      (calls.find((c) => (c[0] as string).includes('/api/create_attachment'))![1] as RequestInit).body as string,
    );
    const attachToEntityBody = JSON.parse(
      (calls.find((c) => (c[0] as string).includes('/api/attach_to_entity'))![1] as RequestInit).body as string,
    );
    expect(createAttachBody._batch_id).toBe(attachToEntityBody._batch_id);
    expect(typeof createAttachBody._batch_id).toBe('string');
    expect(createAttachBody._batch_id.length).toBeGreaterThan(0);

    // The upload_attachment call also receives the same batch_id (multipart
    // FormData side: the field appears in the body).
    const uploadCall = calls.find((c) => (c[0] as string).includes('/api/upload_attachment'))!;
    const uploadBody = (uploadCall[1] as RequestInit).body;
    expect(uploadBody).toBeInstanceOf(FormData);
    expect((uploadBody as FormData).get('_batch_id')).toBe(createAttachBody._batch_id);
  });

  it('AC #4: role mapping — audio kind → role=audio_clip on attach_to_entity', async () => {
    setupFetchMock({ kind: 'audio', mime: 'audio/mpeg' });
    const handleClose = vi.fn();
    renderWith(
      <SourceUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [fileOfType('clip.mp3', 'audio/mpeg')] },
    });
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Clip' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.click(screen.getByTestId('source-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const attachCall = fetchMock.mock.calls.find((c) =>
      (c[0] as string).includes('/api/attach_to_entity'),
    );
    const attachBody = JSON.parse(attachCall![1]!.body as string);
    expect(attachBody.role).toBe('audio_clip');
  });

  it('AC #10: per-kind size cap — oversize PDF (>100 MB) rejected client-side with kind-specific message', () => {
    setupFetchMock();
    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    // 120 MiB PDF → KIND_RULES.doc.hard_max is 100 MiB, so this is over the
    // cap. Synthetic-size File avoids allocating ~125 MB of real bytes per
    // test run (review patch P14).
    const oversize = fileWithSyntheticSize('big.pdf', 'application/pdf', 120 * 1024 * 1024);
    fireEvent.change(input, { target: { files: [oversize] } });
    const err = screen.getByTestId('source-upload-validation-error');
    expect(err.textContent).toMatch(/100 MB/);
    expect(err.textContent).toMatch(/PDF \/ document/i);
    // No fetch fired — fail-fast happens before the chained pipeline.
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Review patch (P9) — AC #11 missing test #1: image dataUrl preview.
  it('AC #11: image file selection renders dataUrl <img> preview (not the kind icon)', async () => {
    setupFetchMock();
    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [fileOfType('scan.jpg', 'image/jpeg')] },
    });
    // FileReader.readAsDataURL runs async in jsdom; the file-row appears
    // immediately but dataUrl arrives on next tick.
    const row = await screen.findByTestId('source-upload-file-row');
    await waitFor(() => {
      const img = row.querySelector('img');
      expect(img).not.toBeNull();
      expect(img!.getAttribute('src')).toMatch(/^data:/);
    });
    // The preview row's data-kind annotation is 'img' so the non-image
    // filename preview block is NOT rendered (data-testid would still appear
    // for the kind label, but the img element above proves the dataUrl path
    // is active).
    const preview = screen.queryByTestId('source-upload-file-preview');
    expect(preview?.getAttribute('data-kind')).toBe('img');
  });

  // Review patch (P9) — AC #11 missing test #2: close-during-upload aborts.
  it('AC #11 + AC #6: closing the modal during an in-flight upload aborts the fetch', async () => {
    // Custom mock: uploadAttachment never resolves on its own, only when the
    // AbortSignal triggers. The test verifies (a) controller.abort() is
    // called and (b) the modal closes without surfacing an error.
    let abortReceived: AbortSignal | null = null;
    const uploadResolved = vi.fn();
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/api/upload_attachment')) {
        return new Promise((_, reject) => {
          abortReceived = init?.signal ?? null;
          if (abortReceived) {
            abortReceived.addEventListener('abort', () => {
              uploadResolved();
              reject(new DOMException('Aborted', 'AbortError'));
            });
          }
        });
      }
      if (url.includes('/api/get_entity')) {
        const match = url.match(/[?&]id=([^&]+)/);
        const id = match ? decodeURIComponent(match[1]!) : 'P-UNKNOWN';
        return Promise.resolve(personEntityResponse(id));
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const handleClose = vi.fn();
    renderWith(
      <SourceUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [fileOfType('clip.mp3', 'audio/mpeg')] },
    });
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Clip' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.click(screen.getByTestId('source-upload-save'));

    // Wait until the upload fetch is actually in flight (signal attached).
    await waitFor(() => expect(abortReceived).not.toBeNull());
    // Now close while the fetch is still pending.
    fireEvent.click(screen.getByTestId('source-upload-cancel'));
    // controller.abort() should have fired → upload promise rejected via the
    // signal listener.
    await waitFor(() => expect(uploadResolved).toHaveBeenCalled());
    expect(abortReceived!.aborted).toBe(true);
    expect(handleClose).toHaveBeenCalled();
    // No submit-error toast should be rendered after an intentional abort.
    expect(screen.queryByTestId('source-upload-submit-error')).toBeNull();
  });

  // Review patch (P9) — AC #11 missing test #3: 415 ProblemDetailsDisplay.
  it('AC #11 + AC #5: a 415 from upload surfaces via ProblemDetailsDisplay', async () => {
    // Override upload mock to return 415 (Story 13.3 declared/sniffed MIME
    // mismatch). All other endpoints stage cleanly (the chain stops at upload).
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/upload_attachment')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              type: 'https://example.com/probs/unsupported-media-type',
              title: 'Unsupported Media Type',
              status: 415,
              detail: 'Declared MIME image/jpeg does not match sniffed MIME application/pdf.',
              instance: 'request:01HXSTUB000000000000000000',
            }),
            {
              status: 415,
              headers: {
                'content-type': 'application/problem+json',
                'x-request-id': '01HXSTUB000000000000000000',
              },
            },
          ),
        );
      }
      if (url.includes('/api/get_entity')) {
        const match = url.match(/[?&]id=([^&]+)/);
        const id = match ? decodeURIComponent(match[1]!) : 'P-UNKNOWN';
        return Promise.resolve(personEntityResponse(id));
      }
      return Promise.resolve(stagedResponse());
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [fileOfType('confused.jpg', 'image/jpeg')] },
    });
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Mismatch' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    fireEvent.click(screen.getByTestId('source-upload-save'));
    // Error block appears with the problem-details detail text.
    const errBox = await screen.findByTestId('source-upload-submit-error');
    expect(errBox.textContent).toMatch(/Unsupported Media Type/i);
    expect(errBox.textContent).toMatch(/sniffed MIME application\/pdf/);
  });

  // Review patch (P9) — AC #11 missing test #4: submit disabled during chain.
  it('AC #11 + AC #7: Save button stays disabled across the entire chained flow', async () => {
    // Mock: upload + createAttachment + createSource resolve immediately, but
    // attach_to_entity hangs. The Save button must remain disabled through
    // all three preceding stages — it doesn't re-enable mid-chain.
    let releaseAttach!: () => void;
    const attachReached = vi.fn();
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/upload_attachment')) {
        return Promise.resolve(uploadResponse({ kind: 'img', mime: 'image/jpeg' }));
      }
      if (url.includes('/api/attach_to_entity')) {
        attachReached();
        return new Promise<Response>((resolve) => {
          releaseAttach = () => resolve(stagedResponse());
        });
      }
      if (url.includes('/api/get_entity')) {
        const match = url.match(/[?&]id=([^&]+)/);
        const id = match ? decodeURIComponent(match[1]!) : 'P-UNKNOWN';
        return Promise.resolve(personEntityResponse(id));
      }
      return Promise.resolve(stagedResponse());
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWith(
      <SourceUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [fileOfType('scan.jpg', 'image/jpeg')] },
    });
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Scan' } });
    fireEvent.click(screen.getByTestId('source-upload-continue'));
    const saveBtn = screen.getByTestId('source-upload-save');
    fireEvent.click(saveBtn);
    // Wait until the chain has progressed to attach_to_entity (i.e., upload +
    // createAttachment + createSource all resolved).
    await waitFor(() => expect(attachReached).toHaveBeenCalled());
    // Save must STILL be disabled — the chain is suspended at attach.
    expect(saveBtn).toBeDisabled();
    expect(saveBtn.textContent).toMatch(/Saving…/);
    // Let the chain complete so the modal cleans up cleanly.
    releaseAttach();
  });
});
