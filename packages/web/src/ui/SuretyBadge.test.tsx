import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SuretyBadge } from './SuretyBadge';
import type { Surety } from '../features/person/types';

describe('SuretyBadge', () => {
  const levels: Surety[] = ['negligible', 'low', 'medium', 'high', 'certain'];

  it.each(levels)('renders visible label "%s" for surety="%s"', (level) => {
    render(<SuretyBadge surety={level} />);
    expect(screen.getByText(level)).toBeInTheDocument();
  });

  it.each(levels)('exposes "surety: <level>" as the accessible name for surety="%s"', (level) => {
    render(<SuretyBadge surety={level} />);
    expect(screen.getByLabelText(`surety: ${level}`)).toBeInTheDocument();
  });

  it('honors the size prop', () => {
    const { rerender, container } = render(<SuretyBadge surety="medium" size="small" />);
    expect(container.querySelector('.MuiChip-sizeSmall')).toBeInTheDocument();
    rerender(<SuretyBadge surety="medium" size="medium" />);
    expect(container.querySelector('.MuiChip-sizeMedium')).toBeInTheDocument();
  });

  it('defaults size to small when not provided', () => {
    const { container } = render(<SuretyBadge surety="high" />);
    expect(container.querySelector('.MuiChip-sizeSmall')).toBeInTheDocument();
  });
});
