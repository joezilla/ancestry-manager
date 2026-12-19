import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { EntityBodyContent, parseBodyForEmbeds, stripLeadingTitle } from './EntityBodyContent';

/**
 * Story 8.5 Task 8 — `EntityBodyContent` parser + render tests.
 *
 * Covers:
 *   - AC #1 — directive parsing (3 positive + 2 negative)
 *   - AC #6 — invalid-syntax Alert
 *   - AC #7 — multiple embeds render independently
 *   - AC #8 — no-op for empty body
 */

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX8-5TEST000000000000000000',
    },
  });
}

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{c}</MemoryRouter>
    </QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

describe('parseBodyForEmbeds (Story 8.5 directive parser)', () => {
  it('AC #1: returns the body as a single text segment when no directives are present', () => {
    const segments = parseBodyForEmbeds('A plain biography paragraph.');
    expect(segments).toEqual([{ kind: 'text', value: 'A plain biography paragraph.' }]);
  });

  it('AC #1: recognizes `{{smart-group: living-reppots}}` with single spaces', () => {
    const segments = parseBodyForEmbeds('Before. {{smart-group: living-reppots}} After.');
    expect(segments).toEqual([
      { kind: 'text', value: 'Before. ' },
      { kind: 'embed', slug: 'living-reppots' },
      { kind: 'text', value: ' After.' },
    ]);
  });

  it('AC #1: recognizes `{{smart-group:living-reppots}}` (no inner whitespace)', () => {
    const segments = parseBodyForEmbeds('{{smart-group:living-reppots}}');
    expect(segments).toEqual([{ kind: 'embed', slug: 'living-reppots' }]);
  });

  it('AC #1: recognizes `{{ smart-group: living-reppots }}` (padded whitespace)', () => {
    const segments = parseBodyForEmbeds('{{ smart-group: living-reppots }}');
    expect(segments).toEqual([{ kind: 'embed', slug: 'living-reppots' }]);
  });

  it('AC #1: `{{smartgroup: x}}` (missing hyphen) is NOT a directive — renders as literal text', () => {
    const segments = parseBodyForEmbeds('Body with {{smartgroup: foo}} inline.');
    expect(segments).toEqual([
      { kind: 'text', value: 'Body with {{smartgroup: foo}} inline.' },
    ]);
  });

  it('AC #1: `{{ smart_group: x }}` (underscore) is NOT a directive — renders as literal text', () => {
    const segments = parseBodyForEmbeds('Body with {{ smart_group: foo }} inline.');
    expect(segments).toEqual([
      { kind: 'text', value: 'Body with {{ smart_group: foo }} inline.' },
    ]);
  });

  it('AC #6: emits invalid-embed segment when the slug value fails /^[a-z0-9-]+$/', () => {
    const segments = parseBodyForEmbeds('Foo {{smart-group: BAD!}} bar');
    expect(segments).toEqual([
      { kind: 'text', value: 'Foo ' },
      { kind: 'invalid-embed', raw: 'BAD!' },
      { kind: 'text', value: ' bar' },
    ]);
  });

  it('AC #7: parses multiple embeds independently in one body', () => {
    const segments = parseBodyForEmbeds(
      'Intro\n\n{{smart-group: alpha}}\n\nMid\n\n{{smart-group: beta}}\n\nOuter',
    );
    expect(segments).toEqual([
      { kind: 'text', value: 'Intro\n\n' },
      { kind: 'embed', slug: 'alpha' },
      { kind: 'text', value: '\n\nMid\n\n' },
      { kind: 'embed', slug: 'beta' },
      { kind: 'text', value: '\n\nOuter' },
    ]);
  });
});

describe('EntityBodyContent (Story 8.5 render)', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.startsWith('/api/smart_groups?slug=')) {
        return Promise.resolve(jsonResponse({ rows: [], match_count: 0 }));
      }
      return Promise.resolve(jsonResponse({}));
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AC #8: renders null for an empty body (no Box, no spacing)', () => {
    const { container } = renderWith(<EntityBodyContent body="" />);
    expect(container.querySelector('[data-testid="entity-body-content"]')).toBeNull();
  });

  it('AC #8: renders null for whitespace-only body', () => {
    // JSX string attributes don't process `\n` escapes — use `{}` to get real
    // newlines into the prop.
    const { container } = renderWith(<EntityBodyContent body={'   \n\n  '} />);
    expect(container.querySelector('[data-testid="entity-body-content"]')).toBeNull();
  });

  it('AC #1: renders a single text paragraph for a directive-free body', async () => {
    renderWith(<EntityBodyContent body="A biography paragraph." />);
    expect(await screen.findByTestId('entity-body-content')).toBeInTheDocument();
    expect(screen.getByText('A biography paragraph.')).toBeInTheDocument();
  });

  it('AC #6: renders an invalid-syntax Alert for a malformed slug', async () => {
    renderWith(<EntityBodyContent body="Bio. {{smart-group: BAD!}} Done." />);
    const alert = await screen.findByTestId('entity-body-invalid-embed');
    expect(alert.textContent).toMatch(/Invalid embed syntax/);
    expect(alert.textContent).toMatch(/BAD!/);
  });

  it('AC #7: renders 2 independent <SmartGroupEmbed> nodes for 2 different valid slugs', async () => {
    // Real newlines via JS string (not JSX attribute literal).
    const body = `Intro\n\n{{smart-group: alpha}}\n\nMid\n\n{{smart-group: beta}}\n\nOuter`;
    renderWith(<EntityBodyContent body={body} />);
    await waitFor(() => {
      const embeds = screen.getAllByTestId('smart-group-embed');
      expect(embeds).toHaveLength(2);
      const slugs = embeds.map((el) => el.getAttribute('data-slug'));
      expect(slugs.sort()).toEqual(['alpha', 'beta']);
    });
  });
});

describe('EntityBodyContent — Markdown', () => {
  it('renders the body as Markdown and drops the importer\'s leading "# title"', () => {
    renderWith(<EntityBodyContent body={'# Walsh, Patrick\n\n## Life\n\nBorn in **Kilmurry**.\n\n- farmer\n- tenant'} />);
    const el = screen.getByTestId('entity-body-content');
    expect(el.querySelector('h1')).toBeNull();
    expect(el.querySelector('h2')!.textContent).toBe('Life');
    expect(el.querySelector('strong')!.textContent).toBe('Kilmurry');
    expect(el.querySelectorAll('li')).toHaveLength(2);
  });

  it('a body that is only the title renders nothing', () => {
    const { container } = renderWith(<EntityBodyContent body={'# Walsh, Patrick\n'} />);
    expect(container.querySelector('[data-testid="entity-body-content"]')).toBeNull();
  });

  it('stripLeadingTitle removes one leading level-1 heading only', () => {
    expect(stripLeadingTitle('# Title\n\nText')).toBe('\nText');
    expect(stripLeadingTitle('## Section\n\nText')).toBe('## Section\n\nText');
    expect(stripLeadingTitle('Text\n# Later heading')).toBe('Text\n# Later heading');
  });
});
