import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import type * as ClientModule from '../../api/client';
import type * as EntitiesModule from '../../api/entities';

vi.mock('../../api/client', async (orig) => ({ ...(await orig<typeof ClientModule>()), apiPost: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })) }));
vi.mock('../../api/entities', async (orig) => ({ ...(await orig<typeof EntitiesModule>()), getAttachmentEntity: vi.fn() }));

import * as client from '../../api/client';
import * as entities from '../../api/entities';
import { MediaViewerDialog } from './MediaViewerDialog';

const fm = (extra: Record<string, unknown> = {}) => ({
  id: 'AT-PDF',
  type: 'attachment',
  kind: 'doc',
  mime: 'application/pdf',
  local_path: 'attachments/doc/testament.pdf',
  original_filename: 'Testament_David_Oker_1723.pdf',
  ...extra,
});

function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MediaViewerDialog ids={['AT-PDF']} current="AT-PDF" onNavigate={() => {}} onClose={() => {}} side={() => <div>side panel</div>} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('document transcription in the viewer', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows an existing transcription beside the document, and edits it', async () => {
    (entities.getAttachmentEntity as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { frontmatter: fm({ transcription_language: 'nl' }), body: '# Testament\n\nIn den name des heeren amen.\n' },
      request_id: 'x',
    });
    open();
    expect(await screen.findByTestId('transcription-text')).toHaveTextContent('In den name des heeren amen.');
    expect(screen.queryByText('side panel')).toBeNull();
    fireEvent.click(screen.getByTestId('transcription-edit'));
    fireEvent.change(screen.getByTestId('transcription-input'), { target: { value: '# Testament\n\nIn den name des Heeren, amen.' } });
    fireEvent.click(screen.getByTestId('transcription-save'));
    await waitFor(() =>
      expect(client.apiPost).toHaveBeenCalledWith(
        '/api/update_attachment_transcription',
        { attachment_id: 'AT-PDF', transcription: '# Testament\n\nIn den name des Heeren, amen.', language: 'nl', direct_execute: true },
        expect.anything(),
      ),
    );
  });

  it('a document without one offers "Add transcription" and keeps the side panel until asked', async () => {
    (entities.getAttachmentEntity as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { frontmatter: fm(), body: '' }, request_id: 'x' });
    open();
    const toggle = await screen.findByTestId('media-viewer-transcription-toggle');
    expect(toggle).toHaveTextContent('Add transcription');
    expect(screen.getByText('side panel')).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(await screen.findByTestId('transcription-input')).toBeInTheDocument();
  });
});
