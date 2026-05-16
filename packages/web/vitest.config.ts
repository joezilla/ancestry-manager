import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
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
    ],
  },
  test: {
    globals: false,
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test-setup.ts'],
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
