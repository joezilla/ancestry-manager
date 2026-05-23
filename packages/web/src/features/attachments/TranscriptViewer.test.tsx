import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TranscriptViewer } from './TranscriptViewer';

const AT_ID = 'AT-01HXTEXT0000000000000000AB';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      'x-request-id': '01HX5K3J9P0E2VKQ8M2NWNZA03',
    },
  });
}

function textResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

function transcriptFrontmatter() {
  return {
    id: AT_ID,
    type: 'attachment',
    schema_version: 1,
    visibility: 'private',
    created: '2026-05-22T00:00:00.000Z',
    updated: '2026-05-22T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
    kind: 'text',
    mime: 'text/plain; charset=utf-8',
    local_path: 'attachments/text/transcript.txt',
    sha256: 'a'.repeat(64),
    size_bytes: 8192,
    original_filename: 'oral-history.txt',
  };
}

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{c}</QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

/** Mock fetch routing: /api/get_entity → entity JSON; /api/serve_attachment → text. */
function setupFetchMock(textBody: string, opts?: { entityStatus?: number; textStatus?: number }) {
  const fetchSpy = vi.fn();
  fetchSpy.mockImplementation((url: string) => {
    if (url.startsWith('/api/get_entity')) {
      if (opts?.entityStatus && opts.entityStatus >= 400) {
        return Promise.resolve(
          jsonResponse(
            {
              type: 'https://example.com/probs/not-found',
              title: 'Not Found',
              status: opts.entityStatus,
              detail: `No entity ${AT_ID}`,
              instance: 'request:01HX',
            },
            opts.entityStatus,
          ),
        );
      }
      return Promise.resolve(
        jsonResponse({ frontmatter: transcriptFrontmatter(), body: '' }),
      );
    }
    if (url.startsWith('/api/serve_attachment')) {
      if (opts?.textStatus && opts.textStatus >= 400) {
        return Promise.resolve(new Response('text fetch error', { status: opts.textStatus }));
      }
      return Promise.resolve(textResponse(textBody));
    }
    return Promise.resolve(new Response('{}', { status: 200 }));
  });
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
  return fetchSpy;
}

describe('TranscriptViewer (Story 14.2)', () => {
  let originalFetch: typeof globalThis.fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('AC #6: renders the transcript content inside a <pre> block when single-page', async () => {
    setupFetchMock('hello transcript\nline 2\nline 3');
    renderWith(<TranscriptViewer attachment_id={AT_ID} />);

    await waitFor(() => expect(screen.getByTestId('transcript-viewer')).toBeInTheDocument());
    const content = await screen.findByTestId('transcript-viewer-content');
    expect(content.tagName).toBe('PRE');
    expect(content.textContent).toBe('hello transcript\nline 2\nline 3');
    // Toolbar hidden when total pages ≤ 1.
    expect(screen.queryByTestId('transcript-viewer-prev')).toBeNull();
  });

  it('AC #6: paginates a 1200-line transcript into 3 pages of 500/500/200', async () => {
    // Build a 1200-line transcript.
    const lines = Array.from({ length: 1200 }, (_, i) => `line ${i + 1}`);
    const fullBody = lines.join('\n');
    setupFetchMock(fullBody);
    renderWith(<TranscriptViewer attachment_id={AT_ID} />);

    await waitFor(() => expect(screen.getByTestId('transcript-viewer')).toBeInTheDocument());
    // Toolbar visible because numPages > 1.
    await waitFor(() => expect(screen.getByText(/of 3/)).toBeInTheDocument());

    const content = screen.getByTestId('transcript-viewer-content');
    // Page 1: 500 lines (1..500). First and last lines of page 1:
    expect(content.textContent).toContain('line 1');
    expect(content.textContent).toContain('line 500');
    expect(content.textContent).not.toContain('line 501');

    // Jump to page 2 via Enter.
    const jump = screen.getByTestId('transcript-viewer-jump');
    fireEvent.change(jump, { target: { value: '2' } });
    fireEvent.keyDown(jump, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('transcript-viewer-content').textContent).toContain('line 501');
    });
    expect(screen.getByTestId('transcript-viewer-content').textContent).toContain('line 1000');
    expect(screen.getByTestId('transcript-viewer-content').textContent).not.toContain('line 1001');

    // Jump to page 3 — last 200 lines.
    fireEvent.change(jump, { target: { value: '3' } });
    fireEvent.keyDown(jump, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('transcript-viewer-content').textContent).toContain('line 1001');
    });
    expect(screen.getByTestId('transcript-viewer-content').textContent).toContain('line 1200');
    // Next button disabled on last page.
    expect(screen.getByTestId('transcript-viewer-next')).toBeDisabled();
  });

  it('AC #6 + Rule 7: out-of-range jump surfaces a visible clamp message', async () => {
    const lines = Array.from({ length: 1200 }, (_, i) => `line ${i + 1}`);
    setupFetchMock(lines.join('\n'));
    renderWith(<TranscriptViewer attachment_id={AT_ID} />);

    await waitFor(() => expect(screen.getByText(/of 3/)).toBeInTheDocument());
    const jump = screen.getByTestId('transcript-viewer-jump');
    fireEvent.change(jump, { target: { value: '999' } });
    fireEvent.keyDown(jump, { key: 'Enter' });

    const err = await screen.findByTestId('transcript-viewer-jump-error');
    expect(err.textContent).toMatch(/out of range/);
    expect(err.textContent).toMatch(/maximum is 3/);
    // Still on page 1.
    expect(screen.getByTestId('transcript-viewer-content').textContent).toContain('line 1');
  });

  it('Rule 7: surfaces ProblemDetailsDisplay when entity fetch errors', async () => {
    setupFetchMock('', { entityStatus: 404 });
    renderWith(<TranscriptViewer attachment_id={AT_ID} />);
    await waitFor(() => expect(screen.getByText(/Not Found/)).toBeInTheDocument());
  });
});
