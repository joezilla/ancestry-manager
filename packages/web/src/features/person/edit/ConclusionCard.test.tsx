import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { ConclusionCard } from './ConclusionCard';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

function basicProps(overrides: Partial<React.ComponentProps<typeof ConclusionCard>> = {}) {
  return {
    conclusionId: 'CO-01HX5K3J9P0E2VKQ8M2NWNZA0X',
    label: 'BORN',
    surety: 'medium' as const,
    preferred: false,
    reasoning: '',
    isOnlyForFact: false,
    onSuretyChange: () => {},
    onPreferredChange: () => {},
    onReasoningChange: () => {},
    onDelete: () => {},
    children: <div>body content</div>,
    ...overrides,
  };
}

describe('ConclusionCard (Story 12.5)', () => {
  it('renders the label + the fact\'s ID behind the copy control + body children', () => {
    renderWith(<ConclusionCard {...basicProps()} />);
    expect(screen.getByText('BORN')).toBeInTheDocument();
    // Rootline 2.0 (docs/ui/ui-rules.md §3): the ID is behind the tag icon, not printed.
    expect(screen.getByRole('button', { name: /^Copy ID CO-01HX5K3J9P0E2/ })).toBeInTheDocument();
    expect(screen.queryByText(/CO-01HX5K3J9P0E2/)).toBeNull();
    expect(screen.getByText('body content')).toBeInTheDocument();
  });

  it('renders the preferred toggle button (unfilled when not preferred)', () => {
    renderWith(<ConclusionCard {...basicProps()} />);
    expect(
      screen.getByLabelText('mark as preferred'),
    ).toBeInTheDocument();
  });

  it('clicking the preferred toggle fires onPreferredChange with the inverted bool', () => {
    const handleChange = vi.fn();
    renderWith(<ConclusionCard {...basicProps({ onPreferredChange: handleChange })} />);
    fireEvent.click(screen.getByLabelText('mark as preferred'));
    expect(handleChange).toHaveBeenCalledWith(true);
  });

  it('hides the delete button when isOnlyForFact is true', () => {
    renderWith(<ConclusionCard {...basicProps({ isOnlyForFact: true })} />);
    expect(screen.queryByLabelText('delete conclusion')).toBeNull();
  });

  it('shows the delete button + fires onDelete when isOnlyForFact is false', () => {
    const handleDelete = vi.fn();
    renderWith(<ConclusionCard {...basicProps({ onDelete: handleDelete })} />);
    fireEvent.click(screen.getByLabelText('delete conclusion'));
    expect(handleDelete).toHaveBeenCalledTimes(1);
  });

  it('renders a "draft" label when isDraft is true', () => {
    renderWith(<ConclusionCard {...basicProps({ isDraft: true })} />);
    expect(screen.getByText('draft')).toBeInTheDocument();
  });

  it('shows the read-only hint when fieldsReadOnly + not a draft', () => {
    renderWith(<ConclusionCard {...basicProps({ fieldsReadOnly: true })} />);
    expect(screen.getByText(/Add.*competing interpretation/i)).toBeInTheDocument();
  });

  it('does NOT show the read-only hint when isDraft', () => {
    renderWith(<ConclusionCard {...basicProps({ fieldsReadOnly: true, isDraft: true })} />);
    expect(screen.queryByText(/competing interpretation/i)).toBeNull();
  });

  it('reasoning textarea is editable and fires onReasoningChange', () => {
    const handleReasoning = vi.fn();
    renderWith(<ConclusionCard {...basicProps({ onReasoningChange: handleReasoning })} />);
    const textarea = screen.getByLabelText(/reasoning for CO-/);
    fireEvent.change(textarea, { target: { value: 'Updated reasoning text' } });
    expect(handleReasoning).toHaveBeenCalledWith('Updated reasoning text');
  });

  it('SuretyControl is disabled when fieldsReadOnly + not a draft', () => {
    renderWith(<ConclusionCard {...basicProps({ fieldsReadOnly: true })} />);
    const slider = screen.getByRole('slider');
    expect(slider.getAttribute('aria-disabled')).toBe('true');
  });
});
