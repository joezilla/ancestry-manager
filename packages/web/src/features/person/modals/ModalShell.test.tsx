import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { ModalShell } from './ModalShell';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('ModalShell (Story 12.7 AC5)', () => {
  it('renders overline + title + subtitle + body + footer when open', () => {
    renderWith(
      <ModalShell
        open
        onClose={() => {}}
        overline="Portrait"
        title="Add a photo"
        subtitle="Subtitle goes here."
        footer={<button type="button">Cancel</button>}
      >
        <div data-testid="body">body content</div>
      </ModalShell>,
    );
    expect(screen.getByText('Portrait')).toBeInTheDocument();
    expect(screen.getByText('Add a photo')).toBeInTheDocument();
    expect(screen.getByText('Subtitle goes here.')).toBeInTheDocument();
    expect(screen.getByTestId('body')).toBeInTheDocument();
    expect(screen.getByText('Cancel')).toBeInTheDocument();
  });

  it('does NOT render when open=false', () => {
    renderWith(
      <ModalShell
        open={false}
        onClose={() => {}}
        overline="X"
        title="Hidden"
        footer={null}
      >
        <div data-testid="hidden-body">should not appear</div>
      </ModalShell>,
    );
    expect(screen.queryByTestId('hidden-body')).toBeNull();
  });

  it('fires onClose when the X button is clicked', () => {
    const handleClose = vi.fn();
    renderWith(
      <ModalShell
        open
        onClose={handleClose}
        overline="X"
        title="Test"
        footer={null}
      >
        <div>body</div>
      </ModalShell>,
    );
    fireEvent.click(screen.getByTestId('modal-shell-close'));
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('fires onClose when Escape is pressed (MUI Dialog default)', () => {
    const handleClose = vi.fn();
    renderWith(
      <ModalShell
        open
        onClose={handleClose}
        overline="X"
        title="Test"
        footer={null}
      >
        <div>body</div>
      </ModalShell>,
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' });
    expect(handleClose).toHaveBeenCalled();
  });
});
