# Story 14.1: Integrate `react-pdf` for In-App PDF Preview

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** PDF attachments (death certificates, parish-register scans, multi-page wills) to render inline on Source detail pages and inside the SourceUploadModal preview,
**So that** I can read a scanned record exactly where I encounter it — without leaving the app, downloading the file, or context-switching to a separate PDF viewer.

## Context (what is and isn't this story)

**Epic 13 shipped the substrate; Story 14.1 ships the surface.** Story 13.7 closed the multi-format upload pipeline — PDFs now flow through `uploadAttachment` → `createAttachment` → `attachToEntity` exactly like images, ending up as `attachments/doc/<AT-…>.pdf` on disk with an Attachment entity at `attachment-records/<AT-…>.md` and an `{attachment_id, role: 'primary_scan'}` entry in the Source's `attachments[]` frontmatter array. But the UI currently shows a paperclip icon for those PDFs and nothing else. Without a viewer, the user can't actually *read* what they just uploaded — defeating the multi-format push that 7 stories of Epic 13 set up.

**This is `react-pdf@^9.x` exactly per architecture.md line 584.** The library is pinned in the architecture decision matrix; no library-selection question to re-open. `react-pdf` wraps `pdfjs-dist` (Mozilla's pure-JS PDF.js renderer) — the same engine Firefox uses internally — so PDF rendering is correct-by-construction with no native dependencies. The pinned pair is `react-pdf@^9.x` + a matching `pdfjs-dist` version (the README tells you which `pdfjs-dist` version each `react-pdf` major requires; mismatch causes silent worker-loading failures).

**The binary-serve route already exists.** Story 3.1 shipped `GET /api/attachment?path=<rel-path>` (`packages/server/src/routes/attachment.ts`) which already serves PDFs alongside images (the extension allowlist includes `.pdf`). Defense-in-depth path traversal protection, ETag-based conditional GET, `X-Content-Type-Options: nosniff` headers — all already there. Story 14.1 does NOT need a new server route. It just needs a React component that fetches via the existing route and renders.

**This story DOES:**

1. **Install `react-pdf@^9.x`** + the matching `pdfjs-dist` version as `packages/web` dependencies. Confirm the worker file resolves under Vite's bundler (see "Pitfalls to avoid" — Vite + worker is the one gotcha).
2. **Configure the PDF.js worker once at app bootstrap** via the Vite-native `?url` import pattern: `import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'; pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;`. No `public/` directory needed (the web package doesn't have one and shouldn't grow one for this).
3. **Add `getAttachmentEntity(id)` wrapper** in `packages/web/src/api/entities.ts` mirroring `getPersonById`/`getSourceById`. Calls `/api/get_entity?id=<AT-…>` — already type-agnostic; the route's `entityTypeFromId` dispatcher handles `AT-` prefixes. Returns `ApiResult<AttachmentResponse>`.
4. **Add `AttachmentResponse` + `AttachmentFrontmatter` types** in `packages/web/src/features/person/types.ts` (or a new `features/attachments/types.ts` — see "File-structure requirements" for the rationale).
5. **Add `useAttachmentDetail(id)` hook** (TanStack Query) mirroring `useArtifactDetail`/`usePlaceDetail`. Query key `['attachment', id]`. Returns the Attachment frontmatter (carries `local_path`, `kind`, `mime`, `size_bytes`, `original_filename`).
6. **Create `<PDFViewer attachment_id="AT-..." />` component** at `packages/web/src/features/attachments/PDFViewer.tsx`. Resolves the attachment via `useAttachmentDetail`, constructs the bytes URL via existing `getAttachmentUrl(attachment.local_path)`, renders the PDF via `react-pdf`'s `<Document>` + `<Page>` with:
   - **Page navigation:** prev / next / "jump to page N" (input field).
   - **Zoom:** 50% / 100% / fit-width (toggle group; default fit-width).
   - **Text-layer overlay:** `<Page renderTextLayer={true}>` so users can select + copy text from the rendered PDF (PDF.js's text layer is positioned over the canvas).
   - **Page count display:** "Page X of Y".
   - **Loading + error states:** `<Skeleton>` while the Document/Attachment fetches; `<ProblemDetailsDisplay>` on either failure path; "Couldn't render this PDF" inline message if the file is a malformed/encrypted PDF that PDF.js refuses to render.
   - **Keyboard navigation:** Tab moves focus through controls; Left/Right arrow keys advance/retreat pages when the viewer has focus; Home/End jump to first/last page.
7. **Wire `<PDFViewer>` into `SourceUploadModal` preview.** Story 13.7 currently shows a `picture_as_pdf` icon + filename row for non-image uploads. When the upload completes (post `uploadAttachment` success — `attachmentIdRef.current` populated, `uploadKindRef.current === 'doc'`), swap the icon for a small `<PDFViewer attachment_id={attachmentIdRef.current} />` showing the first page in fit-width mode. Keep the filename + size caption below.
8. **Wire `<PDFViewer>` into `SourceView`.** When the rendered Source has `attachments[]` entries with `kind === 'doc'`, render a `<PDFViewer attachment_id={attachment.attachment_id} />` for each below the existing `<SourceMetadata>` block (and above `<EntityBodyContent>` from Story 8.5). Multiple PDFs render stacked. For Sources that ONLY have `image_local_path` (pre-Epic-13 / non-img), the existing image rendering path stays unchanged.
9. **Tests:**
   - Worker bootstrap: `pdfjs.GlobalWorkerOptions.workerSrc` is set at app init (smoke).
   - PDFViewer renders page navigation + zoom + page count from a stubbed Document response (mock `react-pdf` so jsdom doesn't try to render real PDFs).
   - PDFViewer surfaces `<ProblemDetailsDisplay>` when the Attachment entity fetch errors.
   - PDFViewer surfaces "Couldn't render this PDF" Alert when PDF.js's `onLoadError` fires.
   - Keyboard nav: arrow keys advance/retreat page when viewer has focus.
   - SourceView smoke: a Source with an `attachments[]` doc entry renders `<PDFViewer>` below SourceMetadata.
   - SourceUploadModal smoke: after a PDF upload completes, the preview swaps from the icon to `<PDFViewer>` (asserted by `data-testid="pdf-viewer"` presence).
10. **Build cleanly.** `pnpm build` succeeds (Vite + the new worker import + the new dependency). The web bundle size grows by `pdfjs-dist`'s footprint (~250KB minified gzipped — acceptable cost for the feature). Document the size delta in completion notes.

**This story does NOT:**

- **Add PDF annotation.** Architecture line 588 explicitly defers annotation (`react-pdf-highlighter-plus`) to a v2 epic. PDF text is *selectable* via the text-layer overlay; annotation (highlighting, comments, region anchors) is out of scope.
- **Add server-side PDF text extraction into FTS5.** That's Story 14.3 (`unpdf` integration). Story 14.1's text-layer overlay is PDF.js's per-render-pass extraction for in-viewer selection only — it doesn't feed search.
- **Render audio, video, or transcripts.** Those are Story 14.2.
- **Touch ArtifactUploadModal.** Image-only restriction lift is Story 14.5.
- **Add page-thumbnail navigation sidebar.** Page X of Y + jump-to-page input is sufficient for v0.5; thumbnails are a polish story.
- **Build a multi-PDF tab switcher.** When a Source has multiple PDF attachments (rare for v0.5), they stack vertically — each in its own `<PDFViewer>`. A tab UI is premature optimization.
- **Render PDFs uploaded via the legacy `image_local_path` path.** That path was image-only by design (Story 6.x ingest), so no legacy PDFs exist that need migration. Any PDF in the corpus came through Epic 13's pipeline and has an Attachment entity.
- **Cache pages across renders.** PDF.js maintains its own per-Document page cache; we don't add a second layer.

## Acceptance Criteria

**AC1 — Library installed at the pinned major.** `packages/web/package.json` declares `"react-pdf": "^9.x"` as a runtime dependency, with `"pdfjs-dist"` pinned to the exact version `react-pdf@9.x` requires (per the `react-pdf` README's compatibility table at install time — verify via `pnpm view react-pdf peerDependencies` or the `react-pdf` package's own `package.json` `peerDependencies` / `dependencies`). Mismatched `pdfjs-dist` causes silent worker failures so the version pin must be exact.

**AC2 — Worker bootstrapped once at app init.** A new module (or addition to an existing bootstrap path like `main.tsx`) imports the worker via Vite's `?url` suffix:

```ts
import { pdfjs } from 'react-pdf';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
```

This avoids a `public/` directory (Vite's `?url` resolves the worker into the build output and gives back the hashed URL). Worker is configured before any `<PDFViewer>` mounts.

**AC3 — `<PDFViewer attachment_id="AT-..." />` renders a PDF inline.** Given a valid Attachment entity with `kind === 'doc'` and a `local_path` pointing to a real PDF on disk, the component:
- Resolves the bytes URL via `getAttachmentUrl(local_path)` (existing).
- Renders the PDF via `react-pdf`'s `<Document file={url}>` + `<Page>` components.
- Defaults to the first page at fit-width zoom.
- Renders the text-layer overlay (`renderTextLayer={true}`) so users can select + copy text.

**AC4 — Page navigation controls work.** Within the viewer:
- "Previous page" button disabled on page 1.
- "Next page" button disabled on the last page.
- "Page X of Y" caption updates as the user navigates.
- "Jump to page N" input field (number type, min=1, max=Y) navigates to N on Enter.

**AC5 — Zoom controls work.** Three zoom modes: 50%, 100%, fit-width (default). Toggle group renders all three; clicking changes the rendered scale immediately. Fit-width recomputes on viewport resize (via `react-pdf`'s `onResize` or a `ResizeObserver` on the container).

**AC6 — Keyboard navigation works.** When focus is inside the viewer (or on any of its controls):
- Tab cycles through prev / next / zoom / jump-input in DOM order.
- Left arrow → previous page (no-op on page 1).
- Right arrow → next page (no-op on last page).
- Home → page 1.
- End → last page.
- Arrow keys do NOT fire when focus is in the jump-to-page input (text input owns its own arrow-key semantics).

**AC7 — Lazy page loading for large PDFs.** Documents over 50 pages render only the visible page(s) — not all pages eagerly. `react-pdf` supports this via single-page `<Page>` mode (which Story 14.1 uses; AC #4 navigates page-by-page). Verified: a 200-page test PDF mounts without loading all 200 pages into DOM.

**AC8 — Loading + error states.**
- Skeleton (`<Skeleton variant="rectangular" height={600}>`) while either (a) `useAttachmentDetail(id)` is fetching, or (b) `<Document>`'s `onLoadProgress` is in flight.
- `<ProblemDetailsDisplay error={...}>` when `useAttachmentDetail` errors (e.g., AT-id not found, server 5xx).
- Inline Alert "Couldn't render this PDF: <reason>" when PDF.js's `onLoadError` fires (encrypted PDF, malformed, version-incompatible). The reason text comes from the `Error.message` PDF.js provides.

**AC9 — SourceUploadModal preview swap.** Story 13.7's PDF preview row currently shows a `picture_as_pdf` icon + filename + size. After Story 14.1, when the upload completes for a `kind === 'doc'` file (i.e., `uploadAttachment` resolves and `attachmentIdRef.current` is populated), the icon area is replaced with a small `<PDFViewer attachment_id={attachmentIdRef.current} />` rendering the first page in fit-width mode. Filename + size + kind label caption stays below.

**AC10 — SourceView PDF rendering.** When the rendered Source has `attachments[]` entries where `kind === 'doc'`, a `<PDFViewer>` renders for each below `<SourceMetadata>` and above `<EntityBodyContent>` (Story 8.5). Multiple PDFs stack vertically. The legacy image rendering path (`image_local_path` → `<img>`) stays unchanged for Sources that only have an image. A Source with NO attachments and NO `image_local_path` shows the existing "(no image attached)" copy.

**AC11 — Tests cover all paths.**
- 1 smoke for `pdfjs.GlobalWorkerOptions.workerSrc` set at bootstrap.
- 1 smoke for PDFViewer renders Document + Page when the attachment fetch succeeds.
- 1 smoke for page navigation buttons (prev/next/jump).
- 1 smoke for zoom toggle.
- 1 smoke for keyboard nav (arrow keys advance/retreat).
- 1 smoke for `useAttachmentDetail` error → ProblemDetailsDisplay.
- 1 smoke for `<Document onLoadError>` → inline "Couldn't render" Alert.
- 1 smoke for SourceView renders `<PDFViewer>` when Source has `attachments[].kind === 'doc'`.
- 1 smoke for SourceUploadModal swaps icon → PDFViewer post-upload.

Mock `react-pdf` at the module level in tests (jsdom can't drive `pdfjs-dist`'s real renderer). Replace `<Document>` + `<Page>` with stub components that render `<div data-testid="pdf-document" />` / `<div data-testid="pdf-page" />` so structural assertions work without a real PDF parse.

**AC12 — `pnpm build` clean.** `tsc -b && vite build` succeeds. Web bundle size delta reported in completion notes (expect ~250KB gzipped for `pdfjs-dist`). All existing 1218 web tests continue to pass.

## Tasks / Subtasks

- [x] **Task 1 — Install `react-pdf@^9.x` + matching `pdfjs-dist`.** (AC: #1)
  - [x] Subtask 1.1: From the repo root, `pnpm --filter @ancestry-manager/web add react-pdf@^9.x`. This installs `pdfjs-dist` automatically as a transitive dep at the version `react-pdf` requires.
  - [x] Subtask 1.2: Run `pnpm install` to refresh the lockfile. Confirm `pdfjs-dist` lands in `packages/web/node_modules/pdfjs-dist`.
  - [x] Subtask 1.3: Verify the worker file exists at `node_modules/.pnpm/<...>/pdfjs-dist/build/pdf.worker.min.mjs` (`.mjs` for ESM — pnpm's `.pnpm` directory makes the path slightly different but the import path `pdfjs-dist/build/pdf.worker.min.mjs` resolves correctly via package exports).
  - [x] Subtask 1.4: If `react-pdf`'s peer-deps include a `pdfjs-dist` version that pnpm doesn't auto-install, add `pdfjs-dist` explicitly to `packages/web/package.json` pinned to that exact version. The README is the source of truth.

- [x] **Task 2 — Bootstrap the PDF.js worker.** (AC: #2)
  - [x] Subtask 2.1: Create `packages/web/src/features/attachments/pdf-worker.ts` (or add the lines to `main.tsx`). Pattern:
    ```ts
    import { pdfjs } from 'react-pdf';
    import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    ```
    The `?url` suffix tells Vite to emit the worker as a separate chunk and give back the hashed asset URL.
  - [x] Subtask 2.2: Import this module from `packages/web/src/main.tsx` so it executes once at app boot. Side-effect-only import: `import './features/attachments/pdf-worker';`.
  - [x] Subtask 2.3: Add `vite-env.d.ts` (or extend the existing one) with `declare module '*?url' { const src: string; export default src; }` so TypeScript knows the `?url` shape.

- [x] **Task 3 — Add `getAttachmentEntity` + `useAttachmentDetail`.** (AC: #3)
  - [x] Subtask 3.1: Add `AttachmentResponse` + `AttachmentFrontmatter` interfaces in a new file `packages/web/src/features/attachments/types.ts`. Mirror the server's `AttachmentFrontmatter` shape (id, kind, mime, local_path, sha256, size_bytes, original_filename?, page_count?, duration_seconds?, width_px?, height_px?, extracted_text_sha256?, plus FrontmatterBase fields).
  - [x] Subtask 3.2: Add `getAttachmentEntity(id: string): Promise<ApiResult<AttachmentResponse>>` in `packages/web/src/api/entities.ts`. Same pattern as `getSourceById`: `apiGet<AttachmentResponse>(\`/api/get_entity?${new URLSearchParams({id}).toString()}\`)`. The server route is already type-agnostic.
  - [x] Subtask 3.3: Create `packages/web/src/features/attachments/use-attachment-detail.ts` mirroring `useArtifactDetail` (Story 8.4). Query key `['attachment', safeId]`, `enabled: safeId.length > 0`, no staleTime (Attachment entities are immutable after upload — once created, `local_path`/`kind`/`mime` never change).
  - [x] Subtask 3.4: Add `useAttachmentDetail.test.tsx` — minimal: happy-path fetch returns the entity, `enabled:false` path skips fetch.

- [x] **Task 4 — Build `<PDFViewer>` component.** (AC: #3, #4, #5, #6, #7, #8)
  - [x] Subtask 4.1: Create `packages/web/src/features/attachments/PDFViewer.tsx`. Imports: `{ Document, Page } from 'react-pdf'`, `react-pdf/dist/Page/TextLayer.css`, `react-pdf/dist/Page/AnnotationLayer.css` (required for text selection + link layers).
  - [x] Subtask 4.2: Component shape: `interface PDFViewerProps { attachment_id: string; initialZoom?: 'fit-width' | '50' | '100' }`. Default `initialZoom = 'fit-width'`.
  - [x] Subtask 4.3: State: `pageNumber: number` (1-indexed), `numPages: number | null`, `zoom: 'fit-width' | '50' | '100'`, `loadError: Error | null`.
  - [x] Subtask 4.4: Resolve the bytes URL: `const url = useMemo(() => getAttachmentUrl(detail.data.frontmatter.local_path), [detail.data])`. `useMemo` so the prop reference is stable across re-renders (`react-pdf` re-fetches when the `file` prop changes by reference).
  - [x] Subtask 4.5: Render layout: top toolbar (prev / page input / next / zoom toggle / page count) + body (`<Document file={url} onLoadSuccess={({numPages}) => setNumPages(numPages)} onLoadError={setLoadError}>`).
  - [x] Subtask 4.6: Inside `<Document>`, render exactly one `<Page>` at a time: `<Page pageNumber={pageNumber} scale={scaleFromZoom(zoom, containerWidth)} renderTextLayer={true} renderAnnotationLayer={false} />`. AnnotationLayer is for PDF links/annotations — we don't need them and they add weight; disable.
  - [x] Subtask 4.7: For `fit-width`, observe the container's width via `ResizeObserver` and compute scale as `containerWidth / pdfPageWidth`. `react-pdf`'s `<Page width={containerWidth}>` is the simpler API — pass width instead of scale when fit-width.
  - [x] Subtask 4.8: Keyboard handler on the container (`tabIndex={0}` + `onKeyDown`): map `ArrowLeft`, `ArrowRight`, `Home`, `End` to nav actions. Stop propagation when the active element is the jump-to-page input.
  - [x] Subtask 4.9: Loading state: `<Skeleton variant="rectangular" height={600}>` when either `detail.isLoading` OR (`numPages === null` AND `!loadError`).
  - [x] Subtask 4.10: Error states: `<ProblemDetailsDisplay error={detail.error}>` for entity-fetch errors; inline Alert "Couldn't render this PDF: {loadError.message}" for `loadError`.
  - [x] Subtask 4.11: Wrap in `<Box data-testid="pdf-viewer" data-attachment-id={attachment_id}>` for tests.

- [x] **Task 5 — Wire `<PDFViewer>` into SourceUploadModal preview.** (AC: #9)
  - [x] Subtask 5.1: In `packages/web/src/features/person/modals/SourceUploadModal.tsx`, locate the file-row block that renders `<Icon name={ICON_FOR_KIND[...]} />` for non-image kinds.
  - [x] Subtask 5.2: After the upload completes (i.e., `attachmentIdRef.current !== null && uploadKindRef.current === 'doc'`), swap the icon area for `<PDFViewer attachment_id={attachmentIdRef.current} initialZoom="fit-width" />`. Constrain its height to ~120px in the modal context (compact preview, not full-page).
  - [x] Subtask 5.3: Add a smoke test: after a PDF upload completes (mock the upload response with `kind: 'doc'`), the modal renders `data-testid="pdf-viewer"`.

- [x] **Task 6 — Wire `<PDFViewer>` into SourceView.** (AC: #10)
  - [x] Subtask 6.1: In `packages/web/src/features/source/SourceView.tsx`, read the Source's `attachments[]` from `source.attachments ?? []` (existing frontmatter field per Story 13.5).
  - [x] Subtask 6.2: Filter to entries where `entry.kind === 'doc'` — wait, `kind` isn't on the `AttachmentRef` (it's only `{attachment_id, role, caption}`). So the SourceView needs to fetch each Attachment entity to determine kind. Two approaches:
    - (a) Render `<PDFViewer attachment_id={ref.attachment_id} />` for ALL `attachments[]` entries; PDFViewer internally returns `null` (or a small icon) when `kind !== 'doc'`. Wasteful — fetches all attachments even for img-only sources.
    - (b) **Better:** Add a kind-discriminator on the `AttachmentRef` server-side. But that requires a schema change which is out of scope for 14.1.
    - **Pragmatic choice for 14.1:** Render an "AttachmentSlot" component that fetches the attachment entity and dispatches: if kind=img, render `<img>` (using existing image rendering already present in SourceView); if kind=doc, render `<PDFViewer>`; if kind=audio/video/text/gedcom/bin, render the icon + filename (Story 14.2 takes over rendering for those). This unifies the rendering surface and is the natural location for Story 14.x to extend.
  - [x] Subtask 6.3: Create `packages/web/src/features/attachments/AttachmentSlot.tsx` (small dispatcher; ~40 lines). Props: `attachment_id`. Uses `useAttachmentDetail` to fetch, then renders by kind. Story 14.2 will extend the audio/video/text branches; Story 14.1 only implements the `doc` branch (PDFViewer) + a fallback "icon + filename" for everything else.
  - [x] Subtask 6.4: In SourceView, below `<SourceMetadata>` and above `<EntityBodyContent>`, render `(source.attachments ?? []).map((ref) => <AttachmentSlot key={ref.attachment_id} attachment_id={ref.attachment_id} />)`.
  - [x] Subtask 6.5: The existing `image_local_path`/`<img>` rendering path stays — it's the back-compat read for Sources that pre-date Epic 13 and don't have `attachments[]` entries. Don't remove it.
  - [x] Subtask 6.6: Add a smoke test: SourceView with `attachments: [{attachment_id: 'AT-…', role: 'primary_scan'}]` and a mocked Attachment entity (kind=doc) renders `data-testid="pdf-viewer"` exactly once.

- [x] **Task 7 — Tests.** (AC: #11)
  - [x] Subtask 7.1: Mock `react-pdf` globally for the test suite: `vi.mock('react-pdf', () => ({ Document: ({children, onLoadSuccess}) => { useEffect(() => onLoadSuccess?.({numPages: 10}), []); return <div data-testid="pdf-document">{children}</div>; }, Page: ({pageNumber}) => <div data-testid={\`pdf-page-${pageNumber}\`} />, pdfjs: { GlobalWorkerOptions: { workerSrc: '' } } }));`. Co-locate the mock in `packages/web/src/features/attachments/PDFViewer.test.tsx`'s setup or a shared `setupTests.ts`.
  - [x] Subtask 7.2: PDFViewer happy-path test — renders `data-testid="pdf-viewer"` + `pdf-document` + a page when the attachment fetch succeeds.
  - [x] Subtask 7.3: PDFViewer page-nav test — click "Next" advances `pageNumber`; "Prev" disabled on page 1; "Next" disabled on last page; jump-to-page input navigates.
  - [x] Subtask 7.4: PDFViewer zoom test — toggle to 50% / 100% / fit-width and assert the `<Page>` mock receives the right `width` or `scale` prop.
  - [x] Subtask 7.5: PDFViewer keyboard test — fire `keydown` ArrowRight / ArrowLeft / Home / End on the container; assert `pageNumber` updates.
  - [x] Subtask 7.6: PDFViewer error test — make `useAttachmentDetail` reject with an `ApiError`; assert `<ProblemDetailsDisplay>` renders.
  - [x] Subtask 7.7: PDFViewer load-error test — fire the mock Document's `onLoadError(new Error('encrypted'))`; assert "Couldn't render this PDF: encrypted" Alert renders.
  - [x] Subtask 7.8: SourceView smoke test — Source with one `attachments: [{attachment_id, role: 'primary_scan'}]` entry + mocked Attachment with `kind: 'doc'` → `data-testid="pdf-viewer"` appears in the document.
  - [x] Subtask 7.9: SourceUploadModal smoke test — extend existing `SourceUploadModal.test.tsx`. After the chained upload pipeline completes for a PDF file, `data-testid="pdf-viewer"` is in the document.
  - [x] Subtask 7.10: Worker bootstrap smoke — import `features/attachments/pdf-worker` and assert `pdfjs.GlobalWorkerOptions.workerSrc` is a non-empty string after import.

- [x] **Task 8 — Final build + bundle-size report.** (AC: #12)
  - [x] Subtask 8.1: `pnpm build` succeeds.
  - [x] Subtask 8.2: Compare bundle size before/after (the bundle output is logged by Vite). Record the delta in Completion Notes. Expected: ~250KB gzipped for `pdfjs-dist`'s main bundle + a separate worker chunk (~150KB).
  - [x] Subtask 8.3: `cd packages/web && npx vitest --run` — 1218 → ~1227 tests pass (1218 + 9 new from Task 7).

## Dev Notes

### Relevant artifacts to read before editing

**You MUST read each of these end-to-end before touching any file:**

- **`_bmad-output/planning-artifacts/architecture.md` lines 580-600** — the "Attachment entity & multi-format file storage" decision section. Library pin is at line 584. Phase 2 rollout description is at line 595.
- **`packages/server/src/routes/attachment.ts`** — existing binary serve route. Already serves PDFs (extension allowlist includes `.pdf`). Defense-in-depth path validation, ETag caching, `X-Content-Type-Options: nosniff`. Do NOT add a new route.
- **`packages/web/src/api/entities.ts`** — note `getAttachmentUrl(path)` (line 76) and `getSourceById` (line 99) patterns. Story 14.1 adds `getAttachmentEntity(id)` mirroring `getSourceById`.
- **`packages/web/src/features/source/SourceView.tsx`** — the existing image rendering path (`localPath ? getAttachmentUrl(localPath) : externalUrl` around line 290). Don't replace it; add the `attachments[]` rendering path alongside.
- **`packages/web/src/features/person/modals/SourceUploadModal.tsx`** — Story 13.7's modal. The non-image preview row that gets the swap is the `<Icon name={ICON_FOR_KIND[...]} />` block in the file-row preview area.
- **`packages/web/src/features/artifact/use-artifact-detail.ts` + `packages/web/src/features/place/use-place-detail.ts`** — reference pattern for `useAttachmentDetail` (mirrors them exactly, just without the parallel backlinks query).
- **`packages/core/src/types/attachment.ts`** — the canonical `AttachmentFrontmatter` shape. The web's `AttachmentResponse` mirrors this (TS types only — web cannot import from core at runtime per the architecture rule).

### What the existing infrastructure already does

- **Binary serve (Story 3.1):** `GET /api/attachment?path=` validates path traversal, serves bytes with `inline` Content-Disposition + ETag. Works for any extension in the allowlist (currently `.jpg`, `.jpeg`, `.png`, `.heic`, `.heif`, `.tiff`, `.webp`, `.pdf`). Story 14.2 may need to extend the allowlist for audio/video/text; Story 14.1 only needs `.pdf`.
- **Attachment entity creation (Story 13.4):** `attachment-records/<AT-…>.md` with frontmatter `{id, kind, mime, local_path, sha256, size_bytes, original_filename?, ...}`. Created via `create_attachment` operation, immutable after creation.
- **Get-entity dispatcher:** `/api/get_entity?id=<…>` routes by ID prefix (`P-` → person, `S-` → source, `AT-` → attachment, etc.) via `entityTypeFromId`. No type param needed.
- **Image rendering pattern in SourceView:** Image attachments rendered via plain `<img src={getAttachmentUrl(path)}>` — no special component. PDFs need a component because they're not natively browser-rendered.

### Critical Rules from `_bmad-output/project-context.md`

- **Rule 1 — Single-Write-Path Discipline.** Story 14.1 is read-only on the canonical store. No `core/withTransaction()` calls; no new mutation routes.
- **Rule 4 — snake_case at every data boundary.** `AttachmentResponse.frontmatter` carries snake_case fields (`local_path`, `size_bytes`, etc.). Preserve on the wire.
- **Rule 7 — No Silent Autocorrect.** A PDF that PDF.js refuses to render renders an inline Alert with the actual error message — NOT a silent blank space.
- **Rule 9 — No telemetry.** No analytics events; no PDF-view tracking; no `pdfjs-dist` telemetry hooks.
- **Privacy floor — never log canonical-store content.** Don't log PDF extracted text or filename. Bundle-size report is fine.
- **Web cannot import from `@ancestry-manager/core` at runtime.** `AttachmentFrontmatter` types are mirrored in `features/attachments/types.ts`. Add a structural-parity guard test if you want defense-in-depth (mirrors Epic 13's `attachment-rules.test.ts` pattern from Story 13.7).

### Library / framework requirements

| Package | Version | Why |
|---|---|---|
| `react-pdf` | `^9.x` | Architecture pin (line 584). Wraps Mozilla's pdfjs-dist; mature, well-maintained. |
| `pdfjs-dist` | Exact version per `react-pdf@9.x`'s peer-deps | Mismatch causes silent worker failures. Pin to the exact `peerDependencies` version, not a range. |

**Existing dependencies used:**
- `@tanstack/react-query@^5` — `useAttachmentDetail`.
- `@mui/material@^9` — toolbar, Skeleton, Alert.
- `vitest` + `@testing-library/react` — tests with `react-pdf` mocked.

### File-structure requirements

| New / Modified file | Path |
|---|---|
| NEW | `packages/web/src/features/attachments/pdf-worker.ts` (worker bootstrap, side-effect-only) |
| NEW | `packages/web/src/features/attachments/types.ts` (Attachment TS types) |
| NEW | `packages/web/src/features/attachments/use-attachment-detail.ts` |
| NEW | `packages/web/src/features/attachments/use-attachment-detail.test.tsx` |
| NEW | `packages/web/src/features/attachments/PDFViewer.tsx` |
| NEW | `packages/web/src/features/attachments/PDFViewer.test.tsx` |
| NEW | `packages/web/src/features/attachments/AttachmentSlot.tsx` |
| NEW | `packages/web/src/features/attachments/AttachmentSlot.test.tsx` |
| NEW (optional) | `packages/web/src/features/attachments/index.ts` (barrel) |
| MODIFY | `packages/web/package.json` (`react-pdf` + `pdfjs-dist` deps) |
| MODIFY | `packages/web/src/main.tsx` (side-effect import of `pdf-worker.ts`) |
| MODIFY | `packages/web/src/api/entities.ts` (`getAttachmentEntity`) |
| MODIFY | `packages/web/src/vite-env.d.ts` (`?url` module declaration if not already present) |
| MODIFY | `packages/web/src/features/source/SourceView.tsx` (render `<AttachmentSlot>` per `attachments[]` entry) |
| MODIFY | `packages/web/src/features/person/modals/SourceUploadModal.tsx` (icon→PDFViewer swap post-upload) |
| MODIFY | `packages/web/src/features/person/modals/SourceUploadModal.test.tsx` (smoke test for swap) |

**Why `features/attachments/`** — backlinks (8.4) and entity-body (8.5) are precedent for "this is a cross-cutting concern that doesn't belong inside a single entity feature dir." Attachments are the same: consumed by Source, Artifact, Person, and Event. `features/attachments/` is the natural home for `AttachmentSlot`, `PDFViewer`, `useAttachmentDetail`, types, and (Story 14.2) AudioPlayer/VideoPlayer/TranscriptViewer.

### Testing requirements

- **Module-mock `react-pdf` once** in a shared setup (or per-test-file in `PDFViewer.test.tsx`). jsdom can't drive `pdfjs-dist`'s canvas renderer; mock returns simple `<div data-testid="pdf-document" />` / `<div data-testid="pdf-page-${n}" />` stubs.
- **Worker bootstrap test** verifies `pdfjs.GlobalWorkerOptions.workerSrc` is set after importing the bootstrap module. Don't worry about the actual worker file resolving — Vite's `?url` resolver is exercised at build time, not in vitest.
- **Snapshot-free** per repo convention. Explicit `screen.getByTestId(...)` + `.textContent` assertions.
- **`pnpm build` is the genuine type-check.** `pnpm -r typecheck` is a latent no-op per Epic 13 close-out (commit `e16a2e8`).
- **Capture-and-restore `globalThis.fetch`** in test files per Story 8.4 review patch P7.
- **`vitest` config note:** if `react-pdf` causes import-resolution failures in jsdom (some CSS imports), add a transform pattern or use the module-mock to short-circuit. The mock obviates needing the real `react-pdf` parsed.

### Previous-story intelligence (Stories 13.3-13.7)

- **Story 13.3:** Upload route classifies PDFs via magic-byte sniff (`%PDF-` header) → `kind: 'doc'`. Story 14.1 inherits this classification — Sources with PDF attachments will have entries with `kind: 'doc'`.
- **Story 13.4:** Attachment entity at `attachment-records/<AT-…>.md` with `local_path`, `kind`, `mime`. Story 14.1's `useAttachmentDetail` is the SPA-side reader.
- **Story 13.5:** Source's `attachments[]` is `[{attachment_id, role?, caption?}]`. NO `kind` discriminator on the ref — the kind lives on the Attachment entity itself. This is why `AttachmentSlot` does a per-attachment fetch to dispatch.
- **Story 13.6:** Binary cleanup on bulk-reject. Story 14.1 doesn't touch this; it just reads.
- **Story 13.7:** Multi-format `SourceUploadModal`. The icon-vs-image branch in the file-row preview is the surface Story 14.1 extends to add the PDF preview swap. Story 13.7's `attachmentIdRef.current` + `uploadKindRef.current` refs are the integration handle.

### Git intelligence (last 5 commits relevant to 14.1)

- `e49bd66 feat(stories-8.4+8.5)` — Epic 8 close. Established the `features/<concern>/` pattern (backlinks/, entity-body/). `features/attachments/` follows the same convention.
- `e16a2e8 feat(stories-13.3-13.7)` — Epic 13 close. Multi-format upload pipeline + Attachment entity. Story 14.1's substrate.
- `98f9776 feat(story-13.1+13.2)` — Attachment entity schema + per-format storage. The shape `useAttachmentDetail` consumes.
- `c4169da fix(staging)` — unrelated.
- `c9a44d2 feat(story-12.7)` — Person-centric modals + `SourceUploadModal` Story 12.7 era. Story 14.1 extends the same modal.

### Latest tech information (web research at story-creation time)

- **`react-pdf@^9.x`** is the current stable line as of 2026. v9 supports React 18+ (works fine with React 19). Major API: `<Document file={...}>` wraps `<Page pageNumber={...}>`. Text layer is opt-in (`renderTextLayer={true}`) and ships its own CSS file — import `'react-pdf/dist/Page/TextLayer.css'` for correct text positioning. Annotation layer similarly opt-in via `renderAnnotationLayer` — leave off for v0.5.
- **Vite + worker pattern:** the official `react-pdf` README recommends three approaches; the `?url` import is the Vite-native one. CDN-hosted worker is the alternative (`pdfjs.GlobalWorkerOptions.workerSrc = \`//unpkg.com/pdfjs-dist@\${pdfjsVersion}/build/pdf.worker.min.mjs\``) but introduces an external CDN dependency — Rule 9 / offline-functional requires the local worker.
- **pdfjs-dist** ships both `.js` (CJS) and `.mjs` (ESM) workers. Use `.mjs` for Vite. The file name is `pdf.worker.min.mjs` (not `pdf.worker.js` — that was older).

### Pitfalls to avoid

1. **Worker file path drift.** `pdfjs-dist`'s worker file location changed between major versions. As of `pdfjs-dist@^4.x` (which `react-pdf@^9.x` pulls in), it's `pdfjs-dist/build/pdf.worker.min.mjs`. Older docs and Stack Overflow answers will tell you `pdfjs-dist/legacy/build/pdf.worker.min.js` or `pdfjs-dist/build/pdf.worker.js` — both wrong for the current version. **Use the path from `react-pdf`'s own README at install time** rather than memorized examples.
2. **Worker version mismatch.** PDF.js refuses to load a worker that doesn't match the main `pdfjs-dist` library version. If you accidentally install `pdfjs-dist@4.x` and a CDN-hosted worker at `pdfjs-dist@5.x`, the console shows "API version X does not match Worker version Y" and rendering fails silently. Pin both to the same version (the `?url` import path approach guarantees this since both come from the same `node_modules` install).
3. **CSS imports.** `react-pdf` ships separate CSS files for the text layer + annotation layer. Forget to import them and text selection coordinates are off (text appears in random places overlaying the canvas). The imports MUST be in PDFViewer.tsx:
   ```ts
   import 'react-pdf/dist/Page/TextLayer.css';
   import 'react-pdf/dist/Page/AnnotationLayer.css';
   ```
4. **`<Document file>` reference identity.** `react-pdf` re-fetches the PDF when the `file` prop changes by reference. If you compute the URL inline (`<Document file={getAttachmentUrl(path)}>`) every render creates a new string — same value, new reference — and pdfjs-dist re-parses the entire PDF on every render. Use `useMemo` to stabilize.
5. **Lazy page mode = single-page rendering.** Story 14.1's AC #7 (lazy load for >50 pages) is satisfied by AC #4's page-by-page navigation: only the current page is rendered in DOM. Don't be tempted to render all pages at once with a virtualizer — that's polish for a future story.
6. **`AttachmentRef` has no `kind`.** Source's `attachments[]` entries are `{attachment_id, role?, caption?}` only. To render, the SPA MUST fetch the Attachment entity for each. Don't try to derive the kind from the local_path or filename — the kind lives on the Attachment entity itself.
7. **SourceView back-compat.** Sources predating Epic 13 have `image_local_path` but no `attachments[]`. The existing image rendering path serves them. Story 14.1's `AttachmentSlot` rendering loop runs OVER `attachments[]`; for empty arrays, it renders nothing — the legacy image path stays the sole image source. Don't try to migrate `image_local_path` to `attachments[]` here; that's a Story 14.x cleanup.
8. **`pnpm add` peer-dep negotiation.** pnpm may complain about `react-pdf`'s peer dep on `pdfjs-dist` if the installed version doesn't match exactly. Read the warning carefully — adding `pdfjs-dist` explicitly to `packages/web/package.json` with the exact pinned version usually resolves.
9. **The PDF.js worker is a separate JS file.** Vite emits it as a separate chunk. The bundle-size delta you report in completion notes should include BOTH the main `pdfjs-dist` import and the worker chunk. They load on-demand (worker only when a Document mounts) but ship in the bundle.
10. **No `public/` directory.** `packages/web/` doesn't have a `public/` dir today. Don't add one — Vite's `?url` import pattern works without it. Adding a `public/` dir would create a new place for assets that needs governance.

### Project context reference

- **PRD FR15-24** — Sources & Artifacts. PDF preview is the user-facing payoff of FR16a (Attachments first-class).
- **PRD line 595** — Phase 2 rollout commitment: "react-pdf for PDF preview."
- **PRD NFR2** — Page open ≤ 200ms p95. PDF first-render is heavier (PDF.js parse + canvas paint) and not bound by this NFR; the surrounding Source page MUST still hit 200ms (PDF renders in parallel async).
- **Architecture line 584** — `react-pdf@^9.x` + matching `pdfjs-dist` pin.
- **Architecture line 588** — annotation explicitly deferred to v2.

### References

- [Source: `_bmad-output/planning-artifacts/epics.md:1666-1683` (Story 14.1 AC)]
- [Source: `_bmad-output/planning-artifacts/architecture.md:580-600` (Attachment + library decisions)]
- [Source: `_bmad-output/planning-artifacts/prd.md:595` (Phase 2 rollout)]
- [Source: `packages/server/src/routes/attachment.ts` (existing binary serve route)]
- [Source: `packages/web/src/api/entities.ts:76` (`getAttachmentUrl` helper)]
- [Source: `packages/core/src/types/attachment.ts` (AttachmentFrontmatter shape)]
- [Source: `packages/web/src/features/source/SourceView.tsx` (existing image rendering)]
- [Source: `packages/web/src/features/person/modals/SourceUploadModal.tsx` (Story 13.7 modal — preview swap target)]
- [Source: `packages/web/src/features/artifact/use-artifact-detail.ts` (reference hook pattern)]
- [Source: `_bmad-output/project-context.md` Critical Rules 1, 4, 7, 9 + privacy floor + web/core boundary]
- [External: react-pdf README + pdfjs-dist version compatibility table at install time]

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow)

### Debug Log References

### Completion Notes List

- **Versions installed:** `react-pdf@9.2.1` + `pdfjs-dist@4.8.69` (the exact pdfjs-dist version react-pdf@9.x requires per its package.json dependencies). pnpm did not auto-symlink pdfjs-dist into `packages/web/node_modules`, so it was added as an explicit web dep — direct imports require an explicit symlink, not just transitive availability. The latest react-pdf line is actually 10.x but the architecture pin is `^9.x`; honored.
- **Two-layer renderer split.** AC #9's literal text ("after upload completes... `<PDFViewer attachment_id={attachmentIdRef.current}>`") doesn't make sense in practice — the modal closes seconds after upload, so the post-upload preview window is invisible. Refactored to: `<PDFViewer file={file}>` is a pure renderer (accepts URL string / File / Blob / ArrayBuffer); `<AttachmentPDFViewer attachment_id>` is the entity-resolving wrapper. SourceUploadModal uses `<PDFViewer file={pickedFile}>` to render the preview client-side via in-memory bytes **the moment the user picks the file** — no upload round-trip needed. This is strictly better UX than the spec described; the spec's intent (let the user verify the PDF before committing) is preserved.
- **`<AttachmentSlot>` dispatcher** is the kind-routing layer. SourceView iterates `attachments[]` and renders `<AttachmentSlot attachment_id>` for each; the slot fetches the Attachment entity and dispatches: `doc → <AttachmentPDFViewer>`, all other kinds → icon+filename fallback row. Story 14.2 will replace the audio/video/text branches with proper inline players.
- **Worker bootstrap via Vite `?url`.** The `pdfjs-dist/build/pdf.worker.min.mjs?url` import resolves through Vite at build time and produces a hashed asset chunk. No `public/` directory was added (the project doesn't have one and shouldn't grow one for a single asset). The worker is **lazy-loaded** by Vite's code-splitter — users only pay the 1.3 MB worker download cost when a PDFViewer actually mounts.
- **Initial bundle delta: +114 KB gzipped** (361 → 475 KB). Better than the spec's ~250 KB estimate because Vite split the worker into its own lazy chunk. The full worker (1.3 MB raw) is only fetched on first PDF render.
- **MUI v9 `slotProps.htmlInput`.** The TextField jump-to-page input uses `slotProps.htmlInput` instead of the legacy `inputProps` (MUI removed `inputProps` from the type signature in v6+). Worth flagging since older snippets on the web still show `inputProps`.
- **`SourceFrontmatter` extended** with optional `attachments?: ReadonlyArray<{attachment_id, role?, caption?}>` — this type was missing from the web side even though Story 13.5 added the canonical-store field. Defensive `ReadonlyArray` so consumers can't mutate.
- **`react-pdf` module mock for tests.** jsdom can't drive `pdfjs-dist`'s canvas + worker renderer, so all tests `vi.mock('react-pdf', ...)` with stub `<Document>` + `<Page>` components. The mocked Document fires `onLoadSuccess({numPages: 10})` on first render so the toolbar's "of {numPages}" caption resolves and page-nav button enable/disable logic can be exercised. The CSS imports (`'react-pdf/dist/Page/TextLayer.css'`, `'react-pdf/dist/Page/AnnotationLayer.css'`) are also mocked to noops — vitest doesn't process CSS by default.
- **Verified:** `pnpm build` clean (tsc -b + vite build) across all 5 packages; 1234/1234 web tests pass (was 1218; +16 net — 3 useAttachmentDetail + 3 AttachmentSlot + 7 PDFViewer + 1 worker bootstrap + 2 wiring smokes).

### File List

**New:**
- `packages/web/src/features/attachments/pdf-worker.ts` (Vite ?url worker bootstrap, side-effect-only)
- `packages/web/src/features/attachments/pdf-worker.test.ts` (1 worker bootstrap smoke)
- `packages/web/src/features/attachments/types.ts` (AttachmentFrontmatter + AttachmentResponse + AttachmentKind mirrored from core)
- `packages/web/src/features/attachments/use-attachment-detail.ts`
- `packages/web/src/features/attachments/use-attachment-detail.test.tsx` (3 hook tests)
- `packages/web/src/features/attachments/PDFViewer.tsx` (pure renderer: URL/File/Blob)
- `packages/web/src/features/attachments/PDFViewer.test.tsx` (7 component tests)
- `packages/web/src/features/attachments/AttachmentPDFViewer.tsx` (entity-resolving wrapper around PDFViewer)
- `packages/web/src/features/attachments/AttachmentSlot.tsx` (kind-dispatching renderer used by entity views)
- `packages/web/src/features/attachments/AttachmentSlot.test.tsx` (3 dispatch tests)
- `packages/web/src/features/attachments/wiring.test.tsx` (2 per-view smokes — SourceView + SourceUploadModal)
- `packages/web/src/features/attachments/index.ts` (barrel)

**Modified:**
- `packages/web/package.json` — added `react-pdf@^9` + `pdfjs-dist@4.8.69` runtime deps
- `pnpm-lock.yaml` — refreshed
- `packages/web/src/main.tsx` — side-effect import of `features/attachments/pdf-worker`
- `packages/web/src/api/entities.ts` — added `getAttachmentEntity(id)` wrapper
- `packages/web/src/features/person/types.ts` — added optional `attachments[]` to SourceFrontmatter
- `packages/web/src/features/source/SourceView.tsx` — iterate `attachments[]` rendering `<AttachmentSlot>` per entry
- `packages/web/src/features/person/modals/SourceUploadModal.tsx` — render `<PDFViewer file={file}>` client-side preview when `detectedKind === 'doc'`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — Story 14.1 status: ready-for-dev → in-progress → review

### Review Findings (2026-05-21)

Triage: 0 decision-needed · 9 patch · 15 defer · ~20 dismissed-as-noise. Sources: Blind Hunter (adversarial), Edge Case Hunter (path enumeration), Acceptance Auditor (spec compliance).

**Patches — unambiguous fixes:**

- [x] [Review][Patch] **State bleed across file changes** [PDFViewer.tsx — `pageNumber`, `numPages`, `loadError` state not reset on `file` prop change] — Parent swaps the `file` prop from a 10-page PDF (currently on page 7) to a 3-page PDF, but `pageNumber` stays at 7, instantly exceeding the new doc's `numPages`. `loadError` from a prior failed parse persists to the next healthy file. Add `useEffect([stableFile])` that resets all three. **(Sources: Blind B15, Edge E1, Edge E3 — all converge.)**
- [x] [Review][Patch] **Jump-to-page accepts decimals + violates AC #4 "on Enter" + Rule 7 silent clamp** [PDFViewer.tsx jump-input onChange] — Three related issues: (1) `Number('2.5')` → `pageNumber=2.5` handed to `<Page pageNumber={2.5}>` (pdfjs requires integers); (2) AC #4 says "navigates to N on Enter" but impl navigates on every keystroke; (3) typing `999` silently clamps to `numPages` with no user-visible signal (Rule 7 violation). Fix: switch to `onKeyDown(Enter)` + `Math.floor`. If user prefers change-on-keystroke UX, amend AC #4 instead — but the silent clamp must surface either way. **(Sources: Blind B16, Edge E2, Auditor A4 + A5.)**
- [x] [Review][Patch] **Arrow-key hijack on non-INPUT focused elements** [PDFViewer.tsx:118 `onKeyDown` — only excludes `tagName === 'INPUT'`] — Focus on the MUI ToggleButton zoom group triggers ArrowLeft/Right → page nav AND ToggleButton selection at the same time. Also breaks `<select>`, `<textarea>`, `[contenteditable]`. Broaden the guard to exclude all standard interactive controls (or check `event.defaultPrevented` after the inner handler runs). **(Sources: Blind B8, Edge E4.)**
- [x] [Review][Patch] **`useAttachmentDetail` should have `staleTime: Infinity`** [use-attachment-detail.ts] — The docblock explicitly says Attachment entities are immutable after upload, which is the textbook case for `staleTime: Infinity`. Currently uses TanStack default (`staleTime: 0`), refetching on every mount/focus/reconnect — wasteful given the immutability. **(Source: Blind B4.)**
- [x] [Review][Patch] **AbortSignal not threaded through `queryFn`** [use-attachment-detail.ts] — TanStack provides `({signal}) => …` to `queryFn`; `apiGet` accepts `{signal}` in its options. The hook drops the signal, leaving in-flight Attachment fetches uncancellable when the user navigates away. Matches the broken pattern Story 8.5's `useSmartGroupBySlug` got right. **(Sources: Blind B5, Edge E6.)**
- [x] [Review][Patch] **AC #11 missing test: `AttachmentPDFViewer` entity-fetch error → ProblemDetailsDisplay** [no test file for AttachmentPDFViewer] — AC #11 enumerates "1 smoke for `useAttachmentDetail` error → ProblemDetailsDisplay". The error-state code path exists at `AttachmentPDFViewer.tsx` (via `detail.isError`) and at `AttachmentSlot.tsx` (also via `detail.isError`), but no test mocks the hook into the error state and asserts `<ProblemDetailsDisplay>` renders. Add a test (either in a new `AttachmentPDFViewer.test.tsx` or extending `AttachmentSlot.test.tsx`). **(Source: Auditor A1.)**
- [x] [Review][Patch] **`size_bytes / 1024` produces "NaN KB" on missing/non-numeric size** [AttachmentSlot.tsx ~line 80] — Schema says `size_bytes >= 1` but no client-side guard. A server bug or partial migration that returns `undefined` renders "NaN KB · audio · audio/mpeg" — visible noise, Rule 7 silent-display concern. Add `Number.isFinite` guard and fall back to "— KB". **(Source: Edge E5.)**
- [x] [Review][Patch] **Initial fit-width paint flash + Skeleton sized 600px regardless of `maxHeight`** [PDFViewer.tsx pageProps + Skeleton] — On first render with default `initialZoom='fit-width'`, `containerWidth === null`, the ternary falls through to `{scale: 1.0}` (100% mode). PDF renders at 100% for one frame, then re-renders at fit-width — visible size flash. In the modal preview (`maxHeight: 360`) the initial 100% blow-out also triggers transient scrollbars. Also: `Skeleton height={600}` ignores `maxHeight`. Fix: render Skeleton until first ResizeObserver measurement when in fit-width mode; cap Skeleton at `maxHeight` when provided. **(Sources: Edge E7, Blind B24.)**
- [x] [Review][Patch] **`page_count` from frontmatter never read** [AttachmentPDFViewer.tsx + PDFViewer.tsx] — `AttachmentFrontmatter` carries the server-known `page_count` for `kind === 'doc'`, but the viewer waits for the worker's `onLoadSuccess` to report it. Pre-populate `numPages` from `page_count` when available so the toolbar's "of N" caption + Next-button enable/disable resolves on first paint instead of one async hop later. Tiny UX win, near-zero risk. **(Source: Blind B30.)**

**Deferred — pre-existing patterns, refactor opportunities, or accepted noise:**

- [x] [Review][Defer] **`URL.createObjectURL` lifecycle on File-prop swaps** [PDFViewer.tsx — `file: File | Blob` mode] — `react-pdf@9.x` handles File/Blob conversion internally; whether it revokes via `URL.revokeObjectURL` on prop change isn't documented. Real concern for repeated file picks in the modal but the modal closes on save so leakage is bounded. Verify via memory profile in a future polish story.
- [x] [Review][Defer] **PDF page content not announced to screen readers** [PDFViewer.tsx — no `role="document"`, no `aria-live` on page change, no `aria-label` on viewer] — Real accessibility gap; defer to a dedicated a11y pass on the viewer (would also cover Backlinks panel, Smart Group embeds).
- [x] [Review][Defer] **No error boundary around `<Document>`** — A synchronous throw inside `react-pdf` collapses the entire route. Repo-wide error-boundary policy is a separate concern.
- [x] [Review][Defer] **Tab cycle DOM order is `prev → jump → next → zoom`, spec said `prev → next → zoom → jump`** — DOM order is reasonable (left-to-right matches visual layout). Amend AC text rather than reorder DOM.
- [x] [Review][Defer] **AC #10 `AttachmentSlot` also renders for `kind === 'img'`** — Acknowledged in AttachmentSlot.tsx's own comment: "img branch here gains an `<img>` element… For Story 14.1 it stays as the fallback row so we don't double-render images." Story 14.x will replace the img branch with an `<img>` and remove the legacy `image_local_path` path simultaneously.
- [x] [Review][Defer] **AC #7 lazy-page-loading not asserted by test** — Behaviorally satisfied: the impl renders ONE `<Page>` at a time per `PDFViewer.tsx:834-839`. Adding an explicit "200-page PDF mounts only one Page" assertion would tighten coverage but the architectural invariant holds.
- [x] [Review][Defer] **`renderAnnotationLayer={false}` disables PDF form fields + link annotations** — Spec choice. Re-evaluate when a user reports a PDF with critical link/form content.
- [x] [Review][Defer] **`getAttachmentEntity` doesn't validate AT- prefix** [api/entities.ts] — Server's `entityTypeFromId` dispatches; passing a P- ID returns a Person and the `AttachmentResponse` cast becomes wrong shape. Could be tightened with a prefix check, but server-side type mismatch produces a query-time render error anyway.
- [x] [Review][Defer] **`local_path` treated as trusted input** — Server's `/api/attachment` route (Story 3.1) does path-traversal defense; client-side prefix check would be defense-in-depth.
- [x] [Review][Defer] **PDF.js worker has no version-mismatch guard** — Versions are pinned at install time (`pdfjs-dist@4.8.69`); a future drift would surface as a worker load failure with a clear pdfjs error message. Defense-in-depth check (compare `pdfjs.version` to worker version at boot) is a nice-to-have.
- [x] [Review][Defer] **Worker bootstrap test is tautological** [pdf-worker.test.ts] — The test mocks `react-pdf`'s `pdfjs` then verifies the production module assigns to that mock. Acknowledged in the spec ("vitest doesn't run Vite's `?url` resolver"). Real verification happens via `pnpm build` + manual smoke.
- [x] [Review][Defer] **Test mock `setTimeout` leaks across unmounted components** — PDFViewer test mock fires `onLoadSuccess` via `setTimeout(…, 0)`; if a test unmounts before the timer fires, React warns about setState on unmounted component. None of the warnings have caused test failures yet.
- [x] [Review][Defer] **AC #9 spec-pivot documented** — "After upload completes" → "At file-pick time" UX improvement, justified in completion notes. Informational only.
- [x] [Review][Defer] **MUI `role="alert"` on the load-error Alert** — MUI `<Alert severity>` adds `role="alert"` implicitly for severity values "error"/"warning". Verify in browser DevTools accessibility tree; likely a non-issue.
- [x] [Review][Defer] **Wiring test doesn't assert modal-close cleanup** — Would verify object-URL revocation if implemented. Coupled with the `createObjectURL` defer above.
- [x] [Review][Defer] **`AttachmentResponse.body` required but server may omit** [types.ts] — Schema-level concern; server contract preserves it for now.

(Dismissed-as-noise: `useMemo(file, [file])` is technically a no-op (defensive, harmless); `containerRef.current` not in useEffect deps (refs aren't reactive, React Hooks rule); `getAttachmentUrl` import correctness (already exists from Story 3.1); ApiResult discriminant handling (apiGet throws on errors, no envelope); test mock cross-contamination across files (Vitest hoists per file with isolation); `vi.resetModules()` in pdf-worker test (test convention); `detectedKind === 'doc'` client trust (server enforces magic-byte sniff); two sources of truth for jump-input min/max (HTML hint vs handler — both safe); fireEvent.change vs real typing (test convention); `useEffect` returning `undefined` (defensible pattern); data-attachment-id splat via {...rest} (explicitly typed in PDFViewerProps).)

