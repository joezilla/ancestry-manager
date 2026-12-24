import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { SourceView } from './SourceView';
import { newRequestId } from '../../api/types';
import type { SourceFrontmatter } from '../person/types';

const SOURCE_ID = 'S-01HXSOURCE00000000000000AB';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function problemResponse(status: number, type: string, title: string): Response {
  return new Response(
    JSON.stringify({
      type,
      title,
      status,
      detail: title.toLowerCase(),
      instance: `request:${newRequestId()}`,
    }),
    {
      status,
      headers: {
        'content-type': 'application/problem+json',
        'x-request-id': newRequestId(),
      },
    },
  );
}

function makeFrontmatter(overrides: Partial<SourceFrontmatter> = {}): SourceFrontmatter {
  return {
    id: SOURCE_ID,
    type: 'source',
    schema_version: 1,
    visibility: 'private',
    created: '2026-05-01T00:00:00.000Z',
    updated: '2026-05-01T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
    ...overrides,
  };
}

function renderWith(_frontmatter: SourceFrontmatter | null, _options: { backlinksError?: boolean } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const router = createMemoryRouter(
    [{ path: '/sources/:id', element: <SourceView /> }],
    { initialEntries: [`/sources/${SOURCE_ID}`] },
  );
  const result = render(<RouterProvider router={router} />, { wrapper: Wrapper });
  return { router, container: result.container };
}

describe('SourceView', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders title + stable id + image from image_local_path', async () => {
    const fm = makeFrontmatter({
      title: 'Letter, 1923',
      image_local_path: 'attachments/img/letter-1923.jpg',
    });
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse({ frontmatter: fm, body: '' }, { 'x-request-id': newRequestId() }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }));
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    renderWith(fm);
    expect(await screen.findByRole('heading', { level: 1, name: 'Letter, 1923' })).toBeInTheDocument();
    const img = (await screen.findByAltText('Image of Letter, 1923')) as HTMLImageElement;
    expect(img.src).toContain('/api/attachment?path=attachments%2Fimg%2Fletter-1923.jpg');
  });

  it('falls back to "Untitled Source" when title is missing', async () => {
    const fm = makeFrontmatter();
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse({ frontmatter: fm, body: '' }, { 'x-request-id': newRequestId() }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }));
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    renderWith(fm);
    expect(await screen.findByRole('heading', { level: 1, name: 'Untitled Source' })).toBeInTheDocument();
  });

  it('uses external_image_url when image_local_path is absent', async () => {
    const fm = makeFrontmatter({
      title: 'External Hosted',
      external_image_url: 'https://example.com/scan.jpg',
    });
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse({ frontmatter: fm, body: '' }, { 'x-request-id': newRequestId() }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }));
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    renderWith(fm);
    const img = (await screen.findByAltText('Image of External Hosted')) as HTMLImageElement;
    expect(img.src).toBe('https://example.com/scan.jpg');
  });

  it('renders "(no image attached)" placeholder when neither image source is present', async () => {
    const fm = makeFrontmatter({ title: 'Citation only' });
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse({ frontmatter: fm, body: '' }, { 'x-request-id': newRequestId() }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }));
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    renderWith(fm);
    expect(await screen.findByText('(no image attached)')).toBeInTheDocument();
  });

  it('shows the "Source not found" surface on 404', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          problemResponse(404, 'https://ancestry-manager.dev/errors/not-found', 'Not found'),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }));
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    renderWith(null);
    expect(await screen.findByRole('heading', { level: 1, name: 'Source not found' })).toBeInTheDocument();
  });

  it('renders backlinks panel; backlinks query failure shows independent error', async () => {
    const fm = makeFrontmatter({ title: 'X' });
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse({ frontmatter: fm, body: '' }, { 'x-request-id': newRequestId() }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(
          problemResponse(500, 'https://ancestry-manager.dev/errors/internal', 'Internal server error'),
        );
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    renderWith(fm);
    // Source title still renders
    expect(await screen.findByRole('heading', { level: 1, name: 'X' })).toBeInTheDocument();
    // Backlinks panel surfaces the error independently
    await waitFor(() => expect(screen.getByText('Internal server error')).toBeInTheDocument());
  });

  it('Story 3.2: renders the Annotate toggle button when an image is present', async () => {
    const fm = makeFrontmatter({
      title: 'Letter, 1923',
      image_local_path: 'attachments/img/letter-1923.jpg',
    });
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse({ frontmatter: fm, body: '' }, { 'x-request-id': newRequestId() }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }));
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    renderWith(fm);
    const toggle = await screen.findByRole('button', { name: 'enter annotate mode' });
    expect(toggle).toBeInTheDocument();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  });

  it('Story 3.2: omits the Annotate toggle when the Source has no image', async () => {
    const fm = makeFrontmatter({ title: 'Citation only' });
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse({ frontmatter: fm, body: '' }, { 'x-request-id': newRequestId() }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }));
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    renderWith(fm);
    await screen.findByText('(no image attached)');
    expect(screen.queryByRole('button', { name: /annotate/i })).not.toBeInTheDocument();
  });

  it('Story 3.2: renders existing regions as a read-only SVG overlay', async () => {
    const fm = makeFrontmatter({
      title: 'Letter, 1923',
      image_local_path: 'attachments/img/letter-1923.jpg',
      regions: [
        {
          id: 'REG-01HXREGN0000000000000AAAAB',
          shape: { kind: 'rectangle', x: 0.1, y: 0.1, w: 0.2, h: 0.3 },
          created: '2026-05-12T08:00:00.000Z',
          created_by: { kind: 'human' },
        },
        {
          id: 'REG-01HXREGN0000000000000BBBBC',
          shape: { kind: 'rectangle', x: 0.5, y: 0.5, w: 0.1, h: 0.1 },
          created: '2026-05-12T08:00:00.000Z',
          created_by: { kind: 'human' },
        },
      ],
    });
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse({ frontmatter: fm, body: '' }, { 'x-request-id': newRequestId() }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }));
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    const { container } = renderWith(fm);
    await screen.findByRole('button', { name: 'enter annotate mode' });
    // Two region <g> nodes rendered in the read-only SVG overlay.
    await waitFor(() => {
      const groups = container.querySelectorAll('g[data-region-id]');
      expect(groups).toHaveLength(2);
    });
  });

  it('fully-valid Source with only id + tags renders cleanly (AC7 — capture-without-classification)', async () => {
    const fm = makeFrontmatter({ tags: ['inbox', 'unsorted'] });
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse({ frontmatter: fm, body: '' }, { 'x-request-id': newRequestId() }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }));
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    renderWith(fm);
    expect(await screen.findByRole('heading', { level: 1, name: 'Untitled Source' })).toBeInTheDocument();
    expect(screen.getByText('inbox')).toBeInTheDocument();
    expect(screen.getByText('unsorted')).toBeInTheDocument();
    // No "undefined" or "incomplete" anywhere
    expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
    expect(screen.queryByText(/incomplete/i)).not.toBeInTheDocument();
  });
});

describe('SourceView — Story 20.5 scans', () => {
  const AT1 = 'AT-01JAAAAAAAAAAAAAAAAAAAAAAA';
  const AT2 = 'AT-01JBBBBBBBBBBBBBBBBBBBBBBB';
  const rect = { kind: 'rectangle' as const, x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
  const reg = (id: string, attachment_id?: string) => ({
    id,
    shape: rect,
    created: '2026-12-19T00:00:00.000Z',
    created_by: { kind: 'human' as const },
    ...(attachment_id ? { attachment_id } : {}),
  });
  const attachment = (id: string, file: string) => ({
    frontmatter: {
      id,
      type: 'attachment',
      kind: 'img',
      mime: 'image/png',
      local_path: `attachments/img/${file}`,
      original_filename: file,
      size_bytes: 10,
      sha256: 'a'.repeat(64),
    },
    body: '',
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('two image attachments: a chooser, and each scan shows only its regions', async () => {
    const fm = makeFrontmatter({
      title: 'St Marien Taufen 1752',
      attachments: [
        { attachment_id: AT1, role: 'primary_scan' },
        { attachment_id: AT2, role: 'supporting_scan' },
      ],
      regions: [reg('REG-01JAAAAAAAAAAAAAAAAAAAAAA1'), reg('REG-01JAAAAAAAAAAAAAAAAAAAAAA2', AT1), reg('REG-01JAAAAAAAAAAAAAAAAAAAAAA3', AT2)],
    } as Partial<SourceFrontmatter>);
    globalThis.fetch = vi.fn((url: string) => {
      const id = new URL(url, 'http://x').searchParams.get('id');
      const body =
        id === AT1 ? attachment(AT1, 'p14.png') : id === AT2 ? attachment(AT2, 'p15.png') : url.startsWith('/api/get_backlinks') ? { backlinks: [] } : { frontmatter: fm, body: '' };
      return Promise.resolve(jsonResponse(body, { 'x-request-id': newRequestId() }));
    }) as unknown as typeof fetch;

    renderWith(fm);
    const chooser = await screen.findByTestId('scan-chooser');
    expect(chooser).toBeInTheDocument();
    // Default scan = the first attachment: its own region + the untagged one.
    expect(await screen.findByLabelText('2 regions on this image')).toBeInTheDocument();
    const img = screen.getByTestId('region-annotator-image') as HTMLImageElement;
    expect(img.src).toContain(`/api/serve_attachment/${AT1}`);

    expect(screen.getByText('Scan 1 of 2')).toBeInTheDocument();

    screen.getByRole('button', { name: 'show p15.png' }).click();
    expect(await screen.findByLabelText('1 region on this image')).toBeInTheDocument();
    await waitFor(() => expect((screen.getByTestId('region-annotator-image') as HTMLImageElement).src).toContain(`/api/serve_attachment/${AT2}`));
    expect(screen.getByText('Scan 2 of 2')).toBeInTheDocument();

    // Next wraps around to the first scan.
    screen.getByRole('button', { name: 'Next scan' }).click();
    await waitFor(() => expect((screen.getByTestId('region-annotator-image') as HTMLImageElement).src).toContain(`/api/serve_attachment/${AT1}`));
    // The scans are in the filmstrip, so the right column doesn't repeat them.
    expect(document.querySelectorAll('[data-testid="attachment-slot"][data-kind="img"]')).toHaveLength(0);
  });
});

describe('SourceView — external viewer links', () => {
  afterEach(() => vi.restoreAllMocks());

  it('a viewer page in external_image_url shows a link panel, not a broken image', async () => {
    const fm = makeFrontmatter({
      title: 'Kungsholm burials',
      external_image_url: 'https://app.arkivdigital.se/volume/v222415?image=18150',
    });
    globalThis.fetch = vi.fn((url: string) =>
      Promise.resolve(
        jsonResponse(url.startsWith('/api/get_backlinks') ? { backlinks: [] } : { frontmatter: fm, body: '' }, {
          'x-request-id': newRequestId(),
        }),
      ),
    ) as unknown as typeof fetch;
    renderWith(fm);
    expect(await screen.findByTestId('source-external-image')).toBeInTheDocument();
    expect(screen.queryByTestId('region-annotator-image')).not.toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Open on app\.arkivdigital\.se/ });
    expect(link.getAttribute('href')).toBe('https://app.arkivdigital.se/volume/v222415?image=18150');
  });
});

