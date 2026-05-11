import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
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
