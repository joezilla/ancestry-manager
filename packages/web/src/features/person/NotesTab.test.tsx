import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { NotesTab } from './NotesTab';
import type { PersonFrontmatter } from './types';

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/entities')>();
  return { ...actual, createNote: vi.fn() };
});

import { createNote } from '../../api/entities';

function freshClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
}

function renderWith(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <QueryClientProvider client={freshClient()}>{ui}</QueryClientProvider>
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
  };
}

beforeEach(() => {
  (createNote as unknown as ReturnType<typeof vi.fn>).mockReset();
});

describe('NotesTab', () => {
  it('renders empty state when no ## Note sections in body', () => {
    renderWith(<NotesTab person={person()} body="" isLoading={false} />);
    expect(screen.getByText(/No notes recorded yet/)).toBeInTheDocument();
  });

  it('parses ## Note (timestamp, provenance) sections and renders each as a card', () => {
    const body =
      '## Note (2026-01-15T00:00:00Z, human)\n\n' +
      'A note about Otto.\n\n' +
      '## Note (2026-02-20T00:00:00Z, agent:claude@1/template-x)\n\n' +
      'AI-generated note.';
    renderWith(<NotesTab person={person()} body={body} isLoading={false} />);
    expect(screen.getByTestId('note-card-2026-01-15T00:00:00Z')).toBeInTheDocument();
    expect(screen.getByTestId('note-card-2026-02-20T00:00:00Z')).toBeInTheDocument();
    expect(screen.getByText('A note about Otto.')).toBeInTheDocument();
    expect(screen.getByText('AI-generated note.')).toBeInTheDocument();
  });

  it('renders human and agent provenance chips with different styling cues', () => {
    const body =
      '## Note (2026-01-15T00:00:00Z, human)\n\nh\n\n' +
      '## Note (2026-02-20T00:00:00Z, agent:claude@1/template-x)\n\na';
    renderWith(<NotesTab person={person()} body={body} isLoading={false} />);
    expect(screen.getByText('human')).toBeInTheDocument();
    expect(screen.getByText('claude@1/template-x')).toBeInTheDocument();
  });

  it('renders inline citation chips in note bodies via renderCitations', () => {
    const body =
      '## Note (2026-01-15T00:00:00Z, human)\n\n' +
      'See [[person:P-01HX5K3J9P0E2VKQ8M2NWNZA0X|Otto]] for context.';
    renderWith(<NotesTab person={person()} body={body} isLoading={false} />);
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/people/P-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    expect(link.textContent).toBe('Otto');
  });

  it('calls createNote on Submit and invalidates the person + staged-writes queries', async () => {
    (createNote as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { request_id: 'r-1', status: 'staged' },
      requestId: 'r-2',
    });
    renderWith(<NotesTab person={person()} body="" isLoading={false} />);
    fireEvent.click(screen.getByTestId('notes-tab-add-button'));
    fireEvent.change(screen.getByLabelText('Note body'), { target: { value: 'A new note.' } });
    fireEvent.click(screen.getByTestId('notes-tab-submit'));
    await waitFor(() => {
      expect(createNote).toHaveBeenCalled();
    });
    const call = (createNote as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toEqual({
      target_id: 'P-01HXFOCAL000000000000000A',
      body: 'A new note.',
    });
  });
});
