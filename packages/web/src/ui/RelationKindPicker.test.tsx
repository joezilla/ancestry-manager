import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../theme/rootlineTheme';
import { RelationKindPicker, REL_KINDS } from './RelationKindPicker';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('RelationKindPicker (Story 12.6 AC5)', () => {
  it('renders all 9 kinds from REL_KINDS', () => {
    renderWith(<RelationKindPicker value="parent" onChange={() => {}} />);
    expect(REL_KINDS).toHaveLength(9);
    for (const k of REL_KINDS) {
      expect(screen.getByTestId(`relation-kind-${k.id}`)).toBeInTheDocument();
    }
  });

  it('marks the active kind via data-active + aria-checked', () => {
    renderWith(<RelationKindPicker value="sibling" onChange={() => {}} />);
    const active = screen.getByTestId('relation-kind-sibling');
    expect(active.getAttribute('data-active')).toBe('true');
    expect(active.getAttribute('aria-checked')).toBe('true');
    const inactive = screen.getByTestId('relation-kind-parent');
    expect(inactive.getAttribute('data-active')).toBeNull();
    expect(inactive.getAttribute('aria-checked')).toBe('false');
  });

  it('fires onChange when an unlocked kind is clicked', () => {
    const handleChange = vi.fn();
    renderWith(<RelationKindPicker value="parent" onChange={handleChange} />);
    fireEvent.click(screen.getByTestId('relation-kind-spouse'));
    expect(handleChange).toHaveBeenCalledWith('spouse');
  });

  it('does NOT fire onChange for the same active kind (no double-fire)', () => {
    const handleChange = vi.fn();
    renderWith(<RelationKindPicker value="parent" onChange={handleChange} />);
    fireEvent.click(screen.getByTestId('relation-kind-parent'));
    expect(handleChange).not.toHaveBeenCalled();
  });

  it('lockedTo restricts which kinds are interactive', () => {
    const handleChange = vi.fn();
    renderWith(
      <RelationKindPicker
        value="parent"
        onChange={handleChange}
        lockedTo={['parent']}
      />,
    );
    // Locked kinds get data-locked.
    expect(screen.getByTestId('relation-kind-spouse').getAttribute('data-locked')).toBe('true');
    // Clicking a locked kind does nothing.
    fireEvent.click(screen.getByTestId('relation-kind-spouse'));
    expect(handleChange).not.toHaveBeenCalled();
    // Clicking an unlocked-but-not-active kind (none here since only parent is allowed)
    // — confirm parent stays active and not data-locked.
    expect(screen.getByTestId('relation-kind-parent').getAttribute('data-locked')).toBeNull();
  });

  it('disabled prop disables all interactions', () => {
    const handleChange = vi.fn();
    renderWith(<RelationKindPicker value="parent" onChange={handleChange} disabled />);
    fireEvent.click(screen.getByTestId('relation-kind-spouse'));
    expect(handleChange).not.toHaveBeenCalled();
  });
});
