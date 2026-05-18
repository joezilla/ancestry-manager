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
});
