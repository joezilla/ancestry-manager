import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { LifeArcV2 } from './LifeArcV2';
import type { Conclusion, DateValue } from './types';

const ex = (v: string): DateValue => ({ precision: 'exact', value: v, surety: 'medium' });

function c(over: Partial<Conclusion> & Pick<Conclusion, 'id' | 'fact' | 'surety' | 'value'>): Conclusion {
  return over as Conclusion;
}

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
}

describe('LifeArcV2', () => {
  it('renders nothing when fewer than 2 dated conclusions exist', () => {
    const { container } = renderWith(<LifeArcV2 conclusions={[]} />);
    expect(container.textContent).toBe('');
    expect(container.querySelector('[data-testid="life-arc-svg"]')).toBeNull();
  });

  it('renders SVG buckets for the lifespan when dated conclusions exist', () => {
    const conclusions = [
      c({ id: 'a', fact: 'birth', surety: 'high', value: ex('1872') }),
      c({ id: 'b', fact: 'death', surety: 'high', value: ex('1951') }),
    ];
    renderWith(<LifeArcV2 conclusions={conclusions} />);
    expect(screen.getByTestId('life-arc-svg')).toBeInTheDocument();
    // Buckets: 1870, 1875, ..., 1950 → 17 buckets
    const bucketRects = screen
      .getByTestId('life-arc-svg')
      .querySelectorAll('rect[data-testid^="life-arc-bucket-"]');
    expect(bucketRects.length).toBe(17);
  });

  it('opacity is 0 for empty buckets and >0.08 for occupied buckets', () => {
    const conclusions = [
      c({ id: 'a', fact: 'birth', surety: 'high', value: ex('1872') }),
      c({ id: 'b', fact: 'death', surety: 'high', value: ex('1951') }),
    ];
    renderWith(<LifeArcV2 conclusions={conclusions} />);
    // 1870 bucket has 1 fact ('high' surety = 4) → opacity = 0.08 + 0.7×(4/5) = 0.64
    const occupied = screen.getByTestId('life-arc-bucket-1870');
    expect(parseFloat(occupied.getAttribute('opacity') ?? '0')).toBeCloseTo(0.64, 2);
    // 1880 bucket is empty → opacity 0
    const empty = screen.getByTestId('life-arc-bucket-1880');
    expect(occupied.getAttribute('opacity')).not.toBe('0');
    expect(empty.getAttribute('opacity')).toBe('0');
  });

  it('renders decade tick marks and labels', () => {
    const conclusions = [
      c({ id: 'a', fact: 'birth', surety: 'high', value: ex('1872') }),
      c({ id: 'b', fact: 'death', surety: 'high', value: ex('1951') }),
    ];
    renderWith(<LifeArcV2 conclusions={conclusions} />);
    // Decades from 1880 (firstDecade ceil(1872/10)*10) to 1950 → 8 ticks
    expect(screen.getByTestId('life-arc-tick-1880')).toBeInTheDocument();
    expect(screen.getByTestId('life-arc-tick-1950')).toBeInTheDocument();
    expect(screen.getByTestId('life-arc-decade-label-1880')).toHaveTextContent('1880s');
    expect(screen.getByTestId('life-arc-decade-label-1950')).toHaveTextContent('1950s');
  });

  it('meta line shows span years, fact count, and sparse-period count', () => {
    const conclusions = [
      c({ id: 'a', fact: 'birth', surety: 'medium', value: ex('1872') }),
      c({ id: 'b', fact: 'death', surety: 'medium', value: ex('1951') }),
    ];
    renderWith(<LifeArcV2 conclusions={conclusions} />);
    const meta = screen.getByTestId('life-arc-meta');
    // 1951 - 1872 = 79 years; 2 facts; sparse = 17 buckets - 2 occupied = 15
    expect(meta.textContent).toContain('79 years');
    expect(meta.textContent).toContain('2 facts');
    expect(meta.textContent).toContain('15 sparse periods');
    expect(meta.textContent).toContain('1872');
    expect(meta.textContent).toContain('1951');
  });
});
