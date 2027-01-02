import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RouteFallback } from './RouteFallback';

describe('RouteFallback (Story 35.14)', () => {
  it('is a labelled status made of skeletons, no spinner', () => {
    render(<RouteFallback />);
    const status = screen.getByRole('status', { name: 'Loading…' });
    expect(status.querySelectorAll('.MuiSkeleton-root').length).toBeGreaterThanOrEqual(3);
    expect(status.querySelector('.MuiCircularProgress-root')).toBeNull();
  });

  it('review: sizes come from the spacing tokens, no raw px (ui-rules §5)', () => {
    render(<RouteFallback />);
    const styled = [...screen.getByRole('status').querySelectorAll<HTMLElement>('[style]')];
    expect(styled.length).toBeGreaterThanOrEqual(3);
    for (const el of styled) {
      expect(el.getAttribute('style')).not.toMatch(/\d+px/);
      expect(el.getAttribute('style')).toMatch(/var\(--space-/);
    }
  });
});
