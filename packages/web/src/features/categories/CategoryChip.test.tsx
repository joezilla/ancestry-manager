import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { CategoryChip } from './CategoryChip';

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

function renderChip(tag: string) {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <CategoryChip tag={tag} />
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe('CategoryChip (Story 8.3)', () => {
  it('strips the `category:` prefix from the label', () => {
    renderChip('category:family/reppot');
    expect(screen.getByText('family/reppot')).toBeDefined();
    expect(screen.queryByText('category:family/reppot')).toBeNull();
  });

  it('navigates to the encoded category route on click', () => {
    mockNavigate.mockReset();
    renderChip('category:family/reppot');
    fireEvent.click(screen.getByText('family/reppot'));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/categories/category%3Afamily%2Freppot',
    );
  });

  it('falls back to the raw tag when prefix is absent', () => {
    renderChip('plain-tag');
    expect(screen.getByText('plain-tag')).toBeDefined();
  });
});
