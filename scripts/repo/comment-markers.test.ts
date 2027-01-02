import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Comments in server, web and scripts source say why, not which story, review
 * or acceptance criterion asked for it (the same rule as core's
 * `packages/core/src/comment-markers.test.ts`).
 *
 * Only comments are checked: they are read with the TypeScript parser (CSS:
 * slash-star blocks), so code such as `scale(1.05)` and runtime strings that
 * name a story (MCP tool descriptions, placeholder copy, perf report text) are
 * never matched; changing those would change what the app sends or shows.
 * Comments next to each other are read as one text, so a marker split over two
 * lines is still found.
 *
 * Test files, e2e specs, test helpers and fixtures are not checked.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TREES = ['packages/server/src', 'packages/web/src', 'scripts'];
const SKIP = /(\.test\.|\/e2e\/|\/test-utils\/|\/test-stubs\/|\/__fixtures__\/|\/__snapshots__\/|\/node_modules\/|\/dist\/|(^|\/)test-setup\.ts$|(^|\/)test-harness\.ts$|(^|\/)test-pdf-fixture\.ts$|(^|\/)vitest\.config\.ts$|(^|\/)playwright\.config\.ts$)/;

const STORY = String.raw`[1-9][0-9]?\.[0-9]{1,2}[a-z]?`;
const MARKER = new RegExp(
  [
    String.raw`\b[Ss]tor(?:y|ies)[ -][0-9]{1,2}[.-][0-9]`,
    String.raw`\b[Rr]eview [0-9]{1,2}\.[0-9]`,
    String.raw`\b[0-9]{1,2}\.[0-9]{1,2}[a-z]? review\b`,
    String.raw`\bReview fix(es)?\b`,
    String.raw`\b[Rr]eview patch`,
    String.raw`\bReview of [0-9]`,
    String.raw`\bAC ?#?[0-9]+\b`,
    String.raw`\(${STORY}(?:(?:, ?| ?\/ ?| \+ | and )${STORY})*\)`,
  ].join('|'),
);

interface Span {
  start: number;
  end: number;
}

/** Every comment in a TS/JS source, found in the trivia around each token (JSX text skipped). */
function scriptComments(file: string, text: string): Span[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const found = new Map<number, Span>();
  const add = (ranges: ts.CommentRange[] | undefined) => {
    for (const r of ranges ?? []) found.set(r.pos, { start: r.pos, end: r.end });
  };
  const visit = (node: ts.Node) => {
    if (node.kind !== ts.SyntaxKind.JsxText) {
      add(ts.getLeadingCommentRanges(text, node.pos));
      add(ts.getTrailingCommentRanges(text, node.end));
    }
    for (const child of node.getChildren(sf)) visit(child);
  };
  visit(sf);
  return [...found.values()].sort((a, b) => a.start - b.start);
}

function cssComments(text: string): Span[] {
  return [...text.matchAll(/\/\*[\s\S]*?\*\//g)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

/** Comments with only whitespace between them, joined into one normalised text each. */
function commentTexts(file: string, text: string): Array<{ line: number; text: string }> {
  const blocks: Span[] = [];
  for (const r of file.endsWith('.css') ? cssComments(text) : scriptComments(file, text)) {
    const last = blocks[blocks.length - 1];
    if (last && /^\s*$/.test(text.slice(last.end, r.start))) last.end = r.end;
    else blocks.push({ ...r });
  }
  return blocks.map((b) => ({
    line: text.slice(0, b.start).split('\n').length,
    text: text
      .slice(b.start, b.end)
      .replace(/\/\/+|\/\*+|\*+\//g, ' ')
      .replace(/\n\s*\*/g, '\n')
      .replace(/\s+/g, ' '),
  }));
}

function markerHits(file: string, text: string): string[] {
  return commentTexts(file, text).flatMap((c) => {
    const m = c.text.match(MARKER);
    return m ? [`${file}:${c.line}: ${m[0]}`] : [];
  });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'dist' ? [] : sourceFiles(rel);
    return /\.(ts|tsx|mjs|js|cjs|css)$/.test(e.name) && !SKIP.test(rel) ? [rel] : [];
  });
}

describe('server, web and scripts comments carry no story, review or AC markers', () => {
  it('no marker in any comment', () => {
    const hits = TREES.flatMap(sourceFiles).flatMap((file) => markerHits(file, readFileSync(path.join(ROOT, file), 'utf8')));
    expect(hits).toEqual([]);
  }, 60_000);

  it('finds markers in every comment shape, and none in code or strings', () => {
    const tsx = [
      '// Stories 3.3 + 3.4 ship the hooks',
      'const x = 1;',
      '/** reworked (Story',
      ' * 29.7, linked) */',
      'const a = <div>{/* Review 35.6 — why */}</div>;',
      'const t = scale(1.05); // grows (41.2)',
      "const codec = 'AC3'; const copy = 'arrives in Story 12.5';",
      '// pre-Story-13.2 entities',
    ].join('\n');
    expect(markerHits('x.tsx', tsx).map((h) => h.split(': ')[1])).toEqual(['Stories 3.3', 'Story 29.7', 'Review 35.6', '(41.2)', 'Story-13.2']);
    expect(markerHits('x.css', '.a { transform: scale(1.05); } /* AC 4 */')).toEqual(['x.css:1: AC 4']);
    expect(markerHits('x.ts', '// a ratio of 1.5, spec §6.7, FR55, P-DATA2, ADR-P3\nconst r = f(1.5);')).toEqual([]);
  });
});
