import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { CitationPill, chipTitle, truncateRef } from './CitationPill';

vi.mock('../../api/entities', async (orig) => {
  const actual = await orig<typeof EntitiesModule>();
  return { ...actual, getSourceById: vi.fn(() => new Promise(() => {})) };
});
import type * as EntitiesModule from '../../api/entities';
import { getSourceById } from '../../api/entities';

const REF = 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X#EV-01HY5K3J9P0E2VKQ8M2NWNZA0X';

function renderWith(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ThemeProvider theme={theme}>{ui}</ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('CitationPill', () => {
  it('calls onHover(refId) on mouseenter', () => {
    const onHover = vi.fn();
    renderWith(<CitationPill refId={REF} onHover={onHover} />);
    fireEvent.mouseEnter(screen.getByTestId(`citation-pill-${REF}`));
    expect(onHover).toHaveBeenCalledWith(REF, expect.any(HTMLElement));
  });

  it('calls onHover(null) only after 200ms grace on mouseleave', () => {
    const onHover = vi.fn();
    renderWith(<CitationPill refId={REF} onHover={onHover} />);
    const pill = screen.getByTestId(`citation-pill-${REF}`);
    fireEvent.mouseEnter(pill);
    onHover.mockClear();
    fireEvent.mouseLeave(pill);
    // Pre-grace: not yet called.
    expect(onHover).not.toHaveBeenCalled();
    vi.advanceTimersByTime(199);
    expect(onHover).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onHover).toHaveBeenCalledWith(null);
  });

  it('mouseenter within the grace window cancels the pending hide', () => {
    const onHover = vi.fn();
    renderWith(<CitationPill refId={REF} onHover={onHover} />);
    const pill = screen.getByTestId(`citation-pill-${REF}`);
    fireEvent.mouseEnter(pill);
    onHover.mockClear();
    fireEvent.mouseLeave(pill);
    vi.advanceTimersByTime(100);
    fireEvent.mouseEnter(pill);
    vi.advanceTimersByTime(200);
    // Re-entry calls onHover(REF), but onHover(null) is never called.
    expect(onHover).toHaveBeenCalledWith(REF, expect.any(HTMLElement));
    expect(onHover).not.toHaveBeenCalledWith(null);
  });
});

// Story 12.2 P8 (review): truncation logic was previously untested.
// Add coverage for the three documented forms.
describe('truncateRef', () => {
  it('appends an ellipsis when the ref has no "#" separator and exceeds 18 chars', () => {
    const long = 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    expect(truncateRef(long)).toBe(`${long.slice(0, 18)}…`);
  });

  it('returns the input verbatim when shorter than the abbreviation limit', () => {
    expect(truncateRef('S-SHORT')).toBe('S-SHORT');
  });

  it('abbreviates each segment of a standard two-segment ref', () => {
    const truncated = truncateRef('S-01HX5K3J9P0E2VKQ8M2NWNZA0X#EV-01HY5K3J9P0E2VKQ8M2NWNZA0X');
    // S-… first 2 chars after prefix + last 4 chars per segment
    expect(truncated).toContain('#');
    expect(truncated).toContain('…');
    // Both segments preserve the type prefix (S-, EV-) and end characters
    expect(truncated.startsWith('S-')).toBe(true);
    expect(truncated.split('#')[1]?.startsWith('EV')).toBe(true);
  });

  it('abbreviates each segment of a three-segment ref with #REG-', () => {
    const truncated = truncateRef(
      'S-01HX5K3J9P0E2VKQ8M2NWNZA0X#EV-01HY5K3J9P0E2VKQ8M2NWNZA0X#REG-01HZ5K3J9P0E2VKQ8M2NWNZA0X',
    );
    expect(truncated.split('#').length).toBe(3);
    expect(truncated.split('#')[2]?.startsWith('RE')).toBe(true);
  });

  describe('source chip (replaces the bare id)', () => {
    beforeEach(() => vi.useRealTimers());

    it('shows the source title and links to the evidence', async () => {
      (getSourceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: {
          frontmatter: {
            id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
            type: 'source',
            title: 'Kungsholms församling (A, AB) F I:1 (1688–1778), burials',
            evidence: [{ id: 'EV-01HY5K3J9P0E2VKQ8M2NWNZA0X', statement: 's', surety: 'high', created: '', created_by: { kind: 'human' } }],
          },
          body: '',
        },
        requestId: 'r',
      });
      renderWith(<CitationPill refId={REF} onHover={() => {}} />);
      expect(await screen.findByText('Kungsholms församling F I:1 (1688–1778), burials')).toBeInTheDocument();
      expect(screen.getByTestId(`citation-pill-${REF}`).getAttribute('title')).toBe('Kungsholms församling (A, AB) F I:1 (1688–1778), burials');
      const link = screen.getByTestId(`citation-pill-${REF}`);
      expect(link.tagName).toBe('A');
      expect(link.getAttribute('href')).toBe('/sources/S-01HX5K3J9P0E2VKQ8M2NWNZA0X#EV-01HY5K3J9P0E2VKQ8M2NWNZA0X');
      expect(link.getAttribute('aria-label')).toMatch(/^Evidence from Kungsholms församling/);
    });

    it('says it is loading, and falls back to the short id if the source cannot load', async () => {
      (getSourceById as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('gone'));
      renderWith(<CitationPill refId={REF} onHover={() => {}} />);
      expect(screen.getByText('Loading source…')).toBeInTheDocument();
      expect(await screen.findByText(truncateRef(REF))).toBeInTheDocument();
    });
  });

  it('chipTitle drops undated archive codes and keeps dates', () => {
    expect(chipTitle('Kungsholms församling (A, AB) F I:1 (1688–1778), burials')).toBe('Kungsholms församling F I:1 (1688–1778), burials');
    expect(chipTitle('Kristianstads stadsförsamling (L) E I:1 (1668–1686), marriages')).toBe('Kristianstads stadsförsamling E I:1 (1668–1686), marriages');
    expect(chipTitle('Stockholms rådhusrätt 1:a avd. F1A:114 (1736), estate inventory')).toBe('Stockholms rådhusrätt 1:a avd. F1A:114 (1736), estate inventory');
  });
});
