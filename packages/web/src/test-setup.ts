import { afterEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
// @testing-library/jest-dom extends `expect` with DOM matchers
// (`toBeInTheDocument`, `toHaveAttribute`, etc.). Story 2.3 began using
// these matchers across component tests; without this import vitest's chai
// rejects them as unknown properties.
import '@testing-library/jest-dom/vitest';

/**
 * Auto-unmount React after every test.
 *
 * @testing-library/react auto-registers an afterEach(cleanup) ONLY when
 * vitest is configured with `globals: true`. Our vitest config sets
 * `globals: false` (explicit imports preferred), so DOM nodes would
 * accumulate across tests in the same file, causing `getByRole` queries
 * to find multiple matches after the second `render()` in a test file.
 *
 * This setup file registers the hook explicitly.
 */
afterEach(() => {
  cleanup();
});

/**
 * Story 35.15 — `findBy…` and `waitFor` give up after 5 s instead of 1 s. A
 * loaded machine (the full suite on several workers, other jobs running)
 * renders the heavier screens in more than a second; a passing check still
 * returns as soon as its condition holds, so this costs nothing when green.
 */
configure({ asyncUtilTimeout: 5_000 });
