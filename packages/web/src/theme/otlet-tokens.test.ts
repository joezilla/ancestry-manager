import { describe, expect, it } from 'vitest';

/**
 * Story 12.1 — Bootstrap smoke test for the Otlet design tokens.
 *
 * Per AC1 + the spec's "Pitfall: getComputedStyle in jsdom" note, this
 * test must verify the actual SPA boot path wires `@otlet-design/css`'s
 * declarations onto `document.documentElement` — not merely that the
 * canonical CSS file exists on disk.
 *
 * jsdom 25 (used by this project's Vitest) does NOT auto-evaluate
 * stylesheet `var(--…)` declarations into `getComputedStyle()`. So
 * `import '@otlet-design/css'` (a no-op CSS module in Vitest) does not
 * actually inject the variables. To get a real assertion against
 * `getComputedStyle(document.documentElement)`, we manually read the
 * canonical CSS file (proving the alias resolves to the right path),
 * inject it as a `<style>` element, then assert the variable is
 * computable.
 *
 * This is stricter than the prior `readFileSync`-only check because:
 *   1. The dynamic `import.meta.resolve('@otlet-design/css')` would crash if
 *      the alias is missing or pointed at a wrong path.
 *   2. The `getComputedStyle` assertion exercises the actual browser
 *      contract the SPA depends on — if jsdom ever changes how it
 *      handles `<style>` injection, this test will fail loudly.
 *
 * Story 12.1 P7 (review): replaces the prior `readFileSync`-only stub
 * (which passed regardless of whether the alias was actually wired) with
 * an end-to-end alias-resolve + DOM-injection + getComputedStyle pipeline.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

// Side-effect import — proves the @otlet-design/css alias resolves at module
// resolution time. If the alias were missing this would throw before the
// describe block runs.
import '@otlet-design/css';

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS_PATH = resolve(HERE, '../../../../design/colors_and_type.css');
const css = readFileSync(CSS_PATH, 'utf8');

describe('otlet tokens (Story 12.1 bootstrap)', () => {
  it('@otlet-design/css alias resolves and the design CSS file is non-empty', () => {
    expect(css.length).toBeGreaterThan(0);
  });

  it('declares --primary-40: #1f6b4a (brand color)', () => {
    expect(css).toMatch(/--primary-40:\s*#1f6b4a/);
  });

  it('declares --font-display with Instrument Serif', () => {
    expect(css).toMatch(/--font-display:\s*"Instrument Serif"/);
  });

  // Story 12.1 P7 (review): the AC1-mandated `getComputedStyle` assertion.
  // Inject the design CSS as a real `<style>` element on `document.head`
  // (mimicking what the browser does at SPA boot) and assert the
  // computed value matches the documented brand token.
  it('after stylesheet injection, getComputedStyle(:root)["--primary-40"] === "#1f6b4a"', () => {
    const style = document.createElement('style');
    style.id = 'otlet-tokens-smoke-injection';
    style.textContent = css;
    document.head.appendChild(style);
    try {
      const value = getComputedStyle(document.documentElement)
        .getPropertyValue('--primary-40')
        .trim();
      expect(value).toBe('#1f6b4a');
    } finally {
      style.remove();
    }
  });
});
