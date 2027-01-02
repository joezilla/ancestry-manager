import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Story 35.9 (review I-20) — heights use `dvh` (ui-rules §4.7: `vh` is the
 * height with the phone's toolbars hidden), and the cream sticky-bar colour
 * that ignored dark mode stays out (the surface token instead).
 */
const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function tsxFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await tsxFiles(p)));
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

async function offenders(pattern: RegExp): Promise<string[]> {
  const found: string[] = [];
  for (const f of await tsxFiles(SRC_ROOT)) {
    (await readFile(f, 'utf8')).split('\n').forEach((l, i) => {
      if (pattern.test(l)) found.push(`${path.relative(SRC_ROOT, f)}:${i + 1}`);
    });
  }
  return found;
}

describe('viewport units and bar colours (Story 35.9)', () => {
  it('no component sizes with vh (dvh instead)', async () => {
    expect(await offenders(/['"`(\s]\d+(?:\.\d+)?vh\b/)).toEqual([]);
  });

  it('no hard-coded cream bar colour', async () => {
    expect(await offenders(/rgba\(\s*252,\s*251,\s*245/)).toEqual([]);
  });

  it('review 35.9: the person editor bars set a solid surface before the color-mix one (older browsers keep a background)', async () => {
    for (const f of ['features/person/edit/SaveBar.tsx', 'features/person/edit/EditHeader.tsx']) {
      const text = await readFile(path.join(SRC_ROOT, f), 'utf8');
      expect(text, f).toMatch(/background: 'var\(--surface\)',\s*\n\s*backgroundColor: 'color-mix\(in srgb, var\(--surface\) 96%, transparent\)'/);
    }
  });
});
