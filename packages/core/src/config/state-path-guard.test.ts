import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Story 28.2 — every state path goes through `stateDir()` (core/config/paths.ts).
 * The legacy folder name may appear only in the resolver, in comments, and in
 * the few places listed here that must name the repo's own ignored folder.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const ALLOW = new Set([
  'packages/core/src/config/paths.ts',
  // The perf sandbox adds the legacy folder to .git/info/exclude and checks the sandbox's own lock (its env clears ANCESTRY_STATE_DIR).
  'scripts/perf/prepare.ts',
  'scripts/perf/baseline.ts',
]);

// Files that may name the legacy constant: the resolver and the re-export kept for an older test.
const LEGACY_NAME_ALLOW = new Set(['packages/core/src/config/paths.ts', 'packages/server/src/settings/mcp-http-settings.ts']);

async function sources(dir: string, out: string[] = []): Promise<string[]> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await sources(p, out);
    else if (/\.(ts|tsx|mts|mjs)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('state folder paths come from stateDir()', () => {
  it('no source file hard-codes .ancestry-manager-state outside comments and the allowlist', async () => {
    const roots = ['packages/core/src', 'packages/server/src', 'packages/web/src', 'scripts'].map((r) => path.join(ROOT, r));
    const offenders: string[] = [];
    for (const r of roots) {
      for (const file of await sources(r).catch(() => [] as string[])) {
        const rel = path.relative(ROOT, file).split(path.sep).join('/');
        if (ALLOW.has(rel)) continue;
        const lines = (await readFile(file, 'utf8')).split('\n');
        lines.forEach((line, i) => {
          const t = line.trim();
          if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
          if (line.includes('.ancestry-manager-state')) offenders.push(`${rel}:${i + 1}`);
          // 28.2 review: the legacy name constant must not be used to build paths elsewhere either.
          if (/\b(LEGACY_STATE_DIR_NAME|STATE_DIR_NAME)\b/.test(line) && !LEGACY_NAME_ALLOW.has(rel)) offenders.push(`${rel}:${i + 1} (legacy name)`);
        });
      }
    }
    expect(offenders).toEqual([]);
  });
});
