import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { LibIcon, PanelRow } from './PanelRow';
import { AddFab, TitleBar } from './TitleBar';

describe('PanelRow (Story 35.13)', () => {
  it('a selected row is the current page; no IdCopy unless asked', () => {
    render(
      <MemoryRouter>
        <PanelRow to="/albums" selected thumb={<LibIcon name="photo_library" on />} title="All albums" sub="12 albums" testId="row" />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('row').getAttribute('aria-current')).toBe('page');
    expect(screen.queryByTestId('id-copy')).toBeNull();
  });

  it('idCopy sits beside the link, never inside it', () => {
    render(
      <MemoryRouter>
        <PanelRow to="/history?branch_name=hypo%2Freppot" selected={false} thumb={null} title="Anna's father is Karl" sub="Hypothesis" testId="row" idCopy="hypo/reppot" />
      </MemoryRouter>,
    );
    const link = screen.getByTestId('row');
    const copy = screen.getByTestId('id-copy');
    expect(copy.getAttribute('data-id')).toBe('hypo/reppot');
    expect(link.contains(copy)).toBe(false);
    expect(link.tagName).toBe('A');
  });
});

describe('TitleBar and AddFab', () => {
  const head = { phone: false, toggle: null, openList: () => undefined, listOpen: false };
  it('title, facts line with its test id, IdCopy for a record', () => {
    render(<TitleBar head={head} title="Reppot letters" idCopy="CL-01AAAAAAAAAAAAAAAAAAAAAA01" meta="3 sources" filterButton={null} metaTestId="albums-meta" />);
    expect(screen.getByRole('heading', { name: 'Reppot letters' })).toBeInTheDocument();
    expect(screen.getByTestId('albums-meta')).toHaveTextContent('3 sources');
    expect(screen.getByTestId('id-copy')).toBeInTheDocument();
  });
  it('phone: the title opens the list', () => {
    render(<TitleBar head={{ ...head, phone: true }} title="All albums" meta="" filterButton={null} titleTestId="albums-title-button" />);
    expect(screen.getByTestId('albums-title-button').getAttribute('aria-haspopup')).toBe('dialog');
  });
  it('AddFab names its action', () => {
    render(<AddFab label="Add photos" icon="upload" onClick={() => undefined} testId="fab" />);
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeInTheDocument();
  });
});
