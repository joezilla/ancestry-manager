/**
 * Story 14.1 — PDF.js worker bootstrap (side-effect-only module).
 *
 * `pdfjs-dist` (the engine `react-pdf` wraps) runs its parser in a Web Worker
 * so the main thread stays responsive while the PDF parses. The worker file
 * must be configured ONCE at app boot, before any `<Document>` mounts.
 *
 * The `?url` import suffix is the Vite-native way to ask the bundler for a
 * hashed asset URL pointing at the worker file. Two upsides over the
 * alternatives:
 *
 *   - vs. copying the worker to `public/` and hard-coding the path: the
 *     project doesn't have a `public/` dir today and we don't want to grow
 *     one for a single asset; the `?url` import lets Vite emit + hash the
 *     worker as a separate chunk in `dist/assets/`.
 *   - vs. CDN-hosting the worker: introduces an external network dependency
 *     and breaks the offline-functional guarantee (project-context Rule 9-
 *     adjacent + the single-user-local-first framing).
 *
 * Worker version MUST match `pdfjs-dist`'s main library version exactly.
 * Both come from the same `node_modules/pdfjs-dist` install here, so the
 * version is the same by construction. (Story 14.1 pitfall #2.)
 *
 * Imported for its side effect by `PDFViewer.tsx` (Story 35.14: it used to run
 * at boot from `main.tsx`; now it loads with the lazy viewer chunk).
 */
import { pdfjs } from 'react-pdf';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
