import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import {
  RelationEditCard,
  type RelationCardState,
} from './RelationEditCard';

function renderWith(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
}

// Review patch (LOW-P31): mount fetch mock in beforeEach (not at
// describe-body top level) so each test gets a fresh `new Response`
// instance — Response bodies are single-use streams. Also clean up
// in afterEach.
beforeEach(() => {
  globalThis.fetch = vi.fn().mockImplementation(() =>
    Promise.resolve(
      new Response('{}', {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-request-id': '01HXSTUB000000000000000000',
        },
      }),
    ),
  ) as unknown as typeof fetch;
});
afterEach(() => {
  vi.restoreAllMocks();
});

function existingCard(overrides: Partial<RelationCardState> = {}): RelationCardState {
  return {
    kind: 'existing',
    relationIndex: 0,
    originalKind: 'parent',
    originalOtherId: 'P-01HX5K3J9P0E2VKQ8M2NWNZA01',
    current: {
      kind: 'parent',
      other_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA01',
      surety: 'high',
      qualifiers: {},
      reasoning: '',
      pedigree: 'birth',
      evidence_refs: [],
      autoMirror: true,
    },
    isAiStaged: false,
    ...overrides,
  } as RelationCardState;
}

function draftCard(overrides: Partial<RelationCardState> = {}): RelationCardState {
  return {
    kind: 'draft',
    draftId: 'd1',
    current: {
      kind: 'spouse',
      other_id: null,
      surety: 'medium',
      qualifiers: {},
      reasoning: '',
      pedigree: 'birth',
      evidence_refs: [],
      autoMirror: true,
    },
    ...overrides,
  } as RelationCardState;
}

describe('RelationEditCard (Story 12.6 AC3)', () => {
  it('renders an existing relation with surety-tinted edge + locked PersonPicker', () => {
    renderWith(
      <RelationEditCard
        state={existingCard()}
        focalPersonId="P-FOCAL"
        kindLockedTo={['parent']}
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    // Existing-card PersonPicker is bound (read-only pill).
    expect(screen.getByTestId('person-picker-bound')).toBeInTheDocument();
    // Change button hidden when disabled.
    expect(screen.queryByTestId('person-picker-change')).toBeNull();
  });

  it('renders a draft relation with empty PersonPicker', () => {
    renderWith(
      <RelationEditCard
        state={draftCard()}
        focalPersonId="P-FOCAL"
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.getByTestId('person-picker-search')).toBeInTheDocument();
  });

  it('fires onChange when reasoning is typed', () => {
    const handleChange = vi.fn();
    renderWith(
      <RelationEditCard
        state={draftCard()}
        focalPersonId="P-FOCAL"
        onChange={handleChange}
        onDelete={() => {}}
      />,
    );
    const reasoning = screen.getByTestId('relation-edit-card-draft-d1-reasoning');
    fireEvent.change(reasoning, { target: { value: 'shared marriage cert.' } });
    expect(handleChange).toHaveBeenCalled();
    const next = handleChange.mock.calls[0]?.[0] as RelationCardState;
    expect(next.current.reasoning).toBe('shared marriage cert.');
  });

  it('renders AI-staged pill + gradient when isAiStaged is true', () => {
    renderWith(
      <RelationEditCard
        state={existingCard({ isAiStaged: true } as Partial<RelationCardState>)}
        focalPersonId="P-FOCAL"
        kindLockedTo={['parent']}
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.getByTestId('relation-edit-card-ai-staged-pill')).toBeInTheDocument();
  });

  it('fires onDelete when the trash icon is clicked', () => {
    const handleDelete = vi.fn();
    renderWith(
      <RelationEditCard
        state={draftCard()}
        focalPersonId="P-FOCAL"
        onChange={() => {}}
        onDelete={handleDelete}
      />,
    );
    fireEvent.click(screen.getByTestId('relation-edit-card-draft-d1-delete'));
    expect(handleDelete).toHaveBeenCalled();
  });

  // Review patch (MED-P6): AutoMirrorCheckbox hidden on existing cards.
  it('does NOT render AutoMirrorCheckbox on existing relation cards', () => {
    renderWith(
      <RelationEditCard
        state={existingCard()}
        focalPersonId="P-FOCAL"
        kindLockedTo={['parent']}
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.queryByTestId('auto-mirror-checkbox')).toBeNull();
  });

  it('renders AutoMirrorCheckbox on draft relation cards', () => {
    renderWith(
      <RelationEditCard
        state={draftCard()}
        focalPersonId="P-FOCAL"
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.getByTestId('auto-mirror-checkbox')).toBeInTheDocument();
  });
});

// Review patch (MED-P15): AC8 — asymmetric / unverifiable chip rendering.
describe('RelationEditCard AC8 — asymmetric chip', () => {
  function entityResponseWithRelations(
    id: string,
    relations: Array<{ kind: string; other_id: string; surety: string }>,
  ) {
    return new Response(
      JSON.stringify({
        frontmatter: {
          id,
          type: 'person',
          schema_version: 1,
          display_name: id,
          visibility: 'private',
          created: '2026-05-17T00:00:00Z',
          updated: '2026-05-17T00:00:00Z',
          conclusions: [],
          relations,
        },
        body: '',
      }),
      {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-request-id': '01HXENTITY00000000000000000',
        },
      },
    );
  }

  it('renders asymmetric chip when OTHER lacks the reciprocal relation', async () => {
    const FOCAL = 'P-FFFFFFFFFFFFFFFFFFFFFFFFFF';
    const OTHER = 'P-01HX5K3J9P0E2VKQ8M2NWNZA01';
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) {
        return Promise.resolve(entityResponseWithRelations(OTHER, [])); // no reciprocal
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;
    const card = existingCard({
      relationIndex: 0,
      originalKind: 'parent',
      originalOtherId: OTHER,
      current: {
        kind: 'parent',
        other_id: OTHER,
        surety: 'high',
        qualifiers: {},
        reasoning: '',
        evidence_refs: [],
        autoMirror: true,
      },
    } as Partial<RelationCardState>);
    renderWith(
      <RelationEditCard
        state={card}
        focalPersonId={FOCAL}
        kindLockedTo={['parent']}
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    await waitFor(() => {
      expect(
        screen.getByTestId(`relation-edit-card-asymmetric-chip-parent-${OTHER.slice(0, 12)}`),
      ).toBeInTheDocument();
    });
  });

  it('renders unverifiable chip when OTHER person query errors', async () => {
    const FOCAL = 'P-FFFFFFFFFFFFFFFFFFFFFFFFFF';
    const OTHER = 'P-01HX5K3J9P0E2VKQ8M2NWNZA02';
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              type: 'https://ancestry-manager.dev/errors/not-found',
              title: 'not found',
              status: 404,
              detail: 'gone',
            }),
            {
              status: 404,
              headers: {
                'content-type': 'application/problem+json',
                'x-request-id': '01HXMISS0000000000000000000',
              },
            },
          ),
        );
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;
    const card = existingCard({
      relationIndex: 0,
      originalKind: 'parent',
      originalOtherId: OTHER,
      current: {
        kind: 'parent',
        other_id: OTHER,
        surety: 'high',
        qualifiers: {},
        reasoning: '',
        evidence_refs: [],
        autoMirror: true,
      },
    } as Partial<RelationCardState>);
    renderWith(
      <RelationEditCard
        state={card}
        focalPersonId={FOCAL}
        kindLockedTo={['parent']}
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    await waitFor(() => {
      expect(
        screen.getByTestId(`relation-edit-card-unverifiable-chip-parent-${OTHER.slice(0, 12)}`),
      ).toBeInTheDocument();
    });
  });

  it('does NOT render asymmetric chip for draft cards (no persisted other_id)', () => {
    renderWith(
      <RelationEditCard
        state={draftCard()}
        focalPersonId="P-FOCAL"
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    // No chip should appear since draft skips the asymmetric check.
    expect(
      screen.queryByTestId(/relation-edit-card-asymmetric-chip-/),
    ).toBeNull();
  });
});

describe('RelationEditCard — Story 18.1 link type (pedigree)', () => {
  it('shows Birth / Adoptive / Candidate for a parent relation, with Birth selected by default', () => {
    renderWith(<RelationEditCard state={existingCard()} focalPersonId="P-01HX5K3J9P0E2VKQ8M2NWNZA00" onChange={() => {}} onDelete={() => {}} />);
    const group = screen.getByRole('group', { name: 'Link type' });
    expect(group).toBeDefined();
    expect(screen.getByRole('button', { name: 'Birth', pressed: true })).toBeDefined();
  });

  it('choosing Candidate reports pedigree: candidate and explains where the evidence goes', () => {
    const onChange = vi.fn();
    const { rerender } = renderWith(
      <RelationEditCard state={existingCard()} focalPersonId="P-01HX5K3J9P0E2VKQ8M2NWNZA00" onChange={onChange} onDelete={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Candidate' }));
    const next = onChange.mock.calls[0]![0] as RelationCardState;
    expect(next.current.pedigree).toBe('candidate');
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider theme={rootlineTheme}>
          <RelationEditCard state={next} focalPersonId="P-01HX5K3J9P0E2VKQ8M2NWNZA00" onChange={onChange} onDelete={() => {}} />
        </ThemeProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/A hypothesis still being tested/)).toBeDefined();
  });

  it('is not shown for non parent/child relations', () => {
    renderWith(<RelationEditCard state={draftCard()} focalPersonId="P-01HX5K3J9P0E2VKQ8M2NWNZA00" onChange={() => {}} onDelete={() => {}} />);
    expect(screen.queryByRole('group', { name: 'Link type' })).toBeNull();
  });
});
