import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Story 35.14 — guards for the code split. A static import in one of these
 * places would silently put a screen (or react-pdf) back into the first
 * download; the build would still pass. (The built output itself is checked
 * in e2e/code-split.spec.ts: which chunks a page actually fetches.)
 */
const src = (p: string) => readFileSync(path.join(__dirname, p), 'utf8');

/** Every non-test source file under src/, as [path relative to src/, text]. */
function sourceFiles(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== '__fixtures__' && e.name !== '__mocks__') walk(full);
      } else if (/\.(ts|tsx)$/.test(e.name) && !/\.(test|spec)\.(ts|tsx)$/.test(e.name) && e.name !== 'test-setup.ts') {
        out.push([path.relative(__dirname, full).split(path.sep).join('/'), readFileSync(full, 'utf8')]);
      }
    }
  };
  walk(__dirname);
  return out;
}

/** Static import / export-from statements, multi-line ones included. */
const staticImports = (text: string) => text.match(/^(?:import|export)\s[^;]*?from\s+'[^']+';/gms) ?? [];

describe('code split (Story 35.14)', () => {
  it('the router imports no screen statically (multi-line imports too)', () => {
    const screens = staticImports(src('router.tsx')).filter((s) => /from '\.\/(routes|features|shell)\//.test(s));
    // Only the eager full-page auth/setup screens are allowed.
    expect(screens).toEqual(["import { ServerSetupPage } from './features/server/ServerSetupPage';"]);
  });

  it('review: no module outside the router imports a route module statically', () => {
    const offenders = sourceFiles()
      .filter(([f]) => f !== 'router.tsx' && !f.startsWith('routes/'))
      .filter(([, t]) => staticImports(t).some((s) => /from '(\.\.\/)+routes\/|from '\.\/routes\//.test(s)))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });

  it('nothing loads react-pdf at boot: no value import of PDFViewer anywhere', () => {
    expect(src('main.tsx')).not.toMatch(/^import .*pdf/m);
    // Type-only imports and re-exports are erased; value ones are not.
    const offenders = sourceFiles()
      .filter(([f]) => f !== 'features/attachments/PDFViewer.tsx')
      .flatMap(([f, t]) =>
        staticImports(t)
          .filter((s) => /from '[^']*\/PDFViewer'/.test(s) && !/^(import|export) type /.test(s))
          .map((s) => `${f}: ${s}`),
      );
    expect(offenders).toEqual([]);
    // Review: react-pdf and pdfjs-dist are imported only by the viewer and its worker bootstrap.
    const pdfImporters = sourceFiles()
      .filter(([, t]) => staticImports(t).some((s) => /from '(react-pdf|pdfjs-dist)[/']/.test(s)) || /^import '(react-pdf|pdfjs-dist)/m.test(t))
      .map(([f]) => f)
      .sort();
    expect(pdfImporters).toEqual(['features/attachments/PDFViewer.tsx', 'features/attachments/pdf-worker.ts']);
  });

  it('review: package.json sideEffects keeps the CSS, main.tsx, the preference carry-over and the worker bootstrap', () => {
    const pkg = JSON.parse(src('../package.json')) as { sideEffects?: string[] };
    // Without this field the unused barrel re-exports (ui/, features/*) pull whole screens back into the entry.
    expect(pkg.sideEffects).toEqual(['*.css', './src/main.tsx', './src/storage-rename.ts', './src/features/attachments/pdf-worker.ts']);
  });

  it('review: every import done only for its side effect is CSS or listed in sideEffects', () => {
    // `sideEffects` marks every other module side-effect-free, so Rolldown drops
    // a bare `import './x'` of one from the production build (dev and Vitest
    // keep it, so nothing else would notice). Add such a module to the list.
    const pkg = JSON.parse(src('../package.json')) as { sideEffects: string[] };
    const listed = pkg.sideEffects.filter((p) => p.startsWith('./src/')).map((p) => p.slice('./src/'.length).replace(/\.(ts|tsx)$/, ''));
    const offenders: string[] = [];
    for (const [f, t] of sourceFiles()) {
      for (const m of t.matchAll(/^import\s+'([^']+)';/gm)) {
        const spec = m[1]!;
        if (/\.css$/.test(spec) || /^@otlet-design\/(css|[a-z0-9-]+-css)$/.test(spec)) continue;
        if (spec.startsWith('.') && listed.includes(path.posix.normalize(path.posix.join(path.posix.dirname(f), spec)).replace(/\.(ts|tsx)$/, ''))) continue;
        offenders.push(`${f}: import '${spec}'`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
