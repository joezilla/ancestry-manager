import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

/**
 * Story 35.14 review — the PDF viewer's code failing to load breaks only the
 * viewer slot, never the screen around it, and Try again loads it afresh.
 */
const state = vi.hoisted(() => ({ fail: true }));
vi.mock('./PDFViewer', () => {
  if (state.fail) throw new TypeError('Failed to fetch dynamically imported module');
  return { PDFViewer: () => <div data-testid="pdf-viewer" /> };
});

import { LazyPDFViewer } from './LazyPDFViewer';

describe('LazyPDFViewer when its code fails to load (Story 35.14 review)', () => {
  it('shows an error in the slot only, with Try again and a link to the file', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <form aria-label="Invented upload form">
        <input aria-label="Title" defaultValue="Invented register" />
        <LazyPDFViewer file="http://test/doc.pdf" data-attachment-id="AT-01HXINVENTED0000000000000" />
      </form>,
    );
    const error = await screen.findByTestId('pdf-viewer-error', undefined, { timeout: 10_000 });
    expect(error).toHaveTextContent('The PDF viewer couldn’t load.');
    expect(error.getAttribute('data-attachment-id')).toBe('AT-01HXINVENTED0000000000000');
    expect(screen.getByRole('link', { name: 'Open the file' })).toHaveAttribute('href', 'http://test/doc.pdf');
    // The form around it is still there, with what was typed.
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Invented register');

    state.fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('pdf-viewer', undefined, { timeout: 10_000 })).toBeDefined();
    expect(screen.queryByTestId('pdf-viewer-error')).toBeNull();
  });
});
