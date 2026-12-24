import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { ArtifactUploadModal } from './ArtifactUploadModal';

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

/**
 * Story 14.5 — uploadAttachment response with the canonical Story-13.3
 * shape. Returns a valid AT- id so the chained pipeline (createAttachment
 * + attachToEntity) can proceed.
 */
function uploadAttachmentResponse(kind: string, mime: string, extension: string, blob = false) {
  return new Response(
    JSON.stringify({
      attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA5T',
      sha256: 'a'.repeat(64),
      kind,
      mime,
      ...(blob ? { storage: 'blob' } : { local_path: `attachments/${kind}/AT-01HX5K3J9P0E2VKQ8M2NWNZA5T-file${extension}` }),
      size_bytes: 12345,
      original_filename: `file${extension}`,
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

/**
 * Story 14.5 — route-aware fetch mock. uploadAttachment requests get the
 * upload-shaped response (with AT- id); everything else gets the
 * staging-shaped 202.
 */
function routeAwareFetch(kind = 'img', mime = 'image/jpeg', extension = '.jpg', blob = false) {
  return vi.fn().mockImplementation((url: string) => {
    if (typeof url === 'string' && url.includes('/api/upload_attachment')) {
      return Promise.resolve(uploadAttachmentResponse(kind, mime, extension, blob));
    }
    return Promise.resolve(stagedResponse());
  });
}

describe('ArtifactUploadModal (Story 12.7 AC3 + AC11)', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn().mockImplementation(() => Promise.resolve(stagedResponse())) as unknown as typeof fetch;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders dropzone + identity column + custody chain', () => {
    renderWith(
      <ArtifactUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        focalPersonName="Otto Reppot"
        focalPersonInitials="OR"
      />,
    );
    expect(screen.getByTestId('artifact-upload-modal')).toBeInTheDocument();
    expect(screen.getByTestId('artifact-upload-dropzone')).toBeInTheDocument();
    expect(screen.getByTestId('artifact-upload-kinds')).toBeInTheDocument();
    expect(screen.getByTestId('artifact-upload-custody-chain')).toBeInTheDocument();
    expect(screen.getByTestId('custody-origin')).toBeInTheDocument();
    expect(screen.getByTestId('custody-hold')).toBeInTheDocument();
    expect(screen.getByTestId('custody-destination')).toBeInTheDocument();
    // Save disabled until title set.
    expect(screen.getByTestId('artifact-upload-save')).toBeDisabled();
  });

  it('AC11: dropzone tint changes when kind changes', () => {
    renderWith(
      <ArtifactUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const dropzone = screen.getByTestId('artifact-upload-dropzone');
    expect(dropzone.getAttribute('data-tint')).toBe('primary'); // book default
    // Switch to "Photo / image" (tertiary tint).
    fireEvent.click(screen.getByTestId('artifact-kind-photo'));
    expect(dropzone.getAttribute('data-tint')).toBe('tertiary');
  });

  it('Save fires createArtifact + updateArtifactMetadata', async () => {
    const handleClose = vi.fn();
    renderWith(
      <ArtifactUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    fireEvent.change(screen.getByLabelText('Name the heirloom *'), {
      target: { value: 'Walsh family bible' },
    });
    fireEvent.click(screen.getByTestId('artifact-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = fetchMock.mock.calls.map((c) => c[0] as string);
    expect(calls.some((u) => u.includes('/api/create_artifact'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/update_artifact_metadata'))).toBe(true);
  });

  it('Save is disabled when title is empty', () => {
    renderWith(
      <ArtifactUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const saveBtn = screen.getByTestId('artifact-upload-save');
    expect(saveBtn).toBeDisabled();
  });

  it('"Passed on" toggle reveals destination year + person picker', () => {
    renderWith(
      <ArtifactUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    // Default is "Don't know yet" (currentlyHeld=true) → no destination year input.
    expect(screen.queryByLabelText('In year', { selector: 'input' })).toBeInTheDocument();
    // Switch to "Passed on" — now BOTH origin's "In year" AND destination's "In year" exist.
    fireEvent.click(screen.getByTestId('custody-destination-passed'));
    expect(screen.getAllByLabelText('In year').length).toBe(2);
  });

  // ────────────────────────────────────────────────────────────────────
  // Story 14.5 — drop image-only restriction; chained-pipeline upload
  // ────────────────────────────────────────────────────────────────────

  it('Story 14.5 review patch (P4): dropzone aria-label advertises all supported kinds', () => {
    renderWith(
      <ArtifactUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const dropzone = screen.getByTestId('artifact-upload-dropzone');
    const aria = dropzone.getAttribute('aria-label') ?? '';
    // Beyond just "image" — the broadened scope must be advertised.
    expect(aria.toLowerCase()).toContain('image');
    expect(aria.toLowerCase()).toContain('pdf');
    expect(aria.toLowerCase()).toContain('audio');
    expect(aria.toLowerCase()).toContain('video');
  });

  it('Story 14.5: <input> accept attribute lists every supported MIME (not just image/*)', () => {
    renderWith(
      <ArtifactUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('artifact-upload-file-input') as HTMLInputElement;
    // Spot-check kinds beyond image to confirm we're no longer hardcoded.
    expect(input.accept).toContain('application/pdf');
    expect(input.accept).toContain('audio/mpeg');
    expect(input.accept).toContain('video/mp4');
    expect(input.accept).toContain('text/plain');
    expect(input.accept).toContain('image/jpeg');
    // Bonus — `image/*` glob is the legacy pattern; not what we emit now.
    expect(input.accept).not.toBe('image/*');
  });

  for (const fixture of [
    { label: 'PDF', kind: 'doc', mime: 'application/pdf', ext: '.pdf' },
    { label: 'audio MP3', kind: 'audio', mime: 'audio/mpeg', ext: '.mp3' },
    { label: 'video MP4', kind: 'video', mime: 'video/mp4', ext: '.mp4' },
    { label: 'text transcript', kind: 'text', mime: 'text/plain', ext: '.txt' },
  ] as const) {
    it(`Story 14.5: accepts a ${fixture.label} file without validation error`, () => {
      renderWith(
        <ArtifactUploadModal
          open
          onClose={() => {}}
          focalPersonId="P-FOCAL000000000000000000A"
        />,
      );
      const file = new File(['bytes'], `heirloom${fixture.ext}`, { type: fixture.mime });
      const input = screen.getByTestId('artifact-upload-file-input') as HTMLInputElement;
      fireEvent.change(input, { target: { files: [file] } });
      expect(screen.queryByTestId('artifact-upload-validation-error')).not.toBeInTheDocument();
      // Non-image kinds render the icon-row preview, not the image preview.
      const preview = screen.getByTestId('artifact-upload-nonimage-preview');
      expect(preview.getAttribute('data-detected-kind')).toBe(fixture.kind);
      expect(preview.textContent).toContain(`heirloom${fixture.ext}`);
    });
  }

  it('Story 14.5: rejects a file over the per-kind hard_max with the kind-specific cap message', () => {
    renderWith(
      <ArtifactUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    // Build an "audio" File that's 250 MB — audio kind cap is 200 MB.
    const bigBytes = new Uint8Array(0); // empty data; we set .size via property
    const file = new File([bigBytes], 'big.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(file, 'size', { value: 250 * 1024 * 1024 });
    const input = screen.getByTestId('artifact-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    const err = screen.getByTestId('artifact-upload-validation-error');
    expect(err.textContent).toContain('200 MB');
    expect(err.textContent?.toLowerCase()).toContain('audio');
  });

  it('Story 14.5 review patch (CRITICAL #2): every ROLE_FOR_ARTIFACT value is in the server-allowed artifact role set', async () => {
    // Save flow with audio kind asserts the role is `other` (audio_clip
    // would 400-reject at attach_to_entity per Artifact's
    // ROLES_BY_TARGET_TYPE allowlist).
    globalThis.fetch = routeAwareFetch(
      'audio',
      'audio/mpeg',
      '.mp3',
    ) as unknown as typeof fetch;
    const handleClose = vi.fn();
    renderWith(
      <ArtifactUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const mp3 = new File(['fake-mp3'], 'oral-history.mp3', { type: 'audio/mpeg' });
    const input = screen.getByTestId('artifact-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [mp3] } });
    fireEvent.change(screen.getByLabelText('Name the heirloom *'), {
      target: { value: 'Grandfather recording' },
    });
    fireEvent.click(screen.getByTestId('artifact-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());

    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = fetchMock.mock.calls.map((c) => c[0] as string);
    const attachCallIdx = calls.findIndex((u) => u.includes('/api/attach_to_entity'));
    const attachBody = JSON.parse(
      fetchMock.mock.calls[attachCallIdx][1].body as string,
    ) as { role: string; target_entity: string };
    // Artifact target only permits {primary_scan, supporting_scan, other}.
    // Audio kind → 'other' (NOT 'audio_clip', which would fail at staging).
    expect(['primary_scan', 'supporting_scan', 'other']).toContain(attachBody.role);
    expect(attachBody.role).toBe('other');
    // Story 14.5 review patch (CRITICAL #1) — AR- prefix, not legacy A-.
    expect(attachBody.target_entity).toMatch(/^AR-/);
  });

  it('Story 14.5 review patch (CRITICAL #1): artifact_id minted with AR- prefix (not legacy A-)', async () => {
    globalThis.fetch = routeAwareFetch('doc', 'application/pdf', '.pdf') as unknown as typeof fetch;
    const handleClose = vi.fn();
    renderWith(
      <ArtifactUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const pdf = new File(['%PDF'], 'deed.pdf', { type: 'application/pdf' });
    const input = screen.getByTestId('artifact-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [pdf] } });
    fireEvent.change(screen.getByLabelText('Name the heirloom *'), {
      target: { value: 'Deed' },
    });
    fireEvent.click(screen.getByTestId('artifact-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());

    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = fetchMock.mock.calls.map((c) => c[0] as string);
    const createIdx = calls.findIndex((u) => u.includes('/api/create_artifact'));
    const createBody = JSON.parse(
      fetchMock.mock.calls[createIdx][1].body as string,
    ) as { artifact_id: string };
    // Post-Story-13.2 canonical prefix is `AR-` (single-char `A-` is the
    // pre-migration legacy; attach_to_entity rejects it).
    expect(createBody.artifact_id).toMatch(/^AR-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('Story 26.4b: a blob upload sends storage blob to create_attachment (no local_path); a git upload sends local_path as before', async () => {
    for (const blob of [true, false]) {
      globalThis.fetch = routeAwareFetch('doc', 'application/pdf', '.pdf', blob) as unknown as typeof fetch;
      const handleClose = vi.fn();
      const { unmount } = renderWith(<ArtifactUploadModal open onClose={handleClose} focalPersonId="P-FOCAL000000000000000000A" />);
      fireEvent.change(screen.getByTestId('artifact-upload-file-input') as HTMLInputElement, {
        target: { files: [new File(['%PDF-1.4 fake'], 'deed.pdf', { type: 'application/pdf' })] },
      });
      fireEvent.change(screen.getByLabelText('Name the heirloom *'), { target: { value: 'Deed' } });
      fireEvent.click(screen.getByTestId('artifact-upload-save'));
      await waitFor(() => expect(handleClose).toHaveBeenCalled());
      const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
      const call = fetchMock.mock.calls.find((c) => (c[0] as string).includes('/api/create_attachment'))!;
      const body = JSON.parse(call[1].body as string) as Record<string, unknown>;
      if (blob) {
        expect(body.storage).toBe('blob');
        expect(body).not.toHaveProperty('local_path');
      } else {
        expect(body).not.toHaveProperty('storage');
        expect(body.local_path).toBe('attachments/doc/AT-01HX5K3J9P0E2VKQ8M2NWNZA5T-file.pdf');
      }
      unmount();
    }
  });

  it('Story 14.5: save flow chains upload → createAttachment → createArtifact → updateArtifactMetadata → attachToEntity with shared _batch_id', async () => {
    globalThis.fetch = routeAwareFetch('doc', 'application/pdf', '.pdf') as unknown as typeof fetch;
    const handleClose = vi.fn();
    renderWith(
      <ArtifactUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const pdf = new File(['%PDF-1.4 fake'], 'family-deed.pdf', { type: 'application/pdf' });
    const input = screen.getByTestId('artifact-upload-file-input') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [pdf] } });
    fireEvent.change(screen.getByLabelText('Name the heirloom *'), {
      target: { value: 'Family deed (1857)' },
    });
    fireEvent.click(screen.getByTestId('artifact-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());

    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = fetchMock.mock.calls.map((c) => c[0] as string);
    // All five expected endpoints hit.
    expect(calls.some((u) => u.includes('/api/upload_attachment'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/create_attachment'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/create_artifact'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/update_artifact_metadata'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/attach_to_entity'))).toBe(true);

    // attach_to_entity body carries the role and the AT- id.
    const attachCallIdx = calls.findIndex((u) => u.includes('/api/attach_to_entity'));
    const attachBody = JSON.parse(
      fetchMock.mock.calls[attachCallIdx][1].body as string,
    ) as { attachment_id: string; role: string; target_entity: string; _batch_id: string };
    expect(attachBody.attachment_id).toBe('AT-01HX5K3J9P0E2VKQ8M2NWNZA5T');
    // PDF kind for an Artifact target maps to `supporting_scan` per ROLE_FOR_ARTIFACT.
    expect(attachBody.role).toBe('supporting_scan');
    // Story 14.5 review patch (CRITICAL #1) — AR- prefix, not legacy A-.
    expect(attachBody.target_entity).toMatch(/^AR-/);
    expect(typeof attachBody._batch_id).toBe('string');
    expect(attachBody._batch_id.length).toBeGreaterThan(0);

    // Review patch (Blind H finding) — assert the SAME batch_id flows
    // through uploadAttachment + createAttachment + attachToEntity.
    // A bug that minted a fresh ULID per call would slip past the prior
    // "is a string" check.
    const createAttIdx = calls.findIndex((u) => u.includes('/api/create_attachment'));
    const createAttBody = JSON.parse(
      fetchMock.mock.calls[createAttIdx][1].body as string,
    ) as { _batch_id: string };
    expect(createAttBody._batch_id).toBe(attachBody._batch_id);
    // uploadAttachment posts FormData; extract the `_batch_id` field
    // directly via FormData.get() (String(FormData) yields
    // "[object FormData]" so we can't substring-match).
    const uploadIdx = calls.findIndex((u) => u.includes('/api/upload_attachment'));
    const uploadBody = fetchMock.mock.calls[uploadIdx][1].body as FormData;
    expect(uploadBody.get('_batch_id')).toBe(attachBody._batch_id);

    // update_artifact_metadata MUST NOT carry the legacy `attachment_id` field
    // (Story 14.5 AC #5: new writes go through attachments[] only).
    const metaCallIdx = calls.findIndex((u) => u.includes('/api/update_artifact_metadata'));
    const metaBody = JSON.parse(
      fetchMock.mock.calls[metaCallIdx][1].body as string,
    ) as { artifact_id: string; frontmatter: Record<string, unknown> };
    expect('attachment_id' in metaBody.frontmatter).toBe(false);
  });
});
