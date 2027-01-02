import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { computeBuildInfo } from '../../tools/build-info.mjs';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Version, commit and build time of this bundle, shown in the About dialog.
  define: { __BUILD_INFO__: JSON.stringify(computeBuildInfo()) },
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
      // Story 12.1 — single source of truth for Otlet tokens. The CSS file
      // lives in the repo's `design/` directory (the canonical home of the
      // design system). The web SPA imports it via this alias so we don't
      // duplicate the file under packages/web. Mirrored in vitest.config.ts.
      { find: '@otlet-design/css', replacement: path.resolve(__dirname, '../../design/colors_and_type.css') },
      // Epic 18 / app shell — the tree and shell stylesheets (docs/design/otlet-app)
      // and the logo (design/assets) are aliased, never copied, so the design kit stays the single source of
      // truth for the page the reference prototype defines.
      { find: '@otlet-design/tree-v4-css', replacement: path.resolve(__dirname, '../../docs/design/otlet-app/tree-v4.css') },
      { find: '@otlet-design/shell-css', replacement: path.resolve(__dirname, '../../docs/design/otlet-app/shell.css') },
      { find: '@otlet-design/assets', replacement: path.resolve(__dirname, '../../design/assets') },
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
    // Story 35.14 — no source maps by default, so the production image ships
    // none (they were ~10 MB). `OTLET_SOURCEMAP=1 vite build` turns them on
    // for debugging a build (ROOTLINE_SOURCEMAP, its name before the rename to
    // Otlet, is read for one more release).
    sourcemap: process.env.OTLET_SOURCEMAP === '1' || process.env.ROOTLINE_SOURCEMAP === '1',
    // Story 35.14 — the JS is split per screen, the CSS is not: it is small
    // (~55 kB, ~11 kB gzipped) and one stylesheet in the entry rules out a
    // flash of unstyled content when a screen's code arrives. The order is
    // not quite as before: stylesheets reached only from lazy modules
    // (ui/markdown.css, react-pdf's two) now come after the entry's own.
    // Checked rule by rule at review: no rule of equal specificity that can
    // match the same element changes winner, and dark.css (variables on
    // html.dark) is unaffected. Re-check if a lazy module's CSS starts
    // overriding shared classes.
    cssCodeSplit: false,
  },
});
