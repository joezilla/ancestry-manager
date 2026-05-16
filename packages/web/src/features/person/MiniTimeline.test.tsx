import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { MiniTimeline } from './MiniTimeline';
import type { Conclusion, DateValue } from './types';

const ex = (v: string): DateValue => ({ precision: 'exact', value: v, surety: 'medium' });

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
}

describe('MiniTimeline', () => {
  it('renders a "no dated facts yet" hint when fewer than 2 dated conclusions exist', () => {
    renderWith(<MiniTimeline conclusions={[]} onJumpToFacts={() => {}} />);
    expect(screen.getByText('No dated facts yet.')).toBeInTheDocument();
    expect(screen.queryByTestId('mini-timeline-svg')).toBeNull();
  });

  it('renders the SVG sparkline with one circle per dated conclusion', () => {
    const conclusions = [
      { id: 'c1', fact: 'born', value: ex('1894-01-01'), surety: 'medium' } as Conclusion,
      { id: 'c2', fact: 'married', value: ex('1916-01-01'), surety: 'medium' } as Conclusion,
      { id: 'c3', fact: 'died', value: ex('1972-01-01'), surety: 'medium' } as Conclusion,
    ];
    renderWith(<MiniTimeline conclusions={conclusions} onJumpToFacts={() => {}} />);
    const svg = screen.getByTestId('mini-timeline-svg');
    expect(svg).toBeInTheDocument();
    expect(svg.querySelectorAll('circle').length).toBe(3);
  });

  // Story 12.1 P-DATA1 (post-review): real GEDCOM-imported persons have
  // `value: { date, place_ref, place_text }` not structured DateValues.
  // MiniTimeline must extract years from this shape too — tested live
  // against `P-01KX0000000000000000000001` shape.
  it('renders dots for GEDCOM-shape conclusions (value: {date: "DD Mon YYYY"})', () => {
    const conclusions = [
      {
        id: 'c1',
        fact: 'birth',
        value: { date: '13 Aug 1872', place_ref: 'PL-X' },
        surety: 'medium',
      } as unknown as Conclusion,
      {
        id: 'c2',
        fact: 'death',
        value: { date: '13 Jan 1951', place_ref: 'PL-Y' },
        surety: 'medium',
      } as unknown as Conclusion,
      {
        id: 'c3',
        fact: 'residence',
        value: { date: '1904', place_ref: 'PL-Z' },
        surety: 'medium',
      } as unknown as Conclusion,
    ];
    renderWith(<MiniTimeline conclusions={conclusions} onJumpToFacts={() => {}} />);
    const svg = screen.getByTestId('mini-timeline-svg');
    expect(svg).toBeInTheDocument();
    expect(svg.querySelectorAll('circle').length).toBe(3);
  });

  it('fires onJumpToFacts when CTA clicked', () => {
    const onJump = vi.fn();
    renderWith(<MiniTimeline conclusions={[]} onJumpToFacts={onJump} />);
    fireEvent.click(screen.getByTestId('mini-timeline-cta'));
    expect(onJump).toHaveBeenCalledTimes(1);
  });
});
