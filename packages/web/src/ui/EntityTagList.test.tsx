import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { rootlineTheme as theme } from '../theme/rootlineTheme';
import { EntityTagList } from './EntityTagList';

function renderTagList(tags: string[]) {
  render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <EntityTagList tags={tags} />
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe('EntityTagList (Story 8.3)', () => {
  it('renders the em-dash fallback when tags is empty', () => {
    renderTagList([]);
    expect(screen.getByText('—')).toBeDefined();
  });

  it('renders a CategoryChip for category: tags (label is prefix-stripped)', () => {
    renderTagList(['category:family/reppot']);
    expect(screen.getByText('family/reppot')).toBeDefined();
  });

  it('renders both category and plain tags side by side', () => {
    renderTagList(['category:war-veteran', 'plain-tag']);
    expect(screen.getByText('war-veteran')).toBeDefined();
    expect(screen.getByText('plain-tag')).toBeDefined();
  });
});
