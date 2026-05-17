import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { EditHeader } from './EditHeader';

function mountAtEdit(ui: React.ReactElement) {
  const router = createMemoryRouter(
    [
      { path: '/people/:id', element: <div>person view</div> },
      { path: '/people/:id/edit', element: <ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider> },
    ],
    { initialEntries: ['/people/P-X/edit'] },
  );
  return render(<RouterProvider router={router} />);
}

describe('EditHeader (Story 12.5)', () => {
  it('renders the person name + "Edit core profile" label', () => {
    mountAtEdit(
      <EditHeader personId="P-X" personName="Reppot, Otto" initials="RO" saveStatus="idle" changeCount={0} />,
    );
    expect(screen.getByText('Reppot, Otto')).toBeInTheDocument();
    expect(screen.getByText('Edit core profile')).toBeInTheDocument();
  });

  it('back button has accessible label tied to person name', () => {
    mountAtEdit(
      <EditHeader personId="P-X" personName="Otto Reppot" initials="OR" saveStatus="idle" changeCount={0} />,
    );
    expect(screen.getByLabelText('Back to Otto Reppot')).toBeInTheDocument();
  });

  it('renders a "saved" pill when saveStatus = saved', () => {
    mountAtEdit(
      <EditHeader personId="P-X" personName="X" initials="X" saveStatus="saved" changeCount={0} />,
    );
    const pill = screen.getByTestId('save-status-pill');
    expect(pill.getAttribute('data-save-status')).toBe('saved');
    expect(screen.getByText('All changes saved')).toBeInTheDocument();
  });

  it('renders a "dirty" pill with change count when saveStatus = dirty', () => {
    mountAtEdit(
      <EditHeader personId="P-X" personName="X" initials="X" saveStatus="dirty" changeCount={3} />,
    );
    const pill = screen.getByTestId('save-status-pill');
    expect(pill.getAttribute('data-save-status')).toBe('dirty');
    expect(screen.getByText('3 unsaved')).toBeInTheDocument();
  });

  it('does not render a pill when idle + no changes', () => {
    mountAtEdit(
      <EditHeader personId="P-X" personName="X" initials="X" saveStatus="idle" changeCount={0} />,
    );
    expect(screen.queryByTestId('save-status-pill')).toBeNull();
  });

  it('Story 12.6: renders the contextLabel prop in place of "Edit core profile"', () => {
    mountAtEdit(
      <EditHeader
        personId="P-X"
        personName="Otto"
        initials="OR"
        saveStatus="idle"
        changeCount={0}
        contextLabel="Edit relationships"
      />,
    );
    expect(screen.getByText('Edit relationships')).toBeInTheDocument();
    expect(screen.queryByText('Edit core profile')).toBeNull();
  });
});
