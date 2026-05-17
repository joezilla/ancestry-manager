import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../theme/rootlineTheme';
import { SuretyControl } from './SuretyControl';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('SuretyControl (Story 12.5 AC8)', () => {
  it('renders 5 bars + an accessible slider role with current level', () => {
    renderWith(<SuretyControl surety="medium" onChange={() => {}} />);
    const slider = screen.getByRole('slider');
    expect(slider.getAttribute('aria-valuenow')).toBe('3');
    expect(slider.getAttribute('aria-valuetext')).toBe('medium');
  });

  it('clicking the 5th bar sets surety to certain', () => {
    const handleChange = vi.fn();
    renderWith(<SuretyControl surety="negligible" onChange={handleChange} />);
    const bars = screen.getAllByRole('button');
    fireEvent.click(bars[4]!); // 5th bar
    expect(handleChange).toHaveBeenCalledWith('certain');
  });

  it('ArrowRight increments surety by one level', () => {
    const handleChange = vi.fn();
    renderWith(<SuretyControl surety="low" onChange={handleChange} />);
    const slider = screen.getByRole('slider');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(handleChange).toHaveBeenCalledWith('medium');
  });

  it('Home key jumps to negligible', () => {
    const handleChange = vi.fn();
    renderWith(<SuretyControl surety="high" onChange={handleChange} />);
    const slider = screen.getByRole('slider');
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(handleChange).toHaveBeenCalledWith('negligible');
  });

  it('disabled control does not fire onChange on click or keydown', () => {
    const handleChange = vi.fn();
    renderWith(<SuretyControl surety="medium" onChange={handleChange} disabled />);
    const bars = screen.getAllByRole('button');
    fireEvent.click(bars[4]!);
    const slider = screen.getByRole('slider');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(handleChange).not.toHaveBeenCalled();
  });
});
