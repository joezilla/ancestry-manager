import { defineConfig } from 'vitest/config';

// Root test runner config. Each entry is a project directory; projects with a
// vitest.config.ts use it, others (packages/schema) run with defaults.
// Replaces the former vitest.workspace.ts (`defineWorkspace` was removed in
// Vitest 4 in favour of `test.projects`).
export default defineConfig({
  test: {
    projects: ['./packages/schema', './packages/core', './packages/server', './packages/web', './scripts'],
  },
});
