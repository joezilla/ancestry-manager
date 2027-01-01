import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Story 35.9 (review I-19) — `--ring` is a box-shadow value
 * (`0 0 0 3px rgba(…)`), so `outline: 2px solid var(--ring)` is invalid CSS and
 * no focus ring draws. Focus rings use `boxShadow: 'var(--ring)'` (or
 * `'inset var(--ring)'` inside a clipping frame). This scan keeps the broken
 * form out of the web source.
 */
const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The outline's own value (a TS string, or a CSS declaration) names the token.
const BROKEN = /outline\s*:\s*(?:['"`][^'"`]*|[^'"`;,}\n]*)var\(--ring/;

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await sourceFiles(p)));
    else if (/\.(tsx?|css)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('focus ring token (Story 35.9)', () => {
  it('no source uses the box-shadow token --ring as an outline', async () => {
    const offenders: string[] = [];
    for (const f of await sourceFiles(SRC_ROOT)) {
      const lines = (await readFile(f, 'utf8')).split('\n');
      lines.forEach((l, i) => {
        if (BROKEN.test(l)) offenders.push(`${path.relative(SRC_ROOT, f)}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

    // Story 35.13 — the title row, panel rows and sheet moved to ui/.
  it('review 35.9: the rings fixed here keep a transparent outline, so forced-colours mode (which drops box-shadow) still shows focus', async () => {
    const files = ['features/history/HistoryPage.tsx', 'features/collections/CollectionsPage.tsx', 'features/albums/AlbumsPage.tsx', 'features/albums/AlbumsPanel.tsx', 'features/albums/FilterPopover.tsx', 'features/collections/SourceFilterPopover.tsx', 'ui/TitleBar.tsx', 'ui/PanelRow.tsx', 'ui/side-panel.tsx'];
    let kept = 0;
    for (const f of files) {
      const text = await readFile(path.join(SRC_ROOT, f), 'utf8');
      expect(text, f).not.toMatch(/outline: 'none', boxShadow: '(?:inset )?var\(--ring\)'/);
      kept += (text.match(/outline: '2px solid transparent', (?:outlineOffset: -2, )?boxShadow: '(?:inset )?var\(--ring\)'/g) ?? []).length;
    }
    // Story 35.13 — 14: Albums' copy of the title row (one ring) is gone; the shared one counts once.
    expect(kept).toBeGreaterThanOrEqual(14);
  });

  it('the pattern catches the broken form and lets the box-shadow form through', () => {
    expect(BROKEN.test("'&.Mui-focusVisible': { outline: '2px solid var(--ring)' }")).toBe(true);
    expect(BROKEN.test('.x:focus-visible { outline: 2px solid var(--ring); }')).toBe(true);
    expect(BROKEN.test("'&.Mui-focusVisible': { outline: 'none', boxShadow: 'var(--ring)' }")).toBe(false);
    expect(BROKEN.test('.x:focus-visible { outline: none; box-shadow: var(--ring); }')).toBe(false);
  });
});
