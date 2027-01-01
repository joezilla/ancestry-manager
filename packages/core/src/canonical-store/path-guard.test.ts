import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ENTITY_DIRECTORIES } from './paths.js';

/**
 * Story 26.6 — guard: no production code outside the resolver builds an
 * entity file path or lists an entity folder by hand (it would miss one of
 * the two layouts). Use entityFilePath / resolveEntityPath / statEntity /
 * listEntityFiles / scanEntityFiles / isEntityRelPath instead.
 */

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = ['packages/core/src', 'packages/server/src', 'scripts'];

/** Reasoned exceptions. */
const ALLOW = new Map<string, string>([
  ['packages/core/src/canonical-store/paths.ts', 'the resolver itself'],
  ['packages/core/src/canonical-store/layout.ts', 'the layout marker'],
  ['packages/core/src/canonical-store/reshard-for-tests.ts', 'test helper (moves files into buckets)'],
  ['packages/core/src/git/test-repo.ts', 'test helper (throwaway repos for branch tests)'],
  ['packages/core/src/canonical-store/reshard.ts', 'Story 26.7 stage C: the one-time move into buckets'],
  ['packages/core/src/canonical-store/write.ts', 'initializeDataRepo creates the top-level folders only'],
  ['packages/core/src/migrations/2026-05-18-attachments-as-entities.ts', 'historical flat-only migration; refuses a bucketed repo'],
  ['scripts/blobs/store-cli.ts', 'checks that the top-level folders exist (is this a data repo?)'],
]);

const DIRS = Object.values(ENTITY_DIRECTORIES).map((d) => d.replace(/-/g, '\\-')).join('|');
const Q = `['"\`]`; // any quote
const RULES: Array<{ name: string; re: RegExp }> = [
  { name: 'join/resolve with ENTITY_DIRECTORIES', re: /\b(?:join|resolve)\([^)]*ENTITY_DIRECTORIES/ },
  { name: 'readdir of an entity folder', re: new RegExp(`readdir\\([^)]*(?:ENTITY_DIRECTORIES|${Q}(?:${DIRS})/?${Q})`) },
  { name: 'join/resolve with an entity folder literal', re: new RegExp(`\\b(?:join|resolve)\\([^)]*${Q}(?:${DIRS})/?${Q}`) },
  { name: 'template path into an entity folder', re: new RegExp(`(?:^|[^A-Za-z0-9_-])(?:${DIRS})/\\$\\{`) },
  { name: 'string concatenation into an entity folder', re: new RegExp(`${Q}/?(?:${DIRS})/${Q}\\s*\\+`) },
  { name: 'an entity folder held in a variable, then joined', re: /=\s*ENTITY_DIRECTORIES\[/ },
];

async function* sources(dir: string): AsyncGenerator<string> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* sources(p);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !/test-harness|fixtures/.test(e.name)) yield p;
  }
}

describe('entity path guard (Story 26.6)', () => {
  it('only the resolver builds entity paths or lists entity folders', async () => {
    const offenders: string[] = [];
    let scanned = 0;
    for (const root of ROOTS) {
      for await (const file of sources(path.join(REPO, root))) {
        const rel = path.relative(REPO, file).split(path.sep).join('/');
        scanned += 1;
        if (ALLOW.has(rel)) continue;
        const lines = (await readFile(file, 'utf8')).split('\n');
        lines.forEach((line, i) => {
          if (/^\s*(\*|\/\/)/.test(line)) return; // comments
          for (const r of RULES) if (r.re.test(line)) offenders.push(`${rel}:${i + 1} (${r.name}): ${line.trim()}`);
        });
      }
    }
    expect(scanned).toBeGreaterThan(200);
    expect(offenders).toEqual([]);
  });

  it('the guard catches the patterns it is meant to', () => {
    const hit = (line: string) => RULES.some((r) => r.re.test(line));
    expect(hit("const f = path.join(root, ENTITY_DIRECTORIES[type], `${id}.md`);")).toBe(true);
    expect(hit("const names = await readdir(path.join(root, 'attachment-records'));")).toBe(true);
    expect(hit('const p = `people/${id}.md`;')).toBe(true);
    expect(hit("const dir = path.join(ctx.dataRepoRoot, 'people');")).toBe(true);
    expect(hit('const dir = path.join(root, "people", id);')).toBe(true);
    expect(hit("const d = join(root, 'sources');")).toBe(true);
    expect(hit("const d = path.posix.join('todos', name);")).toBe(true);
    expect(hit("const p = root + '/people/' + id;")).toBe(true);
    expect(hit('const dir = ENTITY_DIRECTORIES[type]; const f = path.join(root, dir, x);')).toBe(true);
    expect(hit('const p = `${root}/attachment-records/${id}.md`;')).toBe(true);
    expect(hit("const p = path.join(root, 'staging', batch);")).toBe(false);
    expect(hit("const people = Array.isArray(f['people']) ? f['people'] : [];")).toBe(false);
    expect(hit("setOrClear('events', p.events);")).toBe(false);
    expect(hit('`${ENTITY_DIRECTORIES.attachment}/`,')).toBe(false); // a recursive git pathspec, not a file path
  });
});
