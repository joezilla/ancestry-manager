import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { EnrichedIdentityHeader } from './EnrichedIdentityHeader';
import type { Conclusion, DateValue, PersonFrontmatter } from './types';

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

const exact = (value: string): DateValue => ({ precision: 'exact', value, surety: 'medium' });

function person(over: Partial<PersonFrontmatter> = {}): PersonFrontmatter {
  return {
    id: 'P-FOCAL',
    type: 'person',
    schema_version: 1,
    display_name: 'Margaret O’Sullivan',
    visibility: 'private',
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    conclusions: [
      {
        id: 'CO-BORN',
        fact: 'born',
        value: exact('1894-03-14'),
        surety: 'high',
        preferred: true,
      } as Conclusion,
      {
        id: 'CO-DIED',
        fact: 'died',
        value: exact('1972-11-08'),
        surety: 'high',
        preferred: true,
      } as Conclusion,
    ],
    ...over,
  };
}

describe('EnrichedIdentityHeader', () => {
  it('has a View in tree button that opens the tree on this person', () => {
    renderWith(<EnrichedIdentityHeader person={person()} isLoading={false} onEditProfile={() => {}} />);
    expect(screen.getByTestId('person-view-in-tree')).toHaveAttribute('href', '/tree/P-FOCAL');
  });

  it('renders skeleton state when isLoading=true', () => {
    renderWith(
      <EnrichedIdentityHeader person={undefined} isLoading={true} onEditProfile={() => {}} />,
    );
    // No name, no Edit profile button should render in skeleton state.
    expect(screen.queryByRole('button', { name: /edit profile/i })).toBeNull();
  });

  it('renders the display name with surname italicized in primary-30', () => {
    renderWith(
      <EnrichedIdentityHeader
        person={person()}
        isLoading={false}
        onEditProfile={() => {}}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/margaret/i)).toBeInTheDocument();
    // Surname is rendered as <em>; assert by element role.
    expect(screen.getByText('O’Sullivan').tagName.toLowerCase()).toBe('em');
  });

  // Story 12.1 P4 (review): lock in the comma-form fix that was missing
  // before review. "Reppot, Otto" must italicize "Reppot" (the surname,
  // left of the comma), NOT "Otto" as the prior whitespace-only split did.
  // Story 12.1 P-DATA1+DATA2 (post-review): real canonical-store data
  // (1,804/1,804 person files) uses `fact: 'birth' / 'death'` and a
  // `value: { date, place_ref, place_text }` shape — NOT the schema
  // doc's `born/died` + structured DateValue. The new layout silently
  // dropped BORN/DIED renders for all real persons; these tests lock
  // in the fix.
  it('renders BORN/DIED from GEDCOM-shape data (fact: birth/death + value: {date,...})', () => {
    const p = person({
      conclusions: [
        {
          id: 'CO-G1',
          fact: 'birth',
          value: { date: '13 Aug 1872', place_ref: 'PL-X', place_text: 'Danzig' },
          surety: 'medium',
          preferred: true,
        } as unknown as Conclusion,
        {
          id: 'CO-G2',
          fact: 'death',
          value: { date: '13 Jan 1951', place_ref: 'PL-Y' },
          surety: 'medium',
          preferred: true,
        } as unknown as Conclusion,
      ],
    });
    renderWith(
      <EnrichedIdentityHeader person={p} isLoading={false} onEditProfile={() => {}} />,
    );
    expect(screen.getByText(/born/i)).toBeInTheDocument();
    expect(screen.getByText(/died/i)).toBeInTheDocument();
    expect(screen.getByText('13 Aug 1872')).toBeInTheDocument();
    expect(screen.getByText('13 Jan 1951')).toBeInTheDocument();
    expect(screen.getByText(/age 78/)).toBeInTheDocument();
  });

  it('parses "Last, First" form so the surname (not the given) is italicized', () => {
    const p = person({ display_name: 'Reppot, Otto' });
    renderWith(
      <EnrichedIdentityHeader person={p} isLoading={false} onEditProfile={() => {}} />,
    );
    const surnameEl = screen.getByText('Reppot');
    expect(surnameEl.tagName.toLowerCase()).toBe('em');
    // The given "Otto" should appear OUTSIDE the <em>.
    const otto = screen.getByText('Otto');
    expect(otto.tagName.toLowerCase()).not.toBe('em');
  });

  it('renders BORN and DIED labels in the vitals strip', () => {
    renderWith(
      <EnrichedIdentityHeader
        person={person()}
        isLoading={false}
        onEditProfile={() => {}}
      />,
    );
    expect(screen.getByText(/born/i)).toBeInTheDocument();
    expect(screen.getByText(/died/i)).toBeInTheDocument();
    expect(screen.getByText('14 Mar 1894')).toBeInTheDocument();
    expect(screen.getByText('8 Nov 1972')).toBeInTheDocument();
    expect(screen.getByText(/age 78/)).toBeInTheDocument();
  });

  it('says Living with the age when there is a birth but no death record', () => {
    const p = person({
      conclusions: [
        {
          id: 'CO-BORN',
          fact: 'born',
          value: exact('1990-01-01'),
          surety: 'high',
          preferred: true,
        } as Conclusion,
      ],
    });
    renderWith(
      <EnrichedIdentityHeader person={p} isLoading={false} onEditProfile={() => {}} />,
    );
    expect(screen.getByTestId('vitals-living')).toHaveTextContent('Living');
    expect(screen.getByTestId('vitals-strip')).toHaveTextContent(/age \d+/);
    expect(screen.getByTestId('vitals-strip')).not.toHaveTextContent(/Died/i);
  });

  it('does not call someone born over 110 years ago with no death record living', () => {
    const p = person({
      conclusions: [{ id: 'CO-BORN', fact: 'born', value: exact('1817-10-18'), surety: 'high', preferred: true } as Conclusion],
    });
    renderWith(<EnrichedIdentityHeader person={p} isLoading={false} onEditProfile={() => {}} />);
    expect(screen.queryByTestId('vitals-living')).toBeNull();
  });

  it('fires onEditProfile when the Edit profile button is clicked', () => {
    const onEdit = vi.fn();
    renderWith(
      <EnrichedIdentityHeader
        person={person()}
        isLoading={false}
        onEditProfile={onEdit}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /edit profile/i }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  // Story 12.7 — camera button now ENABLED + opens PhotoUploadModal.
  it('renders the camera-icon ENABLED (Story 12.7 wired the PhotoUploadModal trigger)', () => {
    renderWith(
      <EnrichedIdentityHeader
        person={person()}
        isLoading={false}
        onEditProfile={() => {}}
      />,
    );
    const cam = screen.getByRole('button', { name: /upload portrait photo/i });
    expect(cam).not.toBeDisabled();
  });

  // Story 12.7 portrait-fix — renders the uploaded portrait when
  // `portrait_attachment_id` is set.
  it('portrait-fix: renders the Avatar with src from portrait_attachment_id', () => {
    renderWith(
      <EnrichedIdentityHeader
        person={person({ portrait_attachment_id: '01HX2YZ3AB04-otto.jpg' })}
        isLoading={false}
        onEditProfile={() => {}}
      />,
    );
    const portrait = screen.getByTestId('identity-header-portrait');
    const img = portrait.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toContain('/api/attachment?path=');
    expect(img!.getAttribute('src')).toContain(
      encodeURIComponent('attachments/img/01HX2YZ3AB04-otto.jpg'),
    );
  });

  it('Story 26.4b: without a legacy filename, the role-portrait gallery entry is shown by id; the legacy filename wins when both exist', () => {
    const AT = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    const { unmount } = renderWith(
      <EnrichedIdentityHeader
        person={person({ attachments: [{ attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Y', role: 'other' }, { attachment_id: AT, role: 'portrait' }] })}
        isLoading={false}
        onEditProfile={() => {}}
      />,
    );
    expect(screen.getByTestId('identity-header-portrait').querySelector('img')!.getAttribute('src')).toBe(`/api/serve_attachment/${AT}`);
    unmount();
    renderWith(
      <EnrichedIdentityHeader
        person={person({ portrait_attachment_id: '01HX2YZ3AB04-otto.jpg', attachments: [{ attachment_id: AT, role: 'portrait' }] })}
        isLoading={false}
        onEditProfile={() => {}}
      />,
    );
    expect(screen.getByTestId('identity-header-portrait').querySelector('img')!.getAttribute('src')).toContain('/api/attachment?path=');
  });

  it('portrait-fix: falls back to initials when portrait_attachment_id is unset', () => {
    renderWith(
      <EnrichedIdentityHeader
        person={person({ display_name: 'Otto Reppot' })}
        isLoading={false}
        onEditProfile={() => {}}
      />,
    );
    const portrait = screen.getByTestId('identity-header-portrait');
    expect(portrait.querySelector('img')).toBeNull();
    // Initials "OR" render as the Avatar's child text content.
    expect(portrait.textContent).toContain('OR');
  });
});
