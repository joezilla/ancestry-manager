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
});
