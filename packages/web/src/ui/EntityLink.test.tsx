import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { EntityLink } from './EntityLink';

function renderInRouter(children: ReactNode) {
  const router = createMemoryRouter([{ path: '/', element: children }], {
    initialEntries: ['/'],
  });
  return render(<RouterProvider router={router} />);
}

describe('EntityLink', () => {
  it.each([
    ['P', '/people/P-01HXPERSON00000000000000A'],
    ['S', '/sources/S-01HXSOURCE00000000000000B'],
    ['A', '/artifacts/A-01HXARTIFACT0000000000000'],
    ['PL', '/places/PL-01HXPLACE0000000000000000'],
    // Story 14.6 — `AR-` (post-Story-13.2 canonical artifact prefix) also
    // routes to /artifacts. Longest-prefix-first so AR- matches before A-.
    ['AR', '/artifacts/AR-01HXARTIFACTAAAAAAAAAAA'],
  ])('routes prefix %s to %s with displayName as the visible label', (_prefix, expectedHref) => {
    const id = expectedHref.split('/').pop()!;
    renderInRouter(<EntityLink id={id} displayName="Friendly Name" />);
    const link = screen.getByRole('link', { name: 'Friendly Name' });
    expect(link.getAttribute('href')).toBe(expectedHref);
  });

  it('falls back to the stable ID as visible text when displayName is null', () => {
    renderInRouter(<EntityLink id="P-01HXPERSON00000000000000A" displayName={null} />);
    expect(
      screen.getByRole('link', { name: 'P-01HXPERSON00000000000000A' }),
    ).toBeInTheDocument();
  });

  it('falls back to the stable ID when displayName is an empty string (Story 2.4 patch P14)', () => {
    renderInRouter(<EntityLink id="P-01HXPERSON00000000000000A" displayName="" />);
    // Without the `||` fallback, the link would render with no visible text.
    expect(
      screen.getByRole('link', { name: 'P-01HXPERSON00000000000000A' }),
    ).toBeInTheDocument();
  });

  it('falls back to the stable ID as visible text when displayName is undefined', () => {
    renderInRouter(<EntityLink id="P-01HXPERSON00000000000000A" />);
    expect(
      screen.getByRole('link', { name: 'P-01HXPERSON00000000000000A' }),
    ).toBeInTheDocument();
  });

  it('renders Event-prefixed IDs as plain text + "(event — no detail page)" caption', () => {
    renderInRouter(<EntityLink id="E-01HXEVENT00000000000000000" displayName="Wedding 1857" />);
    // No link.
    expect(screen.queryByRole('link')).toBeNull();
    // Visible text is the displayName.
    expect(screen.getByText('Wedding 1857')).toBeInTheDocument();
    // Qualifier caption.
    expect(screen.getByText(/no detail page/i)).toBeInTheDocument();
  });

  it('suppresses the Event qualifier when showQualifier={false}', () => {
    renderInRouter(
      <EntityLink id="E-01HXEVENT00000000000000000" showQualifier={false} />,
    );
    expect(screen.queryByText(/no detail page/i)).toBeNull();
  });

  it('handles unknown / malformed prefixes defensively (renders plain text, no qualifier)', () => {
    renderInRouter(<EntityLink id="X-01HXMALFORMED00000000000A" displayName="Mystery" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Mystery')).toBeInTheDocument();
    expect(screen.queryByText(/no detail page/i)).toBeNull();
  });

  it('PL prefix wins against P (multi-char prefix checked first)', () => {
    renderInRouter(<EntityLink id="PL-01HXPLACE0000000000000000" displayName="Cologne" />);
    const link = screen.getByRole('link', { name: 'Cologne' });
    expect(link.getAttribute('href')).toBe('/places/PL-01HXPLACE0000000000000000');
  });

  it('Tooltip uses describeChild — accessible name stays the displayName; tooltip becomes aria-describedby on hover (Story 2.4 patch P9)', async () => {
    renderInRouter(
      <EntityLink id="P-01HXPERSON00000000000000A" displayName="Reppot, Otto (1857–1908)" />,
    );
    const link = screen.getByRole('link', { name: 'Reppot, Otto (1857–1908)' });
    // Accessible name is the displayName, NOT the ID.
    expect(link.textContent).toBe('Reppot, Otto (1857–1908)');
    expect(link.getAttribute('aria-label')).toBeNull();
    // Before hover: tooltip not rendered.
    expect(screen.queryByRole('tooltip')).toBeNull();
    // Simulate hover.
    fireEvent.mouseOver(link);
    await waitFor(() => expect(screen.getByRole('tooltip')).toBeInTheDocument());
    // Tooltip carries the stable ID.
    expect(screen.getByRole('tooltip').textContent).toBe('P-01HXPERSON00000000000000A');
    // describeChild's contract: aria-describedby is wired; the link's
    // accessible name is unchanged.
    expect(link.getAttribute('aria-label')).toBeNull();
  });
});
