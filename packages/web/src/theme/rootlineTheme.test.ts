import { describe, expect, it } from 'vitest';
import { rootlineTheme } from './rootlineTheme';

/**
 * Story 3.5.2 — Smoke assertions on the Rootline ↔ MUI bridge.
 *
 * We do NOT snapshot the whole theme — MUI's internal palette shape evolves
 * across minor versions and a snapshot would lock-in incidental fields.
 * Instead we assert the explicit contract: the right tokens land in the
 * right MUI roles, and the most-load-bearing component overrides survive.
 */
describe('rootlineTheme', () => {
  it('maps primary palette to Rootline forest-green hexes (matching colors_and_type.css)', () => {
    expect(rootlineTheme.palette.primary.main).toBe('#1f6b4a'); // --primary-40
    expect(rootlineTheme.palette.primary.light).toBe('#4ea07c'); // --primary-60
    expect(rootlineTheme.palette.primary.dark).toBe('#11572d'); // --primary-30
  });

  it('maps secondary palette to Rootline amber hexes', () => {
    expect(rootlineTheme.palette.secondary.main).toBe('#c89858'); // --secondary-60
  });

  it('maps semantic backgrounds to Rootline warm-neutral hexes', () => {
    expect(rootlineTheme.palette.background.default).toBe('#f3f1ea'); // --neutral-96
    expect(rootlineTheme.palette.background.paper).toBe('#fcfbf5'); // --neutral-99
  });

  it('maps text colors to Rootline fg-* hexes', () => {
    expect(rootlineTheme.palette.text.primary).toBe('#1a1a17'); // --neutral-10 / --fg-1
    expect(rootlineTheme.palette.text.secondary).toBe('#54544e'); // --neutral-40 / --fg-2
  });

  it('uses 12px base shape radius', () => {
    expect(rootlineTheme.shape.borderRadius).toBe(12);
  });

  it('forces pill buttons with sentence-case labels', () => {
    const buttonRoot = rootlineTheme.components?.MuiButton?.styleOverrides?.root;
    expect(buttonRoot).toMatchObject({
      borderRadius: 999,
      textTransform: 'none',
    });
  });

  it('uses Instrument Serif for h1/h2 display variants', () => {
    expect(rootlineTheme.typography.h1.fontFamily).toBe('var(--font-display)');
    expect(rootlineTheme.typography.h2.fontFamily).toBe('var(--font-display)');
  });

  it('uses DM Sans (--font-sans) as the default body family', () => {
    expect(rootlineTheme.typography.fontFamily).toBe('var(--font-sans)');
  });

  it('uses Rootline standard easing for transitions', () => {
    expect(rootlineTheme.transitions.easing.easeInOut).toBe('cubic-bezier(0.2, 0, 0, 1)');
  });

  it('applies hairline borders + --elev-1 to MuiCard', () => {
    const cardRoot = rootlineTheme.components?.MuiCard?.styleOverrides?.root;
    expect(cardRoot).toMatchObject({
      borderRadius: 12,
      border: '1px solid var(--border-1)',
      boxShadow: 'var(--elev-1)',
    });
  });
});
