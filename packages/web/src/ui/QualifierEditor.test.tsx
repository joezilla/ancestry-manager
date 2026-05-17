import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../theme/rootlineTheme';
import { QualifierEditor } from './QualifierEditor';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('QualifierEditor (Story 12.6 AC6)', () => {
  it('renders empty state with all 3 fields blank', () => {
    renderWith(<QualifierEditor value={{}} onChange={() => {}} />);
    expect(screen.getByTestId('qualifier-editor')).toBeInTheDocument();
    expect(
      screen.getByTestId('qualifier-start-time') as HTMLInputElement,
    ).toHaveProperty('value', '');
    expect(
      screen.getByTestId('qualifier-end-time') as HTMLInputElement,
    ).toHaveProperty('value', '');
    expect(
      screen.getByTestId('qualifier-end-reason') as HTMLInputElement,
    ).toHaveProperty('value', '');
  });

  it('renders bound values', () => {
    renderWith(
      <QualifierEditor
        value={{ start_time: '1950', end_time: '1979', end_reason: 'divorced' }}
        onChange={() => {}}
      />,
    );
    expect(
      (screen.getByTestId('qualifier-start-time') as HTMLInputElement).value,
    ).toBe('1950');
    expect(
      (screen.getByTestId('qualifier-end-time') as HTMLInputElement).value,
    ).toBe('1979');
    expect(
      (screen.getByTestId('qualifier-end-reason') as HTMLInputElement).value,
    ).toBe('divorced');
  });

  it('typing start_time fires onChange with merged value', () => {
    const handleChange = vi.fn();
    renderWith(
      <QualifierEditor value={{ end_time: '1979' }} onChange={handleChange} />,
    );
    fireEvent.change(screen.getByTestId('qualifier-start-time'), {
      target: { value: '1950' },
    });
    expect(handleChange).toHaveBeenCalledWith({ start_time: '1950', end_time: '1979' });
  });

  it('clearing end_time strips the key from the emitted object', () => {
    const handleChange = vi.fn();
    renderWith(
      <QualifierEditor
        value={{ start_time: '1950', end_time: '1979' }}
        onChange={handleChange}
      />,
    );
    fireEvent.change(screen.getByTestId('qualifier-end-time'), {
      target: { value: '' },
    });
    expect(handleChange).toHaveBeenCalledWith({ start_time: '1950' });
  });

  // Review patch (LOW-P30): cover start_time + end_reason clearing too.
  it('clearing start_time strips the key from the emitted object', () => {
    const handleChange = vi.fn();
    renderWith(
      <QualifierEditor
        value={{ start_time: '1950', end_time: '1979' }}
        onChange={handleChange}
      />,
    );
    fireEvent.change(screen.getByTestId('qualifier-start-time'), {
      target: { value: '' },
    });
    expect(handleChange).toHaveBeenCalledWith({ end_time: '1979' });
  });

  it('clearing end_reason strips the key from the emitted object', () => {
    const handleChange = vi.fn();
    renderWith(
      <QualifierEditor
        value={{ start_time: '1950', end_reason: 'divorced' }}
        onChange={handleChange}
      />,
    );
    fireEvent.change(screen.getByTestId('qualifier-end-reason'), {
      target: { value: '' },
    });
    expect(handleChange).toHaveBeenCalledWith({ start_time: '1950' });
  });
});
