import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { SaveSmartGroupButton } from './SaveSmartGroupButton';

function renderButton(query: string): ReactNode {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ThemeProvider theme={theme}>
          <SaveSmartGroupButton query={query} />
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SaveSmartGroupButton (Story 8.2)', () => {
  it('is disabled when the query is empty/whitespace', () => {
    renderButton('   ');
    const btn = screen.getByRole('button', { name: /save as smart group/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it('opens the Save dialog on click when a query is present', () => {
    renderButton('Reppot AND Cologne');
    const btn = screen.getByRole('button', { name: /save as smart group/i });
    fireEvent.click(btn);
    // The dialog title appears.
    expect(screen.getByRole('heading', { name: /save as smart group/i })).toBeDefined();
  });

  it('does NOT open the dialog when disabled', () => {
    renderButton('');
    const btn = screen.getByRole('button', { name: /save as smart group/i }) as HTMLButtonElement;
    fireEvent.click(btn);
    // No dialog opens — disabled button absorbs the click.
    expect(screen.queryByRole('heading', { name: /save as smart group/i })).toBeNull();
  });
});
