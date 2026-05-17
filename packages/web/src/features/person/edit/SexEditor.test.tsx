import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { SexEditor, type SexEditorState } from './SexEditor';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('SexEditor (Story 12.5 AC3)', () => {
  it('renders the 4 sex tiles', () => {
    const state: SexEditorState = {
      sex: undefined,
      as_recorded: '',
      surety: 'medium',
    };
    renderWith(<SexEditor state={state} onChange={() => {}} />);
    expect(screen.getByTestId('sex-tile-female')).toBeInTheDocument();
    expect(screen.getByTestId('sex-tile-male')).toBeInTheDocument();
    expect(screen.getByTestId('sex-tile-other')).toBeInTheDocument();
    expect(screen.getByTestId('sex-tile-unknown')).toBeInTheDocument();
  });

  it('clicking a tile fires onChange with the new sex value', () => {
    const state: SexEditorState = {
      sex: undefined,
      as_recorded: '',
      surety: 'medium',
    };
    const handleChange = vi.fn();
    renderWith(<SexEditor state={state} onChange={handleChange} />);
    fireEvent.click(screen.getByTestId('sex-tile-male'));
    expect(handleChange).toHaveBeenCalledWith({
      sex: 'male',
      as_recorded: '',
      surety: 'medium',
    });
  });

  it('active tile has data-active="true"', () => {
    const state: SexEditorState = {
      sex: 'female',
      as_recorded: '',
      surety: 'medium',
    };
    renderWith(<SexEditor state={state} onChange={() => {}} />);
    expect(screen.getByTestId('sex-tile-female').getAttribute('data-active')).toBe('true');
    expect(screen.getByTestId('sex-tile-male').getAttribute('data-active')).toBeNull();
  });

  it('as-recorded TextField is editable and fires onChange', () => {
    const state: SexEditorState = {
      sex: 'female',
      as_recorded: '',
      surety: 'medium',
    };
    const handleChange = vi.fn();
    renderWith(<SexEditor state={state} onChange={handleChange} />);
    fireEvent.change(screen.getByLabelText('sex as literally recorded'), {
      target: { value: 'femme' },
    });
    expect(handleChange).toHaveBeenCalledWith({
      sex: 'female',
      as_recorded: 'femme',
      surety: 'medium',
    });
  });

  it('disabled mode: tiles do not respond to clicks', () => {
    const state: SexEditorState = {
      sex: 'female',
      as_recorded: '',
      surety: 'medium',
    };
    const handleChange = vi.fn();
    renderWith(<SexEditor state={state} onChange={handleChange} disabled />);
    fireEvent.click(screen.getByTestId('sex-tile-male'));
    expect(handleChange).not.toHaveBeenCalled();
  });
});
