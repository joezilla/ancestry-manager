import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      // Story 3.2 — @annotorious/react statically imports its OpenSeadragon
      // sub-modules in the barrel; those chunks reference the `openseadragon`
      // peer dep. We only consume `<Annotorious>` + `<ImageAnnotator>` +
      // `useAnnotator` (plain image surface, NOT the OSD deep-zoom path), so
      // the OSD bytes are dead code at runtime. Alias to an empty stub so
      // Rollup can resolve the import; tree-shaking handles the rest.
      // The same alias is mirrored in `vitest.config.ts` for the test runtime.
      { find: 'openseadragon', replacement: path.resolve(__dirname, 'src/test-stubs/openseadragon.ts') },
    ],
  },
  server: {
    port: 5173,
    proxy: {
      // Proxy /api/* to the Fastify server in dev. The server binds to
      // localhost:3000 by default (NFR16 — localhost-only in MVP).
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
