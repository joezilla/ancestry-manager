import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Comments in server, web and scripts source say why, not which story, review
 * or acceptance criterion asked for it (the same rule as core's
 * `packages/core/src/comment-markers.test.ts`). Runtime strings that name a
 * story (MCP tool descriptions, validation messages, placeholder copy, perf
 * report text) stay as they are: changing them would change what the app
 * sends or shows. They are allowed by file and text below.
 *
 * Test files, e2e specs, test helpers and fixtures are not checked.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TREES = ['packages/server/src', 'packages/web/src', 'scripts'];
const SKIP = /(\.test\.|\/e2e\/|\/test-utils\/|\/test-stubs\/|\/__fixtures__\/|\/__snapshots__\/|\/node_modules\/|\/dist\/|(^|\/)test-setup\.ts$|(^|\/)test-harness\.ts$|(^|\/)test-pdf-fixture\.ts$|(^|\/)vitest\.config\.ts$|(^|\/)playwright\.config\.ts$)/;

const STORY = String.raw`(?:[1-9]|[1-3][0-9])\.[0-9]{1,2}[a-z]?`;
const MARKER = new RegExp(
  [
    String.raw`\b[Ss]tory [0-9]{1,2}\.[0-9]`,
    String.raw`\b[Rr]eview [0-9]{1,2}\.[0-9]`,
    String.raw`\b[0-9]{1,2}\.[0-9]{1,2}[a-z]? review\b`,
    String.raw`\bReview fix(es)?\b`,
    String.raw`\b[Rr]eview patch`,
    String.raw`\bReview of [0-9]`,
    String.raw`\bAC ?#?[0-9]+\b`,
    String.raw`\(${STORY}(?:(?:, ?| ?\/ ?| \+ | and )${STORY})*\)`,
  ].join('|'),
);

/** Runtime strings that must stay: [file, text on the line]. */
const RUNTIME_STRINGS: ReadonlyArray<readonly [string, string]> = [
  ['packages/server/src/operations/attach-to-entity.ts', "'Story 13.5 — Bind an existing Attachment entity"],
  ['packages/server/src/operations/attach-to-entity.ts', "Use 'target_entity' (Story 13.5)."],
  ['packages/server/src/operations/attach-to-entity.ts', 'instead (Story 13.5).'],
  ['packages/server/src/operations/attach-to-entity.ts', 'Story 13.4 create_attachment registers Attachment entities.'],
  ['packages/server/src/operations/create-attachment.ts', "description: 'Story 26.4 — from upload_attachment"],
  ['packages/server/src/operations/create-attachment.ts', "'Story 13.4 — Register an already-uploaded binary"],
  ['packages/server/src/operations/create-conclusion.ts', "description: 'Story 21.5 — media on this fact"],
  ['packages/server/src/operations/create-evidence.ts', '"Story 20.5 — the scans/files (AT- ids)'],
  ['packages/server/src/operations/update-source-regions.ts', '"Story 20.5 — the scan/file this region is drawn on'],
  ['packages/server/src/operations/update-source-regions.ts', "description: 'Story 20.5 — 1-based page"],
  ['packages/web/src/features/person/FactsTab.tsx', 'title="Editing facts arrives in Story 12.5"'],
  ['packages/web/src/features/person/HeirloomsTab.tsx', 'title="Delete wiring arrives in Story 12.7 (modals)"'],
  ['packages/web/src/features/person/PersonView.tsx', "story: 'Story "],
  ['packages/web/src/features/person/PersonView.tsx', "body: '"],
  ['packages/web/src/features/person/StagedWritesBanner.tsx', 'title="Approve/reject from the Review queue tab (Story 12.3)"'],
  ['scripts/perf/report.ts', '`# Story 25.1 — performance baseline'],
  ['scripts/perf/scenarios.ts', "'perf load test (Story 25.1)'"],
];

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'dist' ? [] : sourceFiles(rel);
    return /\.(ts|tsx|mjs|js|cjs|css)$/.test(e.name) && !SKIP.test(rel) ? [rel] : [];
  });
}

describe('server, web and scripts comments carry no story, review or AC markers', () => {
  it('no marker outside the runtime strings that must stay', () => {
    const hits = TREES.flatMap(sourceFiles).flatMap((file) =>
      readFileSync(path.join(ROOT, file), 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${file}:${i + 1}` }))
        .filter(({ line }) => MARKER.test(line) && !RUNTIME_STRINGS.some(([f, s]) => f === file && line.includes(s)))
        .map(({ at }) => at),
    );
    expect(hits).toEqual([]);
  });

  it('every allowed runtime string is still there (a stale entry is removed)', () => {
    for (const [file, text] of RUNTIME_STRINGS) {
      expect(readFileSync(path.join(ROOT, file), 'utf8'), `${file}: ${text}`).toContain(text);
    }
  });
});
