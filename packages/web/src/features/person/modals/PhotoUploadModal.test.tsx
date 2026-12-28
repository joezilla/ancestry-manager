import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { PhotoUploadModal } from './PhotoUploadModal';

function renderWith(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
}

function uploadResponse(imagePath: string) {
  return new Response(
    JSON.stringify({
      // Story 13.3 response shape: canonical `local_path` + legacy
      // `image_local_path` alias (the latter set only for `kind === 'img'`).
      // The modal now reads `local_path`.
      attachment_id: '01HXATTACH00000000000000Z',
      sha256: 'a'.repeat(64),
      kind: 'img',
      mime: 'image/jpeg',
      size_bytes: 1024,
      local_path: imagePath,
      original_filename: 'photo.jpg',
      batch_id: '01HXBATCH00000000000000000',
      image_local_path: imagePath,
      bytes_written: 1024,
      content_type: 'image/jpeg',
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

function _stagedResponse() {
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

// Story 12.7 portrait-fix — direct-execute response.
function attachedResponse() {
  return new Response(
    JSON.stringify({ status: 'attached' }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-request-id': '01HXSTUB000000000000000000',
      },
    },
  );
}

describe('PhotoUploadModal (Story 12.7 AC1)', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/upload_attachment')) {
        return Promise.resolve(uploadResponse('attachments/img/01HX2YZ3AB04-otto.jpg'));
      }
      if (url.includes('/api/attach_portrait_to_person')) {
        // Story 12.7 portrait-fix — direct_execute path returns
        // `{status: 'attached'}` instead of staged.
        return Promise.resolve(attachedResponse());
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders drop-zone when no file selected', () => {
    renderWith(
      <PhotoUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        focalPersonName="Otto Reppot"
      />,
    );
    expect(screen.getByTestId('photo-upload-modal')).toBeInTheDocument();
    expect(screen.getByTestId('photo-upload-dropzone')).toBeInTheDocument();
    expect(screen.getByText(/A photo of Otto Reppot/)).toBeInTheDocument();
  });

  it('rejects non-image MIME with the expected error message', () => {
    renderWith(
      <PhotoUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('photo-upload-file-input') as HTMLInputElement;
    const pdfFile = new File(['fake'], 'doc.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { value: [pdfFile] });
    fireEvent.change(input);
    expect(
      screen.getByTestId('photo-upload-validation-error').textContent,
    ).toMatch(/doesn't look like an image/);
  });

  it('rejects files larger than 25 MB', () => {
    renderWith(
      <PhotoUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('photo-upload-file-input') as HTMLInputElement;
    // Construct a fake File with size > 25 MB without actually allocating bytes.
    const bigFile = new File(['x'], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(bigFile, 'size', { value: 26 * 1024 * 1024 });
    Object.defineProperty(input, 'files', { value: [bigFile] });
    fireEvent.change(input);
    expect(
      screen.getByTestId('photo-upload-validation-error').textContent,
    ).toMatch(/over 25 MB/);
  });

  it('Save fires uploadAttachment + attachPortraitToPerson when primary checked', async () => {
    const handleClose = vi.fn();
    renderWith(
      <PhotoUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('photo-upload-file-input') as HTMLInputElement;
    const img = new File(['fake'], 'otto.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [img] });
    fireEvent.change(input);
    // Wait for the preview to render (FileReader is async).
    await waitFor(() => expect(screen.getByTestId('photo-upload-save')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('photo-upload-save'));
    await waitFor(() => {
      expect(handleClose).toHaveBeenCalled();
    });
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = fetchMock.mock.calls.map((c) => c[0] as string);
    expect(calls.some((u) => u.includes('/api/upload_attachment'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/attach_portrait_to_person'))).toBe(true);
  });

  // Story 12.7 portrait-fix — verify direct_execute: true is sent so the
  // portrait write bypasses the review queue.
  it('portrait-fix: Save sends direct_execute=true on attach_portrait_to_person', async () => {
    const handleClose = vi.fn();
    renderWith(
      <PhotoUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('photo-upload-file-input') as HTMLInputElement;
    const img = new File(['fake'], 'otto.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [img] });
    fireEvent.change(input);
    await waitFor(() => expect(screen.getByTestId('photo-upload-save')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('photo-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const attachCall = fetchMock.mock.calls.find((c) =>
      (c[0] as string).includes('/api/attach_portrait_to_person'),
    );
    expect(attachCall).toBeDefined();
    const body = JSON.parse(attachCall![1]!.body as string);
    expect(body.direct_execute).toBe(true);
  });

  // Review patch (LOW-P27): explicitly verify basename extraction —
  // attach_portrait_to_person rejects full paths.
  it('AC1: Save extracts basename from image_local_path before calling attachPortraitToPerson', async () => {
    const handleClose = vi.fn();
    renderWith(
      <PhotoUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('photo-upload-file-input') as HTMLInputElement;
    const img = new File(['fake'], 'otto.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [img] });
    fireEvent.change(input);
    await waitFor(() => expect(screen.getByTestId('photo-upload-save')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('photo-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const attachCall = fetchMock.mock.calls.find((c) =>
      (c[0] as string).includes('/api/attach_portrait_to_person'),
    );
    expect(attachCall).toBeDefined();
    const body = JSON.parse(attachCall![1]!.body as string);
    // imagePath returned from mock is `attachments/img/01HX2YZ3AB04-otto.jpg`;
    // attachment_id must be the basename only (no slashes).
    expect(body.attachment_id).toBe('01HX2YZ3AB04-otto.jpg');
    expect(body.attachment_id).not.toContain('/');
  });

  // Review patch (LOW-P22): close+state-reset coverage.
  it('AC6: closing the modal resets internal state', async () => {
    const { rerender } = renderWith(
      <PhotoUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('photo-upload-file-input') as HTMLInputElement;
    const img = new File(['fake'], 'otto.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [img] });
    fireEvent.change(input);
    await waitFor(() => expect(screen.getByTestId('photo-upload-save')).toBeInTheDocument());
    // Close + reopen.
    fireEvent.click(screen.getByTestId('photo-upload-cancel'));
    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ThemeProvider theme={rootlineTheme}>
          <PhotoUploadModal
            open
            onClose={() => {}}
            focalPersonId="P-FOCAL000000000000000000A"
          />
        </ThemeProvider>
      </QueryClientProvider>,
    );
    // After close+reopen the dropzone should be visible again (no file
    // loaded). If state had leaked, the preview/Save button would still show.
    expect(screen.getByTestId('photo-upload-dropzone')).toBeInTheDocument();
  });

  // Review patch (MED-P13): WebP rejected client-side per allowlist.
  it('AC1: rejects image/webp at the client allowlist (server rejects on apply anyway)', () => {
    renderWith(
      <PhotoUploadModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('photo-upload-file-input') as HTMLInputElement;
    const webp = new File(['fake'], 'webp.webp', { type: 'image/webp' });
    Object.defineProperty(input, 'files', { value: [webp] });
    fireEvent.change(input);
    expect(
      screen.getByTestId('photo-upload-validation-error').textContent,
    ).toMatch(/doesn't look like an image/);
  });

  it('Save fires only uploadAttachment when primary UNchecked', async () => {
    const handleClose = vi.fn();
    renderWith(
      <PhotoUploadModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
      />,
    );
    const input = screen.getByTestId('photo-upload-file-input') as HTMLInputElement;
    const img = new File(['fake'], 'otto.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [img] });
    fireEvent.change(input);
    await waitFor(() => expect(screen.getByTestId('photo-upload-primary')).toBeInTheDocument());
    // Uncheck primary.
    const primaryCheckbox = screen
      .getByTestId('photo-upload-primary')
      .querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(primaryCheckbox);
    fireEvent.click(screen.getByTestId('photo-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = fetchMock.mock.calls.map((c) => c[0] as string);
    expect(calls.some((u) => u.includes('/api/upload_attachment'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/attach_portrait_to_person'))).toBe(false);
  });

  const blobServer = (opts: { createFailsButExists?: boolean } = {}) => {
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json', 'x-request-id': '01HXSTUB000000000000000000' } });
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/upload_attachment')) {
        return Promise.resolve(
          json({ attachment_id: 'AT-01HXATTACH00000000000000Z', sha256: 'a'.repeat(64), kind: 'img', mime: 'image/jpeg', size_bytes: 1024, storage: 'blob', original_filename: 'photo.jpg', batch_id: 'B', bytes_written: 1024, content_type: 'image/jpeg', suggested_create_source_request_id: 'R' }),
        );
      }
      if (url.includes('/api/create_attachment') && opts.createFailsButExists) {
        return Promise.resolve(json({ type: 'https://ancestry-manager.dev/errors/conflict', title: 'Conflict', status: 409, detail: 'exists', instance: 'request:x' }, 409));
      }
      if (url.includes('/api/get_entity')) return Promise.resolve(json({ frontmatter: { id: 'AT-01HXATTACH00000000000000Z' }, body: '' }));
      return Promise.resolve(json({ status: 'applied' }));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const body = (path: string) => {
      const call = fetchMock.mock.calls.find((c) => (c[0] as string).includes(path));
      return call ? (JSON.parse(call[1]!.body as string) as Record<string, unknown>) : undefined;
    };
    return { fetchMock, body };
  };

  async function save(primaryChecked: boolean) {
    const handleClose = vi.fn();
    renderWith(<PhotoUploadModal open onClose={handleClose} focalPersonId="P-FOCAL000000000000000000A" />);
    const input = screen.getByTestId('photo-upload-file-input') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['fake'], 'otto.jpg', { type: 'image/jpeg' })] });
    fireEvent.change(input);
    await waitFor(() => expect(screen.getByTestId('photo-upload-save')).toBeInTheDocument());
    const primary = screen.queryByRole('checkbox');
    if (primary && (primary as HTMLInputElement).checked !== primaryChecked) fireEvent.click(primary);
    fireEvent.click(screen.getByTestId('photo-upload-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
  }

  it('Story 26.4b: a blob upload marked primary creates the record and attaches it as the portrait, all direct; no filename portrait (the server demotes the old one)', async () => {
    const { body } = blobServer();
    await save(true);
    expect(body('/api/attach_portrait_to_person')).toBeUndefined();
    expect(body('/api/create_attachment')).toMatchObject({ attachment_id: 'AT-01HXATTACH00000000000000Z', storage: 'blob', direct_execute: true });
    expect(body('/api/create_attachment')).not.toHaveProperty('local_path');
    expect(body('/api/attach_to_entity')).toMatchObject({ target_entity: 'P-FOCAL000000000000000000A', role: 'portrait', direct_execute: true });
    expect(body('/api/update_person_attachments')).toBeUndefined();
  });

  it('Story 26.4b review: a blob upload saved to the gallery (not primary) gets a record and joins the gallery, so it is not cleaned up as unused', async () => {
    const { body } = blobServer();
    await save(false);
    expect(body('/api/create_attachment')).toMatchObject({ storage: 'blob', direct_execute: true });
    expect(body('/api/attach_to_entity')).toMatchObject({ role: 'other', direct_execute: true });
  });

  it('Story 26.4b review: a create whose response was lost (record exists) is not fatal on save', async () => {
    const { body } = blobServer({ createFailsButExists: true });
    await save(true);
    expect(body('/api/attach_to_entity')).toMatchObject({ role: 'portrait' });
  });
});
