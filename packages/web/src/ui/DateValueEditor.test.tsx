import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../theme/rootlineTheme';
import { DateValueEditor } from './DateValueEditor';
import type { DateValue } from '../features/person/types';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('DateValueEditor (Story 12.5 AC6)', () => {
  it('renders the 5 precision toggle buttons inherited from DateInput', () => {
    renderWith(<DateValueEditor value={null} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: /exact precision/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /circa precision/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /before precision/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /after precision/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /between precision/ })).toBeInTheDocument();
  });

  it('DOES NOT render the surety picker (suppressed via hideSuretyPicker:true)', () => {
    renderWith(
      <DateValueEditor
        value={{ precision: 'exact', value: '1857-03-15', surety: 'medium' }}
        onChange={() => {}}
      />,
    );
    // The DateInput's surety picker renders set-surety buttons; with the
    // suppressor on, none of those buttons should be in the DOM.
    expect(screen.queryByLabelText(/set surety/)).toBeNull();
  });

  it('passes value changes through onChange (delegation works)', () => {
    const handleChange = vi.fn();
    renderWith(<DateValueEditor value={null} onChange={handleChange} />);
    // Click "Circa" precision — the inner DateInput should propagate.
    fireEvent.click(screen.getByRole('button', { name: /circa precision/ }));
    expect(handleChange).toHaveBeenCalled();
    const next = handleChange.mock.calls[0]?.[0] as DateValue;
    expect(next.precision).toBe('circa');
  });

  it('accepts a label prop and renders it', () => {
    renderWith(<DateValueEditor value={null} onChange={() => {}} label="When in use" />);
    expect(screen.getByText('When in use')).toBeInTheDocument();
  });

  it('renders existing DateValue at the right precision', () => {
    renderWith(
      <DateValueEditor
        value={{ precision: 'between', from: '1850', to: '1860', surety: 'medium' }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByLabelText(/From/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/To/i)).toBeInTheDocument();
  });

  it('respects the disabled prop', () => {
    renderWith(
      <DateValueEditor
        value={{ precision: 'exact', value: '1857-03-15', surety: 'medium' }}
        onChange={() => {}}
        disabled
      />,
    );
    const dateInput = screen.getByLabelText(/Date \(YYYY-MM-DD\)/);
    expect(dateInput).toBeDisabled();
  });
});
