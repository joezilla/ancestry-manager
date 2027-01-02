import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  define: { __BUILD_INFO__: JSON.stringify({ version: 'test', revision: 'abc1234', built_at: '2026-12-30T10:00:00.000Z' }) },
  resolve: {
    alias: [
      // Story 3.2: @annotorious/react statically imports its OpenSeadragon
      // sub-modules in the barrel, which transitively import the
      // `openseadragon` peer dep. Production Vite builds tree-shake those
      // chunks, but Vitest evaluates the full barrel via Node resolution and
      // errors on the missing peer. Alias to an empty stub for tests.
      { find: 'openseadragon', replacement: path.resolve(__dirname, 'src/test-stubs/openseadragon.ts') },
      // Story 12.1 — mirror the @rootline/css alias from vite.config.ts so
      // jsdom test runs can resolve the design tokens import. Without this,
      // any module that imports '@rootline/css' (transitively from main.tsx
      // or directly from a smoke test) errors at module-resolution time.
      { find: '@rootline/css', replacement: path.resolve(__dirname, '../../design/colors_and_type.css') },
      // Epic 18 / app shell — the tree and shell stylesheets (docs/design/rootline-app)
      // and the logo (design/assets) are aliased, never copied, so the design kit stays the single source of
      // truth for the page the reference prototype defines.
      { find: '@rootline/tree-v4-css', replacement: path.resolve(__dirname, '../../docs/design/rootline-app/tree-v4.css') },
      { find: '@rootline/shell-css', replacement: path.resolve(__dirname, '../../docs/design/rootline-app/shell.css') },
      { find: '@rootline/assets', replacement: path.resolve(__dirname, '../../design/assets') },
    ],
  },
  test: {
    globals: false,
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    // Story 35.15 review: no inherited ANCESTRY_* or git variables here either.
    setupFiles: ['../../test-support/clean-env.ts', './src/test-setup.ts'],
    // Force @annotorious/* through Vite's transformer so our alias applies.
    // Without this, Vitest's "externalize" optimization may bypass the alias
    // for node_modules packages.
    server: {
      deps: {
        inline: [/@annotorious\//],
      },
    },
  },
});
