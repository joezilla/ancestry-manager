import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AudioPlayer } from './AudioPlayer';

const AT_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      'x-request-id': '01HX5K3J9P0E2VKQ8M2NWNZA01',
    },
  });
}

function audioFrontmatter() {
  return {
    id: AT_ID,
    type: 'attachment',
    schema_version: 1,
    visibility: 'private',
    created: '2026-05-22T00:00:00.000Z',
    updated: '2026-05-22T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
    kind: 'audio',
    mime: 'audio/mpeg',
    local_path: 'attachments/audio/interview.mp3',
    sha256: 'a'.repeat(64),
    size_bytes: 4096,
    original_filename: 'oral-history-interview.mp3',
  };
}

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{c}</QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

describe('AudioPlayer (Story 14.2)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('AC #4: renders <audio controls> with serve URL + filename caption when entity resolves', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ frontmatter: audioFrontmatter(), body: '' })),
    );
    const { container } = renderWith(<AudioPlayer attachment_id={AT_ID} />);
    // Wait for the <audio> element, not the wrapper (which renders during
    // loading as a Skeleton container).
    await waitFor(() => expect(container.querySelector('audio')).not.toBeNull());
    const audio = container.querySelector('audio');
    expect(audio!.getAttribute('src')).toBe(`/api/serve_attachment/${encodeURIComponent(AT_ID)}`);
    expect(audio!.hasAttribute('controls')).toBe(true);
    expect(audio!.getAttribute('aria-label')).toBe('oral-history-interview.mp3');
    expect(screen.getByText('oral-history-interview.mp3')).toBeInTheDocument();
  });

  it('AC #4 + Rule 7: surfaces ProblemDetailsDisplay when entity fetch errors', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          {
            type: 'https://example.com/probs/not-found',
            title: 'Not Found',
            status: 404,
            detail: `No entity found for id ${AT_ID}`,
            instance: 'request:01HX',
          },
          404,
        ),
      ),
    );
    renderWith(<AudioPlayer attachment_id={AT_ID} />);
    await waitFor(() => expect(screen.getByText(/Not Found/)).toBeInTheDocument());
    expect(screen.getByText(new RegExp(`No entity found for id ${AT_ID}`))).toBeInTheDocument();
  });
});
