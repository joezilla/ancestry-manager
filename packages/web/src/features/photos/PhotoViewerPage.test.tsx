import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';

/** Rootline 2.0, Story 32.3 — stepping through photos replaces, so Back leaves the viewer (docs/ui/ui-rules.md §2.4). */
vi.mock('../../api/photos', async (orig) => ({
  ...(await orig<object>()),
  getAlbum: vi.fn(() =>
    Promise.resolve({
      data: {
        album: { id: 'AL-1', title: 'Wedding' },
        photos: [{ id: 'PH-1' }, { id: 'PH-2' }, { id: 'PH-3' }],
      },
      request_id: 'x',
    }),
  ),
  getPhoto: vi.fn((id: string) => Promise.resolve({ data: { photo: { id } }, request_id: 'x' })),
}));
vi.mock('./PhotoStage', () => ({ PhotoStage: () => <div data-testid="stage" /> }));
vi.mock('./PhotoDetailsPanel', () => ({ PhotoDetailsPanel: () => <div data-testid="details" /> }));
vi.mock('../../auth/use-can', () => ({ useCan: () => true }));

import { PhotoViewerPage } from './PhotoViewerPage';

describe('PhotoViewerPage history', () => {
  it('→ steps to the next photo without adding history; Back returns to the album', async () => {
    const router = createMemoryRouter(
      [
        { path: '/albums/:albumId/photos/:photoId', element: <PhotoViewerPage /> },
        { path: '/albums/:albumId', element: <div>album page</div> },
      ],
      { initialEntries: ['/albums/AL-1', '/albums/AL-1/photos/PH-1'] },
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await screen.findByTestId('stage');
    await waitFor(() => {
      fireEvent.keyDown(window, { key: 'ArrowRight' });
      expect(router.state.location.pathname).toBe('/albums/AL-1/photos/PH-2');
    });
    expect(router.state.historyAction).toBe('REPLACE');
    act(() => void router.navigate(-1));
    expect(router.state.location.pathname).toBe('/albums/AL-1');
  });
});
