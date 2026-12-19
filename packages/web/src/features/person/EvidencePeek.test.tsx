import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { MemoryRouter } from 'react-router';
import { EvidencePeek, evidenceHref } from './EvidencePeek';

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/entities')>();
  return { ...actual, getSourceById: vi.fn() };
});

import { getSourceById } from '../../api/entities';

const REF = 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X#EV-01HY5K3J9P0E2VKQ8M2NWNZA0X';

function renderWith(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
  return render(
    <ThemeProvider theme={theme}>
      <QueryClientProvider client={qc}>
        <MemoryRouter>{ui}</MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  (getSourceById as unknown as ReturnType<typeof vi.fn>).mockReset();
});

describe('EvidencePeek', () => {
  it('renders nothing when refId is null', () => {
    const { container } = renderWith(<EvidencePeek refId={null} onDismiss={() => {}} />);
    expect(container.textContent).toBe('');
  });

  it('renders source thumb + statement + composite id when ref resolves', async () => {
    (getSourceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        frontmatter: {
          id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          type: 'source',
          title: 'Parish register, Skibbereen',
          image_local_path: 'attachments/img/foo.jpg',
          evidence: [
            {
              id: 'EV-01HY5K3J9P0E2VKQ8M2NWNZA0X',
              statement: 'Margaret O’Sullivan, born 14 March 1894 in Skibbereen.',
              surety: 'high',
              created: '2026-01-01T00:00:00Z',
              created_by: { kind: 'human' },
            },
          ],
        },
        body: '',
      },
      requestId: 'req-test',
    });

    renderWith(<EvidencePeek refId={REF} onDismiss={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTestId('evidence-peek')).toBeInTheDocument();
    });
    expect(screen.getByText(/Margaret/)).toBeInTheDocument();
    expect(screen.getByRole('img').getAttribute('src')).toContain('attachments%2Fimg%2Ffoo.jpg');
    // Story 12.2 P2 (review): footer now uses truncateRef, not full refId.
    // truncateRef abbreviates each segment to "PREFIX…LAST4" so the rendered
    // text starts with `S-…` and contains `#EV…`.
    expect(screen.getByText(/^S-….*#EV/)).toBeInTheDocument();
  });

  it('fires onDismiss on document-body mousedown (click-outside)', async () => {
    (getSourceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        frontmatter: {
          id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          type: 'source',
          title: 'Source',
          image_local_path: 'foo.jpg',
          evidence: [
            {
              id: 'EV-01HY5K3J9P0E2VKQ8M2NWNZA0X',
              statement: 'stmt',
              surety: 'high',
              created: '2026-01-01T00:00:00Z',
              created_by: { kind: 'human' },
            },
          ],
        },
        body: '',
      },
      requestId: 'req',
    });
    const onDismiss = vi.fn();
    renderWith(<EvidencePeek refId={REF} onDismiss={onDismiss} />);
    await waitFor(() => screen.getByTestId('evidence-peek'));
    // Fire mousedown on the body — outside the panel, outside any pill.
    fireEvent.mouseDown(document.body);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('fires onDismiss on Close button click', async () => {
    (getSourceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        frontmatter: {
          id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          type: 'source',
          title: 'Source',
          image_local_path: 'foo.jpg',
          evidence: [
            {
              id: 'EV-01HY5K3J9P0E2VKQ8M2NWNZA0X',
              statement: 'stmt',
              surety: 'high',
              created: '2026-01-01T00:00:00Z',
              created_by: { kind: 'human' },
            },
          ],
        },
        body: '',
      },
      requestId: 'req',
    });
    const onDismiss = vi.fn();
    renderWith(<EvidencePeek refId={REF} onDismiss={onDismiss} />);
    await waitFor(() => screen.getByTestId('evidence-peek'));
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it('opens beside the hovered pill and links to the evidence', async () => {
    (getSourceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        frontmatter: {
          id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          type: 'source',
          title: 'Parish register, Skibbereen',
          evidence: [
            {
              id: 'EV-01HY5K3J9P0E2VKQ8M2NWNZA0X',
              statement: 'Margaret O’Sullivan, born 14 March 1894 in Skibbereen.',
              surety: 'high',
              created: '2026-01-01T00:00:00Z',
              created_by: { kind: 'human' },
            },
          ],
        },
        body: '',
      },
      requestId: 'req-test',
    });
    const pill = document.createElement('button');
    document.body.appendChild(pill);
    const enter = vi.fn();
    const leave = vi.fn();
    renderWith(<EvidencePeek refId={REF} anchorEl={pill} onDismiss={() => {}} onPointerEnter={enter} onPointerLeave={leave} />);
    const card = await screen.findByTestId('evidence-peek');
    // Anchored: inside a Popper, not fixed to the top-right of the window.
    expect(screen.getByTestId('evidence-peek-popper')).toContainElement(card);
    expect(getComputedStyle(card).position).not.toBe('fixed');
    const open = screen.getByTestId('evidence-peek-open');
    expect(open.getAttribute('href')).toBe(evidenceHref(REF));
    expect(evidenceHref(REF)).toBe(`/sources/${REF.split('#')[0]}#${REF.split('#')[1]}`);
    fireEvent.pointerEnter(card);
    fireEvent.pointerLeave(card);
    expect(enter).toHaveBeenCalled();
    expect(leave).toHaveBeenCalled();
    pill.remove();
  });
});
