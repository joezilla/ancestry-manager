import { describe, expect, it, vi } from 'vitest';

/**
 * Story 14.1 Task 7.10 — `pdfjs.GlobalWorkerOptions.workerSrc` is set after
 * the bootstrap module's side effect runs.
 *
 * Smoke only: vitest doesn't run Vite's `?url` resolver (the value here is
 * an opaque test-time stub from the `react-pdf` mock), so we just assert the
 * assignment happened (`workerSrc` flips from `''` → non-empty string).
 */

// Mock react-pdf so we can observe writes to `pdfjs.GlobalWorkerOptions.workerSrc`.
const workerOptions = { workerSrc: '' };
vi.mock('react-pdf', () => ({
  pdfjs: { GlobalWorkerOptions: workerOptions },
}));

// Vitest treats `?url` imports as a string (per vite-env.d.ts ambient type)
// but doesn't actually resolve them; provide a stub so the import succeeds.
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: 'http://test/pdf.worker.min.mjs',
}));

describe('pdf-worker bootstrap (Story 14.1 AC #2)', () => {
  it('sets pdfjs.GlobalWorkerOptions.workerSrc to a non-empty string after import', async () => {
    expect(workerOptions.workerSrc).toBe('');
    await import('./pdf-worker');
    expect(workerOptions.workerSrc).not.toBe('');
    expect(typeof workerOptions.workerSrc).toBe('string');
  });
});
