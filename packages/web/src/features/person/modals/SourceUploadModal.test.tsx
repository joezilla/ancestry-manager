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

function uploadResponse() {
  return new Response(
    JSON.stringify({
      image_local_path: 'attachments/img/01HX2YZ3AB04-scan.jpg',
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

describe('SourceUploadModal (Story 12.7 AC2)', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/upload_attachment')) {
        return Promise.resolve(uploadResponse());
      }
      if (url.includes('/api/create_source') || url.includes('/api/create_evidence')) {
        return Promise.resolve(stagedResponse());
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;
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
