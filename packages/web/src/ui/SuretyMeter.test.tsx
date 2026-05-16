import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../theme/rootlineTheme';
import { SuretyMeter } from './SuretyMeter';
import type { Surety } from '../features/person/types';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
}

describe('SuretyMeter', () => {
  it.each(['certain', 'high', 'medium', 'low', 'negligible'] as const)(
    'renders 5 bars with data-surety=%s',
    (surety: Surety) => {
      renderWith(<SuretyMeter surety={surety} />);
      const meter = screen.getByTestId(`surety-meter-${surety}`);
      expect(meter.getAttribute('data-surety')).toBe(surety);
      expect(meter.getAttribute('aria-label')).toBe(`surety: ${surety}`);
      // Always 5 child bars (Boxes) regardless of level.
      expect(meter.children.length).toBe(5);
    },
  );
});
