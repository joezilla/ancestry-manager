import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Story 35.15 review: like every Node test project, no inherited ANCESTRY_* or git variables.
    setupFiles: ['../../test-support/clean-env.ts'],
  },
});
