# Epic 13 (Attachments Foundation) — Manual Verification Script

End-to-end manual smoke-test runbook for Epic 13. Groups checks by user flow rather than by story so you can run it end-to-end in the SPA. Stories covered: 13.1 (KIND_RULES) · 13.2 (data migration) · 13.3 (magic-byte sniff) · 13.4 (`create_attachment`) · 13.5 (`attach_to_entity` refinement) · 13.6 (`_batch_id` chaining) · 13.7 (`SourceUploadModal` multi-format UI).

Assumes dev server + web up:

```
pnpm --filter @ancestry-manager/server dev
pnpm --filter @ancestry-manager/web dev
```

with a fresh `data/` repo and at least one Person to attach Sources to.

---

## 0. Prep (one-time)

- Confirm `data/` is a git repo with at least one Person.
- Have these test files on hand:
  - `scan.jpg` (a real JPEG ≤ 50 MB)
  - `cert.pdf` (a real PDF ≤ 100 MB)
  - `clip.mp3` (a real MP3 ≤ 200 MB)
  - `interview.mp4` (a real MP4 ≤ 500 MB)
  - `tree.ged` (a real GEDCOM 7 file)
  - `notes.txt` (any plain text ≤ 25 MB)
  - `fake.jpg` — a PDF renamed to `.jpg` (for magic-byte sniff test)
  - `big.pdf` — a file synthetically over 100 MB (`head -c 110000000 /dev/urandom > big.pdf` is fine)

## 1. Image upload — back-compat (Stories 13.4 / 13.5 / 13.6 / 13.7 + legacy `image_local_path`)

1. Open a Person → click "Add source" → SourceUploadModal opens.
2. Drag-drop `scan.jpg`. **Expect:** dataUrl thumbnail renders in the file row (img branch).
3. Type a title → Continue → Save source.
4. Open the Review queue tab. **Expect:** 4 rows grouped by one `batch_id`:
   - `upload_attachment` (write-only, no staged row)
   - `create_attachment` (kind=img)
   - `create_source` (its own batch_id — accepted divergence per Story 13.7 completion notes)
   - `attach_to_entity` (role=primary_scan)
5. Approve all. On disk: `attachments/img/<AT-…>.jpg` exists, Source's frontmatter has BOTH `image_local_path` AND `attachments: [{attachment_id, role: primary_scan}]`.

## 2. PDF upload — the headline Story 13.7 path

1. Reopen the modal → drag-drop `cert.pdf`.
2. **Expect:** non-image preview — `picture_as_pdf` icon + filename + size · "PDF / document" · `application/pdf`. **No** image thumbnail.
3. Save. In the Review queue: same chained shape as #1 but `create_attachment.kind=doc`, `attach_to_entity.role=primary_scan`, and `create_source` payload has **no `image_local_path`** (PDF → no legacy dual-write).
4. Approve. On disk: `attachments/doc/<AT-…>.pdf`. Source frontmatter: only `attachments[]`, no `image_local_path`.

## 3. Audio + video — kind→role mapping (Story 13.5)

1. Upload `clip.mp3` → confirm `attach_to_entity.role === "audio_clip"` in the staged write detail.
2. Upload `interview.mp4` → confirm `role === "video_clip"`.
3. Approve both. On disk: `attachments/audio/...mp3` and `attachments/video/...mp4`.

## 4. GEDCOM with no browser MIME — extension fallback (review patch P15)

1. In Finder/Files, drag `tree.ged` directly into the dropzone (don't click "Choose a file"). Most browsers send `file.type === ''` for `.ged`.
2. **Expect:** preview shows the GEDCOM icon (`style`) + label "GEDCOM" — NOT "binary".
3. Confirm `kind === 'gedcom'`, role becomes `gedcom_export`.

## 5. Plain text — kind=text

1. Drop `notes.txt` → preview label "text / transcript", role `transcript`.

## 6. Per-kind size cap — client-side fail-fast (Story 13.7 AC #10)

1. Pick `big.pdf` (>100 MB).
2. **Expect:** inline validation error: "That file is over the 100 MB cap for PDF / document uploads…" **No** network request fires.
3. Re-pick the same file after the rejection — confirm `onChange` re-fires (review patch P10).

## 7. Magic-byte sniff mismatch — Story 13.3 (415)

1. Pick `fake.jpg` (PDF with renamed extension).
2. Save. **Expect:** server returns 415. The modal renders `<ProblemDetailsDisplay>` with "Unsupported Media Type" + "Declared MIME image/jpeg does not match sniffed MIME application/pdf" (or equivalent).
3. The Save button re-enables; no staged write was created.

## 8. AbortController on close-during-upload (Story 13.7 AC #6)

1. Throttle network in DevTools (Slow 3G).
2. Start a video upload, then click Cancel (or modal X) **while the upload is in flight**.
3. **Expect:** modal closes immediately; no error toast; no orphan rows in the Review queue. In DevTools Network: the `/api/upload_attachment` request shows as `(canceled)`.

## 9. File-swap after partial failure — review patch P3 (HIGH)

This one is the trickiest to provoke manually. Either:

- **(a) Use DevTools to fail one endpoint:** Network → Block request URL `/api/create_attachment`. Pick `scan.jpg` → Save → the chain fails after upload. Click Back, click the X on the file row to remove, pick `cert.pdf` instead, Save again.
- **Expect:** the second save uploads `cert.pdf` (Network shows a fresh `/api/upload_attachment`) and stages with a NEW `attachment_id`, NOT the old jpg's. Confirm the Review queue row for `create_attachment.kind === 'doc'`.

## 10. Batch reject — Story 13.6 binary cleanup

1. Upload any file as a Source. Don't approve.
2. In the Review queue, find the batch and bulk-reject all rows.
3. **Expect:** the `attachments/<kind>/<AT-…>` binary is **also deleted** from disk (Story 13.6's binary cleanup on reject). Confirm by `ls data/attachments/<kind>/`.

## 11. Data migration — Story 13.2 (one-shot)

If you have legacy Sources/Artifacts with `image_local_path` / `attachment_id` fields predating Epic 13:

1. From a clean working tree, run the Story 13.2 migration:
   ```
   pnpm --filter @ancestry-manager/scripts run migrate:attachments-as-entities
   ```
   (or whatever the actual binding is — check `packages/scripts/package.json`.)
2. **Expect:** new `attachment-records/` Attachment entities, each Source/Artifact's frontmatter rewritten with an `attachments: [{attachment_id, role}]` array, and the legacy `image_local_path` / `attachment_id` fields retained for back-compat (Story 14.x will retire them).
3. Migration is idempotent: re-running it on a migrated repo is a no-op.

## 12. KIND_RULES enforcement — Story 13.1 spot check

Optional cross-validation. Open `_bmad-output/planning-artifacts/architecture.md § "Attachment entity & multi-format file storage"` and confirm the per-kind caps shown in the UI errors match the table:

| Kind   | Hard max |
|--------|----------|
| img    | 50 MB    |
| doc    | 100 MB   |
| audio  | 200 MB   |
| video  | 500 MB   |
| text   | 25 MB    |
| gedcom | 100 MB   |
| bin    | 100 MB   |

---

## Quick smoke pass (5 min)

If you don't have time for the full script, run just **#1, #2, #6, #7, #8** — those exercise: img dual-write back-compat, the headline PDF path, client-side cap, server-side sniff, and abort-during-upload. That covers ~80% of Epic 13's user-visible surface.
