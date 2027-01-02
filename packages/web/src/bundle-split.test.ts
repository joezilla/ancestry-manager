import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Story 35.14 — guards for the code split. A static import in one of these
 * places would silently put a screen (or react-pdf) back into the first
 * download; the build would still pass.
 */
const src = (p: string) => readFileSync(path.join(__dirname, p), 'utf8');

describe('code split (Story 35.14)', () => {
  it('the router imports no screen statically', () => {
    const staticImports = src('router.tsx').match(/^import .* from '\.\/(routes|features|shell)\/.*$/gm) ?? [];
    // Only the eager full-page auth/setup screens are allowed.
    expect(staticImports).toEqual(["import { ServerSetupPage } from './features/server/ServerSetupPage';"]);
  });

  it('nothing loads react-pdf at boot', () => {
    expect(src('main.tsx')).not.toMatch(/^import .*pdf/m);
    // Type-only imports and re-exports are erased; value ones are not.
    const valueFromViewer = /^(import|export) (?!type ).* from '\.\/PDFViewer';$/m;
    expect(src('features/attachments/index.ts')).not.toMatch(valueFromViewer);
    expect(src('features/attachments/AttachmentPDFViewer.tsx')).not.toMatch(valueFromViewer);
    expect(src('features/attachments/LazyPDFViewer.tsx')).toMatch(/^import type \{ PDFViewerProps \} from '\.\/PDFViewer';$/m);
  });
});
