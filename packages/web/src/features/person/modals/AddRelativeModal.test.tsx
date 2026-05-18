import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { AddRelativeModal } from './AddRelativeModal';

function renderWith(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
}

function stagedResponse() {
  return new Response(
    JSON.stringify({ request_id: '01HXSTUB000000000000000000', status: 'staged' }),
    {
      status: 202,
      headers: {
        'content-type': 'application/json',
        'x-request-id': '01HXSTUB000000000000000000',
      },
    },
  );
}

function createdPersonResponse(personId: string) {
  return new Response(
    JSON.stringify({ person_id: personId, status: 'created' }),
    {
      status: 201,
      headers: {
        'content-type': 'application/json',
        'x-request-id': '01HXSTUB000000000000000000',
      },
    },
  );
}

describe('AddRelativeModal (Story 12.7 AC4 + AC12 + AC15)', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/create_person')) {
        return Promise.resolve(createdPersonResponse('P-01NEWNEWNEWNEWNEWNEWNEW'));
      }
      if (url.includes('/api/update_person_relations')) {
        return Promise.resolve(stagedResponse());
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders header per kind (parent header for kind=parent)', () => {
    renderWith(
      <AddRelativeModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        focalPersonName="Otto Reppot"
        kind="parent"
      />,
    );
    expect(screen.getByTestId('add-relative-modal')).toBeInTheDocument();
    expect(screen.getByText('Add a parent')).toBeInTheDocument();
    // Default mode = existing → PersonPicker rendered.
    expect(screen.getByTestId('add-relative-mode-existing').getAttribute('data-active')).toBe('true');
  });

  it('mode toggle switches between existing and new form', () => {
    renderWith(
      <AddRelativeModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        kind="sibling"
      />,
    );
    fireEvent.click(screen.getByTestId('add-relative-mode-new'));
    expect(screen.getByTestId('add-relative-mode-new').getAttribute('data-active')).toBe('true');
    expect(screen.getByTestId('add-relative-new-form')).toBeInTheDocument();
    // "Create & link" button label in new mode.
    expect(screen.getByText('Create & link')).toBeInTheDocument();
  });

  it('Save is disabled in existing mode until a person is selected', () => {
    renderWith(
      <AddRelativeModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        kind="parent"
      />,
    );
    expect(screen.getByTestId('add-relative-save')).toBeDisabled();
  });

  it('Save is disabled in new mode until given name is non-empty', () => {
    renderWith(
      <AddRelativeModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        kind="parent"
      />,
    );
    fireEvent.click(screen.getByTestId('add-relative-mode-new'));
    expect(screen.getByTestId('add-relative-save')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Given name(s) *'), {
      target: { value: 'Patrick' },
    });
    expect(screen.getByTestId('add-relative-save')).not.toBeDisabled();
  });

  it('AC12: "Create new" Save fires createPerson then updatePersonRelations in sequence', async () => {
    const handleClose = vi.fn();
    renderWith(
      <AddRelativeModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
        kind="parent"
      />,
    );
    fireEvent.click(screen.getByTestId('add-relative-mode-new'));
    fireEvent.change(screen.getByLabelText('Given name(s) *'), {
      target: { value: 'Patrick' },
    });
    fireEvent.change(screen.getByLabelText('Surname at birth'), {
      target: { value: 'Walsh' },
    });
    fireEvent.click(screen.getByTestId('add-relative-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = fetchMock.mock.calls.map((c) => c[0] as string);
    expect(calls.some((u) => u.includes('/api/create_person'))).toBe(true);
    expect(calls.some((u) => u.includes('/api/update_person_relations'))).toBe(true);
    // Verify direct_execute: true was sent on create_person.
    const createCall = fetchMock.mock.calls.find((c) =>
      (c[0] as string).includes('/api/create_person'),
    );
    const body = JSON.parse(createCall![1]!.body as string);
    expect(body.direct_execute).toBe(true);
  });

  // Review patch (HIGH-AC15): RelationKindPicker locked-to-section.
  it('AC15: RelationKindPicker renders when lockedTo has >1 kind (Spouses & partners)', () => {
    renderWith(
      <AddRelativeModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        kind="spouse"
        lockedTo={['spouse', 'partner']}
      />,
    );
    expect(screen.getByTestId('relation-kind-picker')).toBeInTheDocument();
    // The 'partner' kind should be interactive (not locked out).
    expect(screen.getByTestId('relation-kind-partner').getAttribute('data-locked')).toBeNull();
    // 'parent' should be locked out (outside the spouse/partner subset).
    expect(screen.getByTestId('relation-kind-parent').getAttribute('data-locked')).toBe('true');
  });

  it('AC15: RelationKindPicker HIDDEN for single-kind locks (Parents section)', () => {
    renderWith(
      <AddRelativeModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        kind="parent"
        lockedTo={['parent']}
      />,
    );
    expect(screen.queryByTestId('relation-kind-picker')).toBeNull();
  });

  it('AC15: Extended section lockedTo=4-kinds renders the picker with all 4 unlocked', () => {
    renderWith(
      <AddRelativeModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        kind="guardian"
        lockedTo={['guardian', 'ward', 'godparent', 'godchild']}
      />,
    );
    expect(screen.getByTestId('relation-kind-picker')).toBeInTheDocument();
    for (const k of ['guardian', 'ward', 'godparent', 'godchild']) {
      expect(screen.getByTestId(`relation-kind-${k}`).getAttribute('data-locked')).toBeNull();
    }
  });

  // Review patch (HIGH-P6): AC12 explicit round-trip check.
  it('AC12: Save chains createPerson → updatePersonRelations with the returned person_id as other_id', async () => {
    const handleClose = vi.fn();
    renderWith(
      <AddRelativeModal
        open
        onClose={handleClose}
        focalPersonId="P-FOCAL000000000000000000A"
        kind="parent"
      />,
    );
    fireEvent.click(screen.getByTestId('add-relative-mode-new'));
    fireEvent.change(screen.getByLabelText('Given name(s) *'), {
      target: { value: 'Patrick' },
    });
    fireEvent.click(screen.getByTestId('add-relative-save'));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const updateCall = fetchMock.mock.calls.find((c) =>
      (c[0] as string).includes('/api/update_person_relations'),
    );
    expect(updateCall).toBeDefined();
    const body = JSON.parse(updateCall![1]!.body as string);
    // Mock returns 'P-01NEWNEWNEWNEWNEWNEWNEW' for createPerson.
    expect(body.other_id).toBe('P-01NEWNEWNEWNEWNEWNEWNEW');
  });

  // Review patch (MED-P6): use ProblemDetailsDisplay (was raw string).
  it('AC13: server error surfaces via ProblemDetailsDisplay', async () => {
    globalThis.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            type: 'https://ancestry-manager.dev/errors/validation',
            title: 'validation',
            status: 400,
            detail: 'display_name must be ≤255 chars',
          }),
          {
            status: 400,
            headers: {
              'content-type': 'application/problem+json',
              'x-request-id': '01HXFAIL0000000000000000000',
            },
          },
        ),
      ),
    ) as unknown as typeof fetch;
    renderWith(
      <AddRelativeModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        kind="parent"
      />,
    );
    fireEvent.click(screen.getByTestId('add-relative-mode-new'));
    fireEvent.change(screen.getByLabelText('Given name(s) *'), {
      target: { value: 'Patrick' },
    });
    fireEvent.click(screen.getByTestId('add-relative-save'));
    await waitFor(() => {
      expect(screen.getByTestId('add-relative-submit-error')).toBeInTheDocument();
    });
    // The presence of an `alert` role inside the submit-error container
    // confirms ProblemDetailsDisplay rendered (Alert component), versus
    // the pre-patch bare string fallback. Body shape varies based on
    // how the api client wraps the response — the key invariant is the
    // structured Alert renderer.
    const container = screen.getByTestId('add-relative-submit-error');
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('AC15: sex picker defaults to "unknown" + clicking another tile updates', () => {
    renderWith(
      <AddRelativeModal
        open
        onClose={() => {}}
        focalPersonId="P-FOCAL000000000000000000A"
        kind="parent"
      />,
    );
    fireEvent.click(screen.getByTestId('add-relative-mode-new'));
    expect(
      screen.getByTestId('add-relative-sex-unknown').getAttribute('data-active'),
    ).toBe('true');
    fireEvent.click(screen.getByTestId('add-relative-sex-female'));
    expect(
      screen.getByTestId('add-relative-sex-female').getAttribute('data-active'),
    ).toBe('true');
    expect(
      screen.getByTestId('add-relative-sex-unknown').getAttribute('data-active'),
    ).toBeNull();
  });
});
