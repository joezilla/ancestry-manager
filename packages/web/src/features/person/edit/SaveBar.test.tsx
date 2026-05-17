import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { SaveBar } from './SaveBar';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('SaveBar (Story 12.5)', () => {
  it('renders 0 changes copy when changeCount is 0', () => {
    renderWith(
      <SaveBar
        changeCount={0}
        saveStatus="idle"
        personName="Otto"
        onPreview={() => {}}
        onDiscard={() => {}}
        onSave={() => {}}
      />,
    );
    expect(screen.getByText('No pending changes')).toBeInTheDocument();
    expect(screen.getByTestId('save-bar-save')).toBeDisabled();
  });

  it('renders pending changes copy + enables Save when changeCount > 0', () => {
    renderWith(
      <SaveBar
        changeCount={3}
        saveStatus="dirty"
        personName="Otto"
        onPreview={() => {}}
        onDiscard={() => {}}
        onSave={() => {}}
      />,
    );
    expect(screen.getByText(/3 pending changes/)).toBeInTheDocument();
    expect(screen.getByTestId('save-bar-save')).not.toBeDisabled();
  });

  it('singular "change" for changeCount === 1', () => {
    renderWith(
      <SaveBar
        changeCount={1}
        saveStatus="dirty"
        personName="Otto"
        onPreview={() => {}}
        onDiscard={() => {}}
        onSave={() => {}}
      />,
    );
    expect(screen.getByText(/1 pending change ·/)).toBeInTheDocument();
  });

  it('clicking Save fires onSave', () => {
    const handleSave = vi.fn();
    renderWith(
      <SaveBar
        changeCount={1}
        saveStatus="dirty"
        personName="Otto"
        onPreview={() => {}}
        onDiscard={() => {}}
        onSave={handleSave}
      />,
    );
    fireEvent.click(screen.getByTestId('save-bar-save'));
    expect(handleSave).toHaveBeenCalledTimes(1);
  });

  it('clicking Preview and Discard fire their respective handlers', () => {
    const handlePreview = vi.fn();
    const handleDiscard = vi.fn();
    renderWith(
      <SaveBar
        changeCount={1}
        saveStatus="dirty"
        personName="Otto"
        onPreview={handlePreview}
        onDiscard={handleDiscard}
        onSave={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('save-bar-preview'));
    fireEvent.click(screen.getByTestId('save-bar-discard'));
    expect(handlePreview).toHaveBeenCalledTimes(1);
    expect(handleDiscard).toHaveBeenCalledTimes(1);
  });

  it('disables all buttons + shows "Saving…" while saveStatus = saving', () => {
    renderWith(
      <SaveBar
        changeCount={2}
        saveStatus="saving"
        personName="Otto"
        onPreview={() => {}}
        onDiscard={() => {}}
        onSave={() => {}}
      />,
    );
    expect(screen.getByText('Saving…')).toBeInTheDocument();
    expect(screen.getByTestId('save-bar-save')).toBeDisabled();
    expect(screen.getByTestId('save-bar-preview')).toBeDisabled();
    expect(screen.getByTestId('save-bar-discard')).toBeDisabled();
  });
});
