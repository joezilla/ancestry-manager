import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ARTIFACT_ID_PREFIXES } from './index.js';

/**
 * Story 35.5 review — drift guard. The server, web and schemas spell id
 * prefixes as regex alternations (`(P|S|AR|A|E|PL)`) or prefix lists
 * (`'P|S|A|AR|…'`). Before 35.5 some had only `A` and some only `AR`, which is
 * how artifacts got refused. Any alternation naming one artifact prefix must
 * name every one in `ARTIFACT_ID_PREFIXES`.
 */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const DIRS = ['packages/core/src', 'packages/server/src', 'packages/web/src', 'packages/schema/spec/json-schema', 'scripts'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage']);
// `(X|Y|…)` or a quoted `'X|Y|…'`: two or more upper-case tokens joined by `|`.
const ALTERNATION = /[(`'"]((?:[A-Z]{1,5}\|)+[A-Z]{1,5})[)`'"]/g;

async function* sourceFiles(dir: string): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* sourceFiles(p);
    } else if (/\.(ts|tsx|json)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
      yield p;
    }
  }
}

describe('artifact prefix alternations', () => {
  it('every alternation with AR or A lists both artifact prefixes', async () => {
    const offenders: string[] = [];
    let checked = 0;
    for (const dir of DIRS) {
      for await (const file of sourceFiles(path.join(ROOT, dir))) {
        const text = await readFile(file, 'utf8');
        for (const m of text.matchAll(ALTERNATION)) {
          const tokens = m[1]!.split('|');
          if (!tokens.some((t) => (ARTIFACT_ID_PREFIXES as readonly string[]).includes(t))) continue;
          checked++;
          const missing = ARTIFACT_ID_PREFIXES.filter((p) => !tokens.includes(p));
          if (missing.length) offenders.push(`${path.relative(ROOT, file)}: (${m[1]}) lacks ${missing.join(', ')}`);
        }
      }
    }
    expect(offenders).toEqual([]);
    // The guard must actually see the patterns it protects.
    expect(checked).toBeGreaterThan(15);
  });
});
