import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Story 29.4 — `ctx.dataRepoRoot` and `ctx.index` follow the request's branch
 * (accessors). Code that copies them out of the context once (destructuring
 * at registration) would keep main's forever: read them per call instead.
 */
const SRC = path.resolve(import.meta.dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return files(p);
    return /\.ts$/.test(n) && !/\.test\.ts$/.test(n) ? [p] : [];
  });
}

describe('branch-following context', () => {
  it('no source destructures dataRepoRoot or index out of the server context', () => {
    const bad: string[] = [];
    for (const f of files(SRC)) {
      const text = readFileSync(f, 'utf8');
      const re = /(?:const|let)\s*\{[^}]*\b(dataRepoRoot|index)\b[^}]*\}\s*=\s*(?:this\.)?ctx\b/g;
      for (const m of text.matchAll(re)) bad.push(`${path.relative(SRC, f)}: ${m[0].slice(0, 80)}`);
    }
    expect(bad).toEqual([]);
  });
});
