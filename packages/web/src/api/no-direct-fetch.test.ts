import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Static-analysis gate for AC5 ("no component calls fetch directly").
 *
 * Scans every .ts / .tsx file under `packages/web/src/` and fails if any file
 * (other than `src/api/client.ts` itself) calls `fetch(`. Test files are
 * excluded — they legitimately mock fetch.
 *
 * This is a buildable gate. Eslint could do the same via `no-restricted-globals`,
 * but vitest is the only runner currently wired into the package; running this
 * inside vitest means every `pnpm test` enforces it.
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_ROOT = path.resolve(__dirname, '..');
const ALLOWED_FILE = path.join(SRC_ROOT, 'api', 'client.ts');

// Catch every common way to bypass the api/client wrapper:
//   - bare `fetch(...)`
//   - `globalThis.fetch(...)`, `window.fetch(...)`, `self.fetch(...)`
//   - `new XMLHttpRequest(`, `new EventSource(`, `new WebSocket(`
//   - `navigator.sendBeacon(`
//
// Word boundaries exclude `preFetch(`, `mockFetch(`, etc. Future bypass
// vectors (e.g., a new `axios` import) need their own line below.
const BYPASS_PATTERNS: { name: string; pattern: RegExp }[] = [
  { name: 'fetch(', pattern: /\bfetch\s*\(/ },
  { name: 'globalThis.fetch(', pattern: /\bglobalThis\.fetch\s*\(/ },
  { name: 'window.fetch(', pattern: /\bwindow\.fetch\s*\(/ },
  { name: 'self.fetch(', pattern: /\bself\.fetch\s*\(/ },
  { name: 'new XMLHttpRequest(', pattern: /\bnew\s+XMLHttpRequest\s*\(/ },
  { name: 'new EventSource(', pattern: /\bnew\s+EventSource\s*\(/ },
  { name: 'new WebSocket(', pattern: /\bnew\s+WebSocket\s*\(/ },
  { name: 'navigator.sendBeacon(', pattern: /\bnavigator\.sendBeacon\s*\(/ },
];

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.vite') return [];
        return walk(fullPath);
      }
      if (entry.isFile()) return [fullPath];
      return [];
    }),
  );
  return files.flat();
}

function isExcluded(filePath: string): boolean {
  if (filePath === ALLOWED_FILE) return true;
  const ext = path.extname(filePath);
  if (ext !== '.ts' && ext !== '.tsx') return true;
  // Test files are allowed to reference fetch (mocking it).
  if (filePath.endsWith('.test.ts') || filePath.endsWith('.test.tsx')) return true;
  // The static-analysis test itself references the pattern in a string.
  if (filePath === __filename) return true;
  return false;
}

describe('no direct fetch() / XHR / EventSource / WebSocket / sendBeacon outside packages/web/src/api/client.ts', () => {
  it('every src file routes through the api/client wrapper', async () => {
    const allFiles = await walk(SRC_ROOT);
    const offenders: { file: string; pattern: string }[] = [];
    for (const file of allFiles) {
      if (isExcluded(file)) continue;
      const contents = await readFile(file, 'utf8');
      for (const { name, pattern } of BYPASS_PATTERNS) {
        if (pattern.test(contents)) {
          offenders.push({ file: path.relative(SRC_ROOT, file), pattern: name });
        }
      }
    }
    const summary = offenders.map((o) => `${o.file} → ${o.pattern}`).join('; ');
    expect(offenders, `Found bypass call(s): ${summary}`).toEqual([]);
  });
});
