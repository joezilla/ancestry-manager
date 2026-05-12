import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DateInput } from './DateInput';
import type { DateValue } from '../features/person/types';

describe('DateInput (Story 5.2)', () => {
  it('renders five precision toggles', () => {
    render(<DateInput value={null} onChange={() => {}} />);
    expect(screen.getByLabelText(/exact precision/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/circa precision/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/before precision/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/after precision/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/between precision/i)).toBeInTheDocument();
  });

  it('defaults to exact precision when value is null', () => {
    render(<DateInput value={null} onChange={() => {}} />);
    const exactBtn = screen.getByLabelText(/exact precision/i);
    expect(exactBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('emits an Exact DateValue when typing into the exact-mode date input', () => {
    const onChange = vi.fn();
    render(<DateInput value={null} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/^Date \(YYYY-MM-DD\)$/i), {
      target: { value: '1850-01-15' },
    });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0]).toEqual({
      precision: 'exact',
      value: '1850-01-15',
      surety: 'medium',
    });
  });

  it('switches to Circa mode and preserves the value field', () => {
    const onChange = vi.fn();
    const initial: DateValue = { precision: 'exact', value: '1850-01-15', surety: 'high' };
    render(<DateInput value={initial} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(/circa precision/i));
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0]).toEqual({
      precision: 'circa',
      value: '1850-01-15',
      tolerance_years: 5,
      surety: 'high',
    });
  });

  it('Between mode renders two date inputs and emits BetweenDate', () => {
    const onChange = vi.fn();
    // Render with a Between value already in place — switching mode is its
    // own behavior; here we want to verify the Between sub-form.
    const initial: DateValue = {
      precision: 'between',
      from: '',
      to: '',
      surety: 'medium',
    };
    render(<DateInput value={initial} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/^From$/i), { target: { value: '1855' } });
    expect(onChange).toHaveBeenCalledOnce();
    const lastArg = onChange.mock.calls.at(-1)![0];
    expect(lastArg.precision).toBe('between');
    expect(lastArg.from).toBe('1855');
  });

  it('Circa mode supports editing tolerance_years', () => {
    const onChange = vi.fn();
    const initial: DateValue = {
      precision: 'circa',
      value: '1850',
      tolerance_years: 5,
      surety: 'medium',
    };
    render(<DateInput value={initial} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/^± years$/i), { target: { value: '10' } });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0]).toMatchObject({
      precision: 'circa',
      value: '1850',
      tolerance_years: 10,
    });
  });

  it('surety picker emits onChange with the new surety', () => {
    const onChange = vi.fn();
    const initial: DateValue = { precision: 'exact', value: '1850-01-15', surety: 'medium' };
    render(<DateInput value={initial} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(/set surety high/i));
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0]).toEqual({
      precision: 'exact',
      value: '1850-01-15',
      surety: 'high',
    });
  });

  it('renders a validation error when the value is invalid', () => {
    const invalid: DateValue = { precision: 'exact', value: '1850', surety: 'high' };
    render(<DateInput value={invalid} onChange={() => {}} required />);
    expect(screen.getByRole('alert').textContent).toMatch(/YYYY-MM-DD/i);
  });

  it('renders no error when value is null and required is false', () => {
    render(<DateInput value={null} onChange={() => {}} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('passes through the label prop', () => {
    render(<DateInput value={null} onChange={() => {}} label="Birth date" />);
    expect(screen.getByText('Birth date')).toBeInTheDocument();
  });
});
