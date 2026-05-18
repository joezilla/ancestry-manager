import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../theme/rootlineTheme';
import { EnrichedIdentityHeader } from './EnrichedIdentityHeader';
import { FamilyTab } from './FamilyTab';
import { HeirloomsTab } from './HeirloomsTab';
import { EvidenceTab } from './EvidenceTab';
import type { PersonFrontmatter } from './types';

/**
 * Story 12.7 AC7 — integration smoke tests for the 4 trigger-site
 * wirings. Each test mounts a tab/header component and asserts that the
 * previously-disabled "Add …" CTA is now enabled + opens its modal.
 */

function renderWith(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
}

function fakePerson(): PersonFrontmatter {
  return {
    id: 'P-FOCAL000000000000000000A',
    type: 'person',
    schema_version: 1,
    display_name: 'Otto Reppot',
    visibility: 'private',
    created: '2026-04-01T12:00:00Z',
    updated: '2026-04-01T12:00:00Z',
    conclusions: [],
    relations: [],
  };
}

beforeEach(() => {
  globalThis.fetch = vi.fn().mockImplementation((url: string) => {
    if (url.includes('/api/get_entity')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            frontmatter: {
              id: 'P-FOCAL000000000000000000A',
              type: 'person',
              schema_version: 1,
              display_name: 'Otto Reppot',
              visibility: 'private',
              created: '2026-04-01T12:00:00Z',
              updated: '2026-04-01T12:00:00Z',
              conclusions: [],
              relations: [],
            },
            body: '',
          }),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'x-request-id': '01HXSTUB000000000000000000',
            },
          },
        ),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ rows: [], total: 0 }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-request-id': '01HXSTUB000000000000000000',
        },
      }),
    );
  }) as unknown as typeof fetch;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('PersonView modal trigger wirings (Story 12.7 AC7)', () => {
  it('IdentityHeader portrait button opens PhotoUploadModal', () => {
    // EnrichedIdentityHeader uses Router context via useLineagePath. Render
    // inside a MemoryRouter via createMemoryRouter to avoid undefined hooks.
    const Wrapped = () => (
      <EnrichedIdentityHeader
        person={fakePerson()}
        isLoading={false}
        onEditProfile={() => {}}
      />
    );
    // useLineagePath uses TanStack Query, not router — should render OK.
    renderWith(<Wrapped />);
    const trigger = screen.getByTestId('identity-header-photo-trigger');
    expect(trigger).not.toBeDisabled();
    fireEvent.click(trigger);
    expect(screen.getByTestId('photo-upload-modal')).toBeInTheDocument();
  });

  it('FamilyTab "Add parent" button opens AddRelativeModal with kind=parent', async () => {
    // FamilyTab uses useNavigate from react-router.
    const { MemoryRouter } = await import('react-router');
    renderWith(
      <MemoryRouter>
        <FamilyTab person={fakePerson()} isLoading={false} />
      </MemoryRouter>,
    );
    const trigger = screen.getByTestId('family-section-parents-add');
    expect(trigger).not.toBeDisabled();
    fireEvent.click(trigger);
    expect(screen.getByTestId('add-relative-modal')).toBeInTheDocument();
    expect(screen.getByText('Add a parent')).toBeInTheDocument();
  });

  it('FamilyTab "Add spouse" opens AddRelativeModal with kind=spouse', async () => {
    const { MemoryRouter } = await import('react-router');
    renderWith(
      <MemoryRouter>
        <FamilyTab person={fakePerson()} isLoading={false} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('family-section-spouses-partners-add'));
    expect(screen.getByText('Add a spouse')).toBeInTheDocument();
  });

  it('HeirloomsTab "Add artifact" button opens ArtifactUploadModal', async () => {
    renderWith(<HeirloomsTab personId="P-FOCAL000000000000000000A" isLoading={false} />);
    await waitFor(() => {
      expect(screen.getByTestId('heirlooms-add-artifact')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('heirlooms-add-artifact'));
    expect(screen.getByTestId('artifact-upload-modal')).toBeInTheDocument();
  });

  it('EvidenceTab "Add source" button opens SourceUploadModal', () => {
    renderWith(
      <EvidenceTab
        personId="P-FOCAL000000000000000000A"
        personDisplayName="Otto Reppot"
        backlinks={[]}
        backlinksError={null}
        isLoading={false}
      />,
    );
    const trigger = screen.getByTestId('evidence-add-source');
    expect(trigger).not.toBeDisabled();
    fireEvent.click(trigger);
    expect(screen.getByTestId('source-upload-modal')).toBeInTheDocument();
  });
});
