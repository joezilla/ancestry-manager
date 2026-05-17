import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../theme/rootlineTheme';
import { LivingToggle } from './LivingToggle';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('LivingToggle (Story 12.5 AC9)', () => {
  it('renders "Mark as still living" label when living is undefined', () => {
    renderWith(<LivingToggle living={undefined} onChange={() => {}} />);
    expect(screen.getByText('Mark as still living')).toBeInTheDocument();
    // The toggle data attribute reflects the visual state.
    expect(screen.getByTestId('living-toggle').getAttribute('data-living')).toBe('false');
  });

  it('renders "Currently living" label when living is true', () => {
    renderWith(<LivingToggle living={true} onChange={() => {}} />);
    expect(screen.getByText('Currently living')).toBeInTheDocument();
    expect(screen.getByTestId('living-toggle').getAttribute('data-living')).toBe('true');
  });

  it('clicking the switch fires onChange with the new boolean', () => {
    const handleChange = vi.fn();
    renderWith(<LivingToggle living={false} onChange={handleChange} />);
    // MUI Switch renders with role="switch", not "checkbox".
    const sw = screen.getByRole('switch');
    fireEvent.click(sw);
    expect(handleChange).toHaveBeenCalledWith(true);
  });

  it('renders the privacy hint copy', () => {
    renderWith(<LivingToggle living={false} onChange={() => {}} />);
    expect(screen.getByText(/Death details hidden/)).toBeInTheDocument();
  });
});
