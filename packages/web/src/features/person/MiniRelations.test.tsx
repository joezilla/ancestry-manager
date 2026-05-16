import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { MiniRelations } from './MiniRelations';

vi.mock('../source/use-person-name', () => ({
  usePersonName: (id: string | undefined) => (id ? id.replace('P-', 'name-of-') : null),
}));

function renderWith(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <ThemeProvider theme={theme}>{ui}</ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('MiniRelations', () => {
  it('shows empty-state copy when no relations exist', () => {
    renderWith(<MiniRelations relations={[]} onJumpToFamily={() => {}} />);
    expect(screen.getByText('No relations recorded yet.')).toBeInTheDocument();
  });

  it('renders top 3 relations sorted by KIND_PRIORITY (parent → spouse → child)', () => {
    renderWith(
      <MiniRelations
        relations={[
          { kind: 'sibling', other_id: 'P-SIB', surety: 'medium' },
          { kind: 'parent', other_id: 'P-PAR', surety: 'high' },
          { kind: 'child', other_id: 'P-KID', surety: 'high' },
          { kind: 'spouse', other_id: 'P-SPO', surety: 'high' },
        ]}
        onJumpToFamily={() => {}}
      />,
    );
    // Top 3 by priority: parent / spouse / child
    expect(screen.getByText('name-of-PAR')).toBeInTheDocument();
    expect(screen.getByText('name-of-SPO')).toBeInTheDocument();
    expect(screen.getByText('name-of-KID')).toBeInTheDocument();
    expect(screen.queryByText('name-of-SIB')).toBeNull();
  });

  it('fires onJumpToFamily on CTA click', () => {
    const onJump = vi.fn();
    renderWith(<MiniRelations relations={[]} onJumpToFamily={onJump} />);
    fireEvent.click(screen.getByTestId('mini-relations-cta'));
    expect(onJump).toHaveBeenCalledTimes(1);
  });
});
