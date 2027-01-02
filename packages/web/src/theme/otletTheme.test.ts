import { describe, expect, it } from 'vitest';
import { otletTheme } from './otletTheme';

/**
 * Story 3.5.2 — Smoke assertions on the Otlet ↔ MUI bridge.
 *
 * We do NOT snapshot the whole theme — MUI's internal palette shape evolves
 * across minor versions and a snapshot would lock-in incidental fields.
 * Instead we assert the explicit contract: the right tokens land in the
 * right MUI roles, and the most-load-bearing component overrides survive.
 */
describe('otletTheme', () => {
  it('maps primary palette to Otlet forest-green hexes (matching colors_and_type.css)', () => {
    expect(otletTheme.palette.primary.main).toBe('#1f6b4a'); // --primary-40
    expect(otletTheme.palette.primary.light).toBe('#4ea07c'); // --primary-60
    expect(otletTheme.palette.primary.dark).toBe('#11572d'); // --primary-30
  });

  it('maps secondary palette to Otlet amber hexes', () => {
    expect(otletTheme.palette.secondary.main).toBe('#c89858'); // --secondary-60
  });

  it('maps semantic backgrounds to Otlet warm-neutral hexes', () => {
    expect(otletTheme.palette.background.default).toBe('#f3f1ea'); // --neutral-96
    expect(otletTheme.palette.background.paper).toBe('#fcfbf5'); // --neutral-99
  });

  it('maps text colors to Otlet fg-* hexes', () => {
    expect(otletTheme.palette.text.primary).toBe('#1a1a17'); // --neutral-10 / --fg-1
    expect(otletTheme.palette.text.secondary).toBe('#54544e'); // --neutral-40 / --fg-2
  });

  it('uses 12px base shape radius', () => {
    expect(otletTheme.shape.borderRadius).toBe(12);
  });

  it('forces pill buttons with sentence-case labels', () => {
    const buttonRoot = otletTheme.components?.MuiButton?.styleOverrides?.root;
    expect(buttonRoot).toMatchObject({
      borderRadius: 999,
      textTransform: 'none',
    });
  });

  it('uses Instrument Serif for h1/h2 display variants', () => {
    expect(otletTheme.typography.h1.fontFamily).toBe('var(--font-display)');
    expect(otletTheme.typography.h2.fontFamily).toBe('var(--font-display)');
  });

  it('uses DM Sans (--font-sans) as the default body family', () => {
    expect(otletTheme.typography.fontFamily).toBe('var(--font-sans)');
  });

  it('uses Otlet standard easing for transitions', () => {
    expect(otletTheme.transitions.easing.easeInOut).toBe('cubic-bezier(0.2, 0, 0, 1)');
  });

  it('applies hairline borders + --elev-1 to MuiCard', () => {
    const cardRoot = otletTheme.components?.MuiCard?.styleOverrides?.root;
    expect(cardRoot).toMatchObject({
      borderRadius: 12,
      border: '1px solid var(--border-1)',
      boxShadow: 'var(--elev-1)',
    });
  });
});
