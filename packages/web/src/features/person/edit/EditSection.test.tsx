import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { EditSection } from './EditSection';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('EditSection (Story 12.5)', () => {
  it('renders title and children', () => {
    renderWith(
      <EditSection icon="person" title="How we say her name">
        <div>child content</div>
      </EditSection>,
    );
    expect(
      screen.getByRole('heading', { level: 2, name: 'How we say her name' }),
    ).toBeInTheDocument();
    expect(screen.getByText('child content')).toBeInTheDocument();
  });

  it('renders optional subtitle', () => {
    renderWith(
      <EditSection icon="person" title="Sex" subtitle="recorded + as-recorded fields">
        <div />
      </EditSection>,
    );
    expect(screen.getByText('recorded + as-recorded fields')).toBeInTheDocument();
  });

  it('renders optional action node on the right', () => {
    renderWith(
      <EditSection icon="person" title="Born" action={<button>Add</button>}>
        <div />
      </EditSection>,
    );
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });

  it('uses a stable test-id derived from the title', () => {
    renderWith(
      <EditSection icon="person" title="Born">
        <div />
      </EditSection>,
    );
    expect(screen.getByTestId('edit-section-born')).toBeInTheDocument();
  });
});
