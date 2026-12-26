import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { useSession } from '../../auth/session-store';
import type { Role } from '../../api/auth';
import { NotesTab } from './NotesTab';
import { FactsTab } from './FactsTab';
import { FamilyTab } from './FamilyTab';
import { PersonTagsEditor } from './PersonTagsEditor';
import type { PersonFrontmatter } from './types';

/**
 * Story 27.7 — in auth mode a viewer sees the person page without the
 * controls that change data; owners and editors see them.
 */

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getPersonById: vi.fn(), createNote: vi.fn(), updatePersonMetadata: vi.fn() };
});
vi.mock('../../api/categories', () => ({
  listCategories: vi.fn(async () => ({ data: { rows: [] } })),
}));

function signIn(role: Role) {
  useSession.setState({
    mode: 'auth',
    user: { id: 'U-1', username: 'u', display_name: 'U', role, must_change_password: false },
    csrfToken: 'c',
    setupRequired: false,
    loggedOut: false,
    loggedOutByUser: false,
  });
}

afterEach(() => {
  useSession.setState({
    mode: 'unknown',
    user: null,
    csrfToken: null,
    setupRequired: false,
    loggedOut: false,
    loggedOutByUser: false,
  });
});

function renderWith(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } } });
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <QueryClientProvider client={qc}>{ui}</QueryClientProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

function person(): PersonFrontmatter {
  return {
    id: 'P-01HXFOCAL000000000000000A',
    type: 'person',
    schema_version: 1,
    display_name: 'Test',
    visibility: 'private',
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    relations: [],
    conclusions: [],
  };
}

function renderPersonPieces() {
  const p = person();
  return renderWith(
    <>
      <PersonTagsEditor personId={p.id} tags={['emigrant']} />
      <FactsTab person={p} isLoading={false} />
      <NotesTab person={p} body={"## Note (2026-01-15T00:00:00Z, human)\n\nA note."} isLoading={false} />
      <FamilyTab person={p} isLoading={false} />
    </>,
  );
}

describe('person page write controls by role (Story 27.7)', () => {
  it('a viewer sees the content but none of the write controls', () => {
    signIn('viewer');
    renderPersonPieces();
    // Read-only content still shows.
    expect(screen.getByText('A note.')).toBeInTheDocument();
    expect(screen.getByTestId('tag-count-pill')).toHaveTextContent('1 tag');
    expect(screen.getByTestId('family-tab-open-in-tree')).toBeInTheDocument();
    // Write controls are hidden, not disabled.
    expect(screen.queryByTestId('notes-tab-add-button')).toBeNull();
    expect(screen.queryByTestId('facts-tab-add-button')).toBeNull();
    expect(screen.queryByTestId('family-tab-edit-relationships')).toBeNull();
    expect(screen.queryByTestId('family-section-parents-add')).toBeNull();
    expect(screen.getByTestId('tag-count-pill').tagName).not.toBe('BUTTON');
  });

  it.each(['editor', 'owner'] as const)('an %s sees the write controls', (role) => {
    signIn(role);
    renderPersonPieces();
    expect(screen.getByTestId('notes-tab-add-button')).toBeInTheDocument();
    expect(screen.getByTestId('facts-tab-add-button')).toBeInTheDocument();
    expect(screen.getByTestId('family-tab-edit-relationships')).toBeInTheDocument();
    expect(screen.getByTestId('family-section-parents-add')).toBeInTheDocument();
    expect(screen.getByTestId('tag-count-pill').tagName).toBe('BUTTON');
  });

  it('local mode (no session) shows everything', () => {
    renderPersonPieces();
    expect(screen.getByTestId('notes-tab-add-button')).toBeInTheDocument();
    expect(screen.getByTestId('family-tab-edit-relationships')).toBeInTheDocument();
  });
});
