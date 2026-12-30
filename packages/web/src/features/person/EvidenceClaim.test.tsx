import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { EvidenceClaim } from './EvidenceClaim';
import type { ResolvedEvidenceRef, SourceResponse, Evidence } from './types';

function renderInRouter(children: React.ReactNode) {
  const router = createMemoryRouter([{ path: '/', element: children }], { initialEntries: ['/'] });
  return render(<RouterProvider router={router} />);
}

function mockSource(overrides: Partial<SourceResponse['frontmatter']> = {}): SourceResponse {
  return {
    frontmatter: {
      id: 'S-01HXSOURCE00000000000000AB',
      type: 'source',
      schema_version: 1,
      title: '1900 Census',
      visibility: 'private',
      created: '2026-05-01T00:00:00Z',
      updated: '2026-05-01T00:00:00Z',
      created_by_kind: 'human',
      created_by_agent: null,
      ...overrides,
    },
    body: '',
  };
}

function mockEvidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    id: 'EV-01HXEVIDENCE000000000000AB',
    statement: 'Otto Reppot, age 43, born Cologne',
    surety: 'high',
    created: '2026-05-01T00:00:00.000Z',
    created_by: { kind: 'human' },
    ...overrides,
  };
}

function happyResolved(): ResolvedEvidenceRef {
  return {
    refId: 'S-01HXSOURCE00000000000000AB#EV-01HXEVIDENCE000000000000AB',
    sourceId: 'S-01HXSOURCE00000000000000AB',
    evidenceId: 'EV-01HXEVIDENCE000000000000AB',
    source: mockSource(),
    evidence: mockEvidence(),
    error: null,
    isLoading: false,
  };
}

describe('EvidenceClaim', () => {
  it('renders the statement, Source link, and surety badge (happy path)', () => {
    renderInRouter(<EvidenceClaim resolved={happyResolved()} />);
    expect(screen.getByText('Otto Reppot, age 43, born Cologne')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '1900 Census' })).toHaveAttribute(
      'href',
      '/sources/S-01HXSOURCE00000000000000AB',
    );
    expect(screen.getByLabelText('surety: high')).toBeInTheDocument();
  });

  it('renders qualifiers as a caption when present (AC4)', () => {
    const r = happyResolved();
    r.evidence = mockEvidence({
      qualifiers: { recorder: 'John Smith', recording_date: '1900-06-15' },
    });
    renderInRouter(<EvidenceClaim resolved={r} />);
    expect(screen.getByText(/Recorded by John Smith, 1900-06-15/)).toBeInTheDocument();
  });

  it('omits missing qualifier fields — never renders "Recorded by undefined" (AC4)', () => {
    const r = happyResolved();
    r.evidence = mockEvidence({ qualifiers: { recorder: 'John Smith' } }); // no recording_date
    renderInRouter(<EvidenceClaim resolved={r} />);
    expect(screen.queryByText(/undefined/i)).toBeNull();
    expect(screen.getByText(/Recorded by John Smith/)).toBeInTheDocument();
  });

  it('renders no qualifier caption when all qualifiers are absent', () => {
    const r = happyResolved();
    r.evidence = mockEvidence({ qualifiers: undefined });
    const { container } = renderInRouter(<EvidenceClaim resolved={r} />);
    expect(container.textContent).not.toMatch(/Recorded by/);
  });

  it('renders a ProvenanceBadge for AI-originated Evidence via created_by (Story 2.5 patch P3)', () => {
    const r = happyResolved();
    r.evidence = mockEvidence({
      created_by: {
        kind: 'agent',
        model: 'claude-sonnet-4-7',
        version: '2026-04-30',
        prompt_template_id: 'research-v1',
      },
    });
    renderInRouter(<EvidenceClaim resolved={r} />);
    expect(screen.getByLabelText('provenance: claude-sonnet-4-7')).toBeInTheDocument();
  });

  it('falls back to Source-level created_by_agent for ProvenanceBadge when Evidence has no _provenance (AC5)', () => {
    const r = happyResolved();
    r.source = mockSource({
      created_by_kind: 'agent',
      created_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
    });
    renderInRouter(<EvidenceClaim resolved={r} />);
    expect(screen.getByLabelText('provenance: claude-sonnet-4-7')).toBeInTheDocument();
  });

  it('renders no ProvenanceBadge for human-created Evidence (default — absence is the signal)', () => {
    renderInRouter(<EvidenceClaim resolved={happyResolved()} />);
    expect(screen.queryByLabelText(/provenance:/)).toBeNull();
  });

  it('renders a fallback EntityLink + "(could not load Source)" caption when Source fetch failed (AC2)', () => {
    const r: ResolvedEvidenceRef = {
      refId: 'S-01HXSOURCEFAIL000000000000#EV-01HXEVIDENCE0000000000000',
      sourceId: 'S-01HXSOURCEFAIL000000000000',
      evidenceId: 'EV-01HXEVIDENCE0000000000000',
      source: null,
      evidence: null,
      error: new Error('Source not found'),
      isLoading: false,
    };
    renderInRouter(<EvidenceClaim resolved={r} />);
    expect(screen.getByText(/could not load Source/i)).toBeInTheDocument();
    // Rootline 2.0: the fallback link never shows the bare ID; the ID sits behind the tag icon.
    expect(screen.getByRole('link', { name: 'Unknown source' })).toHaveAttribute('href', '/sources/S-01HXSOURCEFAIL000000000000');
    expect(screen.getByRole('button', { name: 'Copy ID S-01HXSOURCEFAIL000000000000' })).toBeInTheDocument();
  });

  it('renders "Evidence ... not found in this Source" when the Source loads but EV-id is missing (AC7)', () => {
    const r: ResolvedEvidenceRef = {
      refId: 'S-01HXSOURCE00000000000000AB#EV-01HXNONEXISTENT0000000000',
      sourceId: 'S-01HXSOURCE00000000000000AB',
      evidenceId: 'EV-01HXNONEXISTENT0000000000',
      source: mockSource(),
      evidence: null,
      error: null,
      isLoading: false,
    };
    renderInRouter(<EvidenceClaim resolved={r} />);
    expect(
      screen.getByText(/Evidence EV-01HXNONEXISTENT0000000000 not found in this Source/),
    ).toBeInTheDocument();
  });

  it('renders nothing while source/evidence are loading and not yet resolved', () => {
    const r: ResolvedEvidenceRef = {
      refId: 'S-...#EV-...',
      sourceId: 'S-01HXSOURCELOADING00000000A',
      evidenceId: 'EV-01HXEVLOADING00000000000A',
      source: null,
      evidence: null,
      error: null,
      isLoading: true,
    };
    const { container } = renderInRouter(<EvidenceClaim resolved={r} />);
    expect(container.firstChild).toBeNull();
  });
});
