import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BranchStatusValue } from '../branch/branch-status';
import { usePreferences } from '../preferences/preferences-store';
import { CHANGE_MARK_STYLES, ChangeMark } from './ChangeMark';

const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const P2 = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';
const P3 = 'P-01AAAAAAAAAAAAAAAAAAAAAA03';
const status = { [P1]: 'added', [P2]: 'modified', [P3]: 'deleted' } as const;

afterEach(() => usePreferences.setState({ showBranchMarkers: true }));

describe('ChangeMark', () => {
  it('shows the kind’s icon and word, with the full phrase for the branch kind', () => {
    render(
      <BranchStatusValue value={{ active: true, loaded: true, status, place: 'on this hypothesis' }}>
        <ChangeMark id={P1} />
        <ChangeMark id={P2} />
        <ChangeMark id={P3} />
      </BranchStatusValue>,
    );
    const a = screen.getByTestId(`change-mark-${P1}`);
    expect(a.textContent).toBe('add_circleNew on this hypothesis');
    expect(a.getAttribute('data-kind')).toBe('added');
    expect(screen.getByTestId(`change-mark-${P2}`).textContent).toContain('Changed');
    expect(screen.getByTestId(`change-mark-${P2}`).textContent).toContain('edit');
    expect(screen.getByTestId(`change-mark-${P3}`).textContent).toContain('remove_circle');
    expect(screen.getByTestId(`change-mark-${P3}`).textContent).toContain('Deleted');
  });

  it('icon only: role img named by the phrase', () => {
    render(
      <BranchStatusValue value={{ active: true, loaded: true, status, place: 'in your workspace' }}>
        <ChangeMark id={P1} iconOnly />
      </BranchStatusValue>,
    );
    expect(screen.getByRole('img', { name: 'New in your workspace' })).toBeTruthy();
  });

  it('long: the full phrase as the text (the tree’s quick view)', () => {
    render(
      <BranchStatusValue value={{ active: true, loaded: true, status, place: 'on this branch' }}>
        <ChangeMark id={P2} long />
      </BranchStatusValue>,
    );
    expect(screen.getByTestId(`change-mark-${P2}`).textContent).toBe('editChanged on this branch');
  });

  it('icon only standing alone is a tab stop; inside a row it is not', () => {
    render(
      <BranchStatusValue value={{ active: true, loaded: true, status }}>
        <ChangeMark id={P1} iconOnly focusable testId="alone" />
        <ChangeMark id={P2} iconOnly testId="in-row" />
      </BranchStatusValue>,
    );
    expect(screen.getByTestId('alone').getAttribute('tabindex')).toBe('0');
    expect(screen.getByTestId('in-row').hasAttribute('tabindex')).toBe(false);
  });

  it('nothing for an unchanged record, on main or a snapshot, or while the preference is off', () => {
    const { rerender, container } = render(
      <BranchStatusValue value={{ active: true, loaded: true, status }}>
        <ChangeMark id="P-01AAAAAAAAAAAAAAAAAAAAAA09" />
      </BranchStatusValue>,
    );
    expect(container.textContent).toBe('');
    rerender(
      <BranchStatusValue value={{ active: false, status }}>
        <ChangeMark id={P1} />
      </BranchStatusValue>,
    );
    expect(container.textContent).toBe('');
    usePreferences.setState({ showBranchMarkers: false });
    rerender(
      <BranchStatusValue value={{ active: true, loaded: true, status }}>
        <ChangeMark id={P1} />
      </BranchStatusValue>,
    );
    expect(container.textContent).toBe('');
  });
});

/* ---------------- contrast of the token pairs, light and dark ---------------- */

const HERE = dirname(fileURLToPath(import.meta.url));
const designCss = readFileSync(resolve(HERE, '../../../../design/colors_and_type.css'), 'utf8');
const darkCss = readFileSync(resolve(HERE, '../theme/dark.css'), 'utf8');

/** The custom properties declared in the first block whose selector matches. */
function block(css: string, selector: RegExp): Record<string, string> {
  const m = new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`).exec(css);
  const out: Record<string, string> = {};
  if (!m) throw new Error(`no block ${selector}`);
  for (const d of m[1]!.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]!] = d[2]!.trim();
  return out;
}

type Rgba = [number, number, number, number];
function color(vars: Record<string, string>, name: string, depth = 0): Rgba {
  const v = vars[name];
  if (!v || depth > 10) throw new Error(`no value for ${name}`);
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref) return color(vars, ref[1]!, depth + 1);
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as Rgba;
  const rgba = /^rgba\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\s*\)$/.exec(v);
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
  throw new Error(`can't read ${name}: ${v}`);
}
const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Rgba;
const lum = (c: Rgba) => {
  const [r, g, b] = c.slice(0, 3).map((x) => {
    const s = x / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: Rgba, b: Rgba) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

describe('ChangeMark contrast (4.5:1, light and dark)', () => {
  const light = block(designCss, /:root/);
  const dark = { ...light, ...block(designCss, /\n\.dark/), ...block(darkCss, /html\.dark/) };
  for (const [theme, vars] of [['light', light], ['dark', dark]] as const) {
    for (const [kind, s] of Object.entries(CHANGE_MARK_STYLES)) {
      for (const page of ['--surface', '--bg']) {
        it(`${theme}: ${kind} (${s.ink} on ${s.ground} over ${page})`, () => {
          const ground = over(color(vars, s.ground), color(vars, page));
          const ink = over(color(vars, s.ink), ground);
          expect(ratio(ink, ground)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

describe('tree outlines and photo-wall badges (contrast, light and dark)', () => {
  const light = block(designCss, /:root/);
  const dark = { ...light, ...block(designCss, /\n\.dark/), ...block(darkCss, /html\.dark/) };
  for (const [theme, vars] of [['light', light], ['dark', dark]] as const) {
    // Outlines: 3:1 non-text contrast against the tree canvas and the card's own ground.
    for (const ink of ['--accent', '--info']) {
      for (const page of ['--bg', '--surface']) {
        it(`${theme}: outline ${ink} on ${page} ≥ 3:1`, () => {
          expect(ratio(color(vars, ink), color(vars, page))).toBeGreaterThanOrEqual(3);
        });
      }
    }
    // Photo-wall badges: the kind's ink on the Badge's --surface ground.
    for (const [kind, s] of Object.entries(CHANGE_MARK_STYLES)) {
      it(`${theme}: badge ${kind} (${s.ink} on --surface) ≥ 4.5:1`, () => {
        expect(ratio(color(vars, s.ink), color(vars, '--surface'))).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
