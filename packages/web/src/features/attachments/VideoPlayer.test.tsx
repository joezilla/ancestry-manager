import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { VideoPlayer } from './VideoPlayer';

const AT_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0V';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      'x-request-id': '01HX5K3J9P0E2VKQ8M2NWNZA02',
    },
  });
}

function videoFrontmatter(extra: Partial<Record<string, unknown>> = {}) {
  return {
    id: AT_ID,
    type: 'attachment',
    schema_version: 1,
    visibility: 'private',
    created: '2026-05-22T00:00:00.000Z',
    updated: '2026-05-22T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
    kind: 'video',
    mime: 'video/mp4',
    local_path: 'attachments/video/family.mp4',
    sha256: 'a'.repeat(64),
    size_bytes: 1024 * 1024,
    original_filename: 'family-reunion.mp4',
    ...extra,
  };
}

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{c}</QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

describe('VideoPlayer (Story 14.2)', () => {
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

  it('AC #5: renders <video controls> with serve URL + width/height-driven aspect ratio', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          frontmatter: videoFrontmatter({ width_px: 1920, height_px: 1080 }),
          body: '',
        }),
      ),
    );
    const { container } = renderWith(<VideoPlayer attachment_id={AT_ID} />);
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    const video = container.querySelector('video');
    expect(video!.getAttribute('src')).toBe(`/api/serve_attachment/${encodeURIComponent(AT_ID)}`);
    expect(video!.hasAttribute('controls')).toBe(true);
    // The aspect-ratio wrapper applies CSS aspect-ratio: 1920 / 1080.
    const wrapper = video!.parentElement;
    expect(wrapper).not.toBeNull();
    expect(wrapper!.getAttribute('data-aspect-ratio')).toBe('1920 / 1080');
  });

  it('AC #5: falls back to 16/9 aspect ratio when width_px/height_px missing', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ frontmatter: videoFrontmatter(), body: '' })),
    );
    const { container } = renderWith(<VideoPlayer attachment_id={AT_ID} />);
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    const video = container.querySelector('video');
    const wrapper = video!.parentElement;
    expect(wrapper!.getAttribute('data-aspect-ratio')).toBe('16 / 9');
  });

  it('Rule 7: surfaces ProblemDetailsDisplay on entity-fetch error', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          {
            type: 'https://example.com/probs/internal',
            title: 'Internal Server Error',
            status: 500,
            detail: 'index unavailable',
            instance: 'request:01HX',
          },
          500,
        ),
      ),
    );
    renderWith(<VideoPlayer attachment_id={AT_ID} />);
    await waitFor(() => expect(screen.getByText(/Internal Server Error/)).toBeInTheDocument());
  });
});
