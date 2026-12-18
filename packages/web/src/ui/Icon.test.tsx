import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Icon } from './Icon';

describe('Icon', () => {
  it('renders the glyph name as text content', () => {
    render(<Icon name="menu" data-testid="i" />);
    expect(screen.getByTestId('i').textContent).toBe('menu');
  });

  it('applies the material-symbols-rounded class', () => {
    render(<Icon name="menu" data-testid="i" />);
    expect(screen.getByTestId('i').classList.contains('material-symbols-rounded')).toBe(true);
  });

  it('is aria-hidden when no aria-label is given (decorative default)', () => {
    render(<Icon name="menu" data-testid="i" />);
    expect(screen.getByTestId('i').getAttribute('aria-hidden')).toBe('true');
  });

  it('exposes the aria-label when one is provided', () => {
    render(<Icon name="menu" aria-label="Open menu" data-testid="i" />);
    const el = screen.getByTestId('i');
    expect(el.getAttribute('aria-label')).toBe('Open menu');
    expect(el.getAttribute('aria-hidden')).toBe('false');
  });

  it('applies fontVariationSettings when filled', () => {
    render(<Icon name="park" filled data-testid="i" />);
    // CSSOM serializes CSS strings with double quotes (browsers and jsdom >= 31),
    // regardless of the quote style the component wrote.
    expect(screen.getByTestId('i').style.fontVariationSettings).toBe('"FILL" 1');
  });

  it('preserves extra className', () => {
    render(<Icon name="menu" className="extra" data-testid="i" />);
    const cls = screen.getByTestId('i').className;
    expect(cls).toContain('material-symbols-rounded');
    expect(cls).toContain('extra');
  });

  it('honors explicit aria-hidden override (even with aria-label)', () => {
    render(<Icon name="menu" aria-label="x" aria-hidden data-testid="i" />);
    expect(screen.getByTestId('i').getAttribute('aria-hidden')).toBe('true');
  });
});
