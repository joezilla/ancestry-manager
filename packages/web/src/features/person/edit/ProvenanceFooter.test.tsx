import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { ProvenanceFooter } from './ProvenanceFooter';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('ProvenanceFooter (Story 12.6)', () => {
  it('renders created date + human marker by default', () => {
    renderWith(
      <ProvenanceFooter
        created="2026-04-01T12:00:00Z"
        updated="2026-04-01T12:00:00Z"
        createdByKind="human"
      />,
    );
    expect(screen.getByText('2026-04-01')).toBeInTheDocument();
    expect(screen.getByText('human')).toBeInTheDocument();
  });

  it('shows separate updated row when created !== updated', () => {
    renderWith(
      <ProvenanceFooter
        created="2026-04-01T12:00:00Z"
        updated="2026-05-15T08:30:00Z"
        createdByKind="human"
      />,
    );
    expect(screen.getByText('2026-04-01')).toBeInTheDocument();
    expect(screen.getByText('updated 2026-05-15')).toBeInTheDocument();
  });

  it('renders the agent name when createdByKind === agent', () => {
    renderWith(
      <ProvenanceFooter
        created="2026-04-01T12:00:00Z"
        updated="2026-04-01T12:00:00Z"
        createdByKind="agent"
        createdByAgent="claude-opus-4-7"
      />,
    );
    expect(screen.getByText('claude-opus-4-7')).toBeInTheDocument();
  });
});
