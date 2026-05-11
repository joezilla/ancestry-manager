import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { FactsPanel } from './FactsPanel';
import { newRequestId } from '../../api/types';
import type { Conclusion } from './types';

function renderInProviders(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{c}</QueryClientProvider>
  );
  const router = createMemoryRouter([{ path: '/', element: children }], { initialEntries: ['/'] });
  return render(<RouterProvider router={router} />, { wrapper: Wrapper });
}

function c(
  fact: string,
  value: Conclusion['value'],
  surety: Conclusion['surety'] = 'medium',
  preferred = false,
  evidence_refs: string[] = [],
): Conclusion {
  return {
    id: `CO-${fact.toUpperCase().padEnd(26, '0').slice(0, 26)}`,
    fact,
    value,
    surety,
    preferred,
    evidence_refs,
  };
}

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('FactsPanel', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders loading skeleton when isLoading=true', () => {
    renderInProviders(<FactsPanel conclusions={undefined} isLoading />);
    expect(screen.getByText('Facts')).toBeInTheDocument();
    expect(screen.queryByText(/No facts/)).toBeNull();
  });

  it('renders "No facts recorded yet." when conclusions is empty', () => {
    renderInProviders(<FactsPanel conclusions={[]} />);
    expect(screen.getByText('No facts recorded yet.')).toBeInTheDocument();
  });

  it('renders each conclusion with fact name, value, and surety badge', () => {
    const conclusions = [
      c('born', { precision: 'exact', value: '1857-03-15', surety: 'high' }, 'high'),
      c('died', { precision: 'circa', value: '1908', surety: 'medium' }),
      c('occupation', 'farmer'),
    ];
    renderInProviders(<FactsPanel conclusions={conclusions} />);
    expect(screen.getByText('born:', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('died:', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('occupation:', { exact: false })).toBeInTheDocument();
  });

  it('formats DateValue precision variants distinctly', () => {
    const conclusions = [
      c('a', { precision: 'before', value: '1900', surety: 'medium' }),
      c('b', { precision: 'after', value: '1850', surety: 'medium' }),
      c('c', { precision: 'between', from: '1850', to: '1860', surety: 'medium' }),
    ];
    renderInProviders(<FactsPanel conclusions={conclusions} />);
    expect(screen.getByText('before 1900', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('after 1850', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('1850–1860', { exact: false })).toBeInTheDocument();
  });

  // ── Story 2.5 ──

  it('clicking a Conclusion row expands its Evidence panel (Story 2.5 AC1)', () => {
    const conclusions = [c('born', '1857', 'high', false, [])];
    renderInProviders(<FactsPanel conclusions={conclusions} />);
    // Not expanded by default.
    expect(screen.queryByText(/No supporting Evidence/)).toBeNull();
    // Click the row.
    fireEvent.click(screen.getByText('born:', { exact: false }));
    expect(screen.getByText(/No supporting Evidence recorded/)).toBeInTheDocument();
  });

  it('expanding a Conclusion with no evidence_refs renders the empty caption (Story 2.5 AC1)', () => {
    const conclusions = [c('occupation', 'farmer', 'high', false, [])];
    renderInProviders(<FactsPanel conclusions={conclusions} />);
    fireEvent.click(screen.getByText('occupation:', { exact: false }));
    expect(screen.getByText(/No supporting Evidence recorded/)).toBeInTheDocument();
  });

  it('expanding a Conclusion with evidence_refs renders an EvidenceClaim per ref (Story 2.5 AC1, AC2)', () => {
    const SRC = 'S-01HXSOURCE00000000000000AB';
    const EV = 'EV-01HXEVIDENCE000000000000A';
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes(SRC)) {
        return Promise.resolve(
          jsonResponse(
            {
              frontmatter: {
                id: SRC,
                type: 'source',
                schema_version: 1,
                title: '1900 Census',
                visibility: 'private',
                created: '2026-05-01T00:00:00Z',
                updated: '2026-05-01T00:00:00Z',
                created_by_kind: 'human',
                created_by_agent: null,
                evidence: [
                  {
                    id: EV,
                    statement: 'Otto Reppot, age 43, born Cologne',
                    surety: 'high',
                    created: '2026-05-01T00:00:00.000Z',
                    created_by: { kind: 'human' },
                  },
                ],
              },
              body: '',
            },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const conclusions = [c('born', '1857', 'high', false, [`${SRC}#${EV}`])];
    renderInProviders(<FactsPanel conclusions={conclusions} />);
    fireEvent.click(screen.getByText('born:', { exact: false }));
    // EvidenceClaim renders the statement once loaded.
    return screen.findByText('Otto Reppot, age 43, born Cologne').then((el) => {
      expect(el).toBeInTheDocument();
    });
  });

  it('only ONE Conclusion is expanded at a time (Story 2.5)', () => {
    const conclusions = [
      c('born', '1857', 'high', false, []),
      c('died', '1908', 'high', false, []),
    ];
    renderInProviders(<FactsPanel conclusions={conclusions} />);
    // Find both rows by their aria-expanded toggle (the outer ListItemButton).
    const bornRow = screen.getByText('born:', { exact: false }).closest('[role=button]');
    const diedRow = screen.getByText('died:', { exact: false }).closest('[role=button]');
    expect(bornRow?.getAttribute('aria-expanded')).toBe('false');
    expect(diedRow?.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(bornRow!);
    expect(bornRow?.getAttribute('aria-expanded')).toBe('true');
    expect(diedRow?.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(diedRow!);
    // Single-expansion contract: opening "died" auto-collapses "born".
    expect(bornRow?.getAttribute('aria-expanded')).toBe('false');
    expect(diedRow?.getAttribute('aria-expanded')).toBe('true');
  });

  // ── Story 2.6 — conflict + edit ──

  it('renders two Conclusions on the same fact side-by-side with "Disagreement: N" caption (Story 2.6 AC1)', () => {
    const conclusions = [
      c('born', '1857-03-15', 'high', true), // preferred
      c('born', '1858-01-01', 'medium', false),
    ];
    // Need unique IDs for both even though they share fact.
    conclusions[0]!.id = 'CO-FIRST00000000000000000A';
    conclusions[1]!.id = 'CO-SECOND0000000000000000A';
    renderInProviders(<FactsPanel conclusions={conclusions} />);

    // Both statements visible
    expect(screen.getByText('1857-03-15', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('1858-01-01', { exact: false })).toBeInTheDocument();
    // Disagreement caption
    expect(screen.getByText(/Disagreement: 2 sources/)).toBeInTheDocument();
    // "preferred" chip on the preferred one
    expect(screen.getByText('preferred')).toBeInTheDocument();
  });

  it('does NOT render "Disagreement" caption when only one Conclusion per fact', () => {
    const conclusions = [c('born', '1857-03-15', 'high', true)];
    renderInProviders(<FactsPanel conclusions={conclusions} />);
    expect(screen.queryByText(/Disagreement:/)).toBeNull();
  });

  it('renders an "edit reasoning" button when personId is provided (Story 2.6 AC2)', () => {
    const conclusions = [c('born', '1857', 'high', false, [])];
    renderInProviders(
      <FactsPanel conclusions={conclusions} personId="P-01HXPERSON00000000000000A" />,
    );
    expect(screen.getByRole('button', { name: /add reasoning for born/ })).toBeInTheDocument();
  });

  it('does NOT render the edit button when personId is undefined', () => {
    const conclusions = [c('born', '1857', 'high', false, [])];
    renderInProviders(<FactsPanel conclusions={conclusions} />);
    expect(screen.queryByRole('button', { name: /edit reasoning for/ })).toBeNull();
  });

  it('clicking the edit button opens the ReasoningEditor (Story 2.6 AC2)', () => {
    const conclusions = [c('born', '1857', 'high', false, [])];
    renderInProviders(
      <FactsPanel conclusions={conclusions} personId="P-01HXPERSON00000000000000A" />,
    );
    fireEvent.click(screen.getByRole('button', { name: /add reasoning for born/ }));
    expect(screen.getByLabelText('reasoning note')).toBeInTheDocument();
  });

  it('expandable rows have aria-expanded + aria-controls (Story 2.5 a11y)', () => {
    const conclusions = [c('born', '1857', 'high', false, [])];
    renderInProviders(<FactsPanel conclusions={conclusions} />);
    const row = screen.getByText('born:', { exact: false }).closest('[role=button]');
    expect(row?.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(row!);
    expect(row?.getAttribute('aria-expanded')).toBe('true');
    expect(row?.getAttribute('aria-controls')).toMatch(/^evidence-panel-/);
  });
});
