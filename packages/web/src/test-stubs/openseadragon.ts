/**
 * Story 3.2 — Production + test stub for the `openseadragon` peer dependency
 * of `@annotorious/react`.
 *
 * The OSD-flavored components in Annotorious (`OpenSeadragonAnnotator`,
 * `OpenSeadragonViewer`, etc.) are tree-shaken out of our production bundle —
 * we import only `<Annotorious>`, `<ImageAnnotator>`, `useAnnotator`, and
 * `ShapeType`. However, Annotorious's barrel statically references the OSD
 * sub-modules, which transitively import `openseadragon`. To avoid pulling
 * the (large) OSD runtime into a bundle that never executes it, this module
 * is aliased to `openseadragon` in both `vite.config.ts` and `vitest.config.ts`.
 *
 * Story 3.2 review P14: the original stub was `export default {}`, which
 * crashes the moment anything reads a property (`new OpenSeadragon.Viewer`).
 * If a future Annotorious refactor moves an OSD import to a side-effecting
 * module-init line, the empty-object stub would throw at app boot. A Proxy
 * that returns itself for any access (and any call) is a no-op black hole —
 * safe as long as nothing actually USES the value (which is the contract for
 * dead-code-elim'd OSD chunks).
 *
 * If a future story actually wants OSD's deep-zoom UI, this file goes away
 * and `openseadragon` becomes a real dependency. Until then this is the
 * smallest defense against silent prod-build failure.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const NO_OP: any = new Proxy(function noop() {}, {
  get(_target, prop) {
    // Reach back through the chain for any property access — including
    // numeric indexing, Symbol.toPrimitive, etc.
    if (prop === 'default' || prop === '__esModule') return NO_OP;
    if (prop === Symbol.toPrimitive) return () => 'openseadragon-stub';
    return NO_OP;
  },
  apply() {
    return NO_OP;
  },
  construct() {
    return NO_OP;
  },
});

export default NO_OP;

// Named exports Annotorious imports directly (Rollup requires them to exist
// at bundle time even though the code paths using them are never executed).
// @annotorious/openseadragon >= 3.10 does `import OSD, { Point } from 'openseadragon'`.
export const Point = NO_OP;
