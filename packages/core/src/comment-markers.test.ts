import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Comments in core source say why, not which story or review asked for it
 * (Story 35.11 AC 7). Runtime strings that name a story (a migration's
 * recorded reasoning, validator messages, a stored SQL comment) stay as they
 * are: changing them would change what the app writes.
 */
const MARKER = /\b[0-9]{2}\.[0-9]{1,2}[a-z]? review\b|Review fix(es)?\b|Review of [0-9]|[Ss]tory [0-9]{1,2}\.[0-9]|[Rr]eview [0-9]{1,2}\.[0-9]/;
const RUNTIME_STRINGS = [
  'const reasoning = `Story 13.2.',
  "description: 'Story 13.2 —",
  "should be cleared by Story 13.2's migration.",
  '/* 2 (27.2 review) — failed logins',
  "it('11. works as the export source and the import sink (Story 26.8 round trip)'",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|sql)$/.test(e.name) && !e.name.endsWith('.test.ts') ? [p] : [];
  });
}

describe('core comments carry no story or review markers (Story 35.11)', () => {
  it('no marker outside the runtime strings that must stay', () => {
    const root = path.dirname(fileURLToPath(import.meta.url));
    const hits = sourceFiles(root).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${path.relative(root, file)}:${i + 1}` }))
        .filter(({ line }) => MARKER.test(line) && !RUNTIME_STRINGS.some((s) => line.includes(s)))
        .map(({ at }) => at),
    );
    expect(hits).toEqual([]);
  });
});
