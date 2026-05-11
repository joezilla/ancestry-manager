# Path B — Claude Desktop Prompts

Paste each prompt into Claude Desktop while the `ancestry-manager` MCP server and a browser-control MCP are both connected. Each prompt is designed to drive **one** of the three required v0.1 extractions: a stored note, a hint, and an Ancestry-hosted source image.

**Each prompt explicitly instructs Claude to STAGE the write and STOP — humans approve via a separate `approve_staged_write` call.** Do not let Claude auto-approve.

> Replace the placeholders in `{{double-braces}}` with values from your tree.

---

## Prompt 1 — Extract one stored note

```
Use the browser-control MCP to log into Ancestry.com (I'll handle the login in the browser if prompted). Then:

1. Navigate to the Person page for {{Person Full Name OR Ancestry person URL}}.
2. Find the "Notes" section (it may be under "Story", "Comments", or similar).
3. Pick ONE existing note from that person's page. Read its text verbatim.
4. Call the `ancestry-manager` MCP server's `create_note` tool with:
   - target_id: P-{{the canonical Person ID from Path A's import, look it up via the ancestry-manager `query` tool by name first if you don't know it}}
   - body: the verbatim note text
   - _provenance: { model: "{{your-model-id}}", version: "{{date}}", prompt_template_id: "path-b/extract-note/v1" }
   - _batch_id: batch-acceptance-{{YYYY-MM-DD}}-{{any short token}}
5. Report back the `request_id` you got from `create_note`.
6. STOP. Do NOT call `approve_staged_write`. I will approve manually.
```

---

## Prompt 2 — Extract one Ancestry hint as Evidence

```
Use the browser-control MCP to navigate Ancestry.com. Then:

1. Open the same Person page from the previous prompt.
2. Find the "Hints" section (Ancestry shows green leaf icons or a Hints tab).
3. Pick ONE unreviewed hint. Read what it claims about the person (e.g., a census record asserting age, residence, occupation).
4. First, create a Source entity for the hint's citation:
   - Call `create_source` with title = the hint's source title (e.g., "1900 U.S. Federal Census — Cologne enumeration district 17"), source_type = "census" (or whatever fits), external_image_url = the Ancestry-hosted source image URL if present.
   - Use the same _provenance shape as Prompt 1 (different prompt_template_id: "path-b/extract-hint/v1").
   - Use the same _batch_id as before.
   - Note the returned `request_id` and the Source's `id` from the staged payload.
5. Then call `create_evidence` against that Source:
   - target_source_id: the S-... ID from step 4
   - statement: the verbatim claim (e.g., "Otto Reppot, age 43, born in Cologne, occupation locksmith")
   - subject_refs: [P-... of the Person]
   - surety: omit (AI defaults to medium) — humans elevate during approval if appropriate
   - _provenance: { same shape, prompt_template_id: "path-b/extract-hint/v1" }
   - _batch_id: same as before
6. Report back both `request_id` values.
7. STOP. Do NOT approve. I will review and approve manually.
```

---

## Prompt 3 — Extract one Ancestry-hosted source image

```
Use the browser-control MCP to navigate Ancestry.com. Then:

1. Open the same Person page.
2. Find the "Sources" or "Gallery" tab — pick ONE source that has an attached image (photograph, document scan, census image, etc.).
3. Note the image's Ancestry URL (right-click → copy image URL, or use the browser-control MCP's URL-introspection tool).
4. If a Source for this image doesn't already exist (check by querying `ancestry-manager`'s `query` tool by ancestry_source_id), call `create_source`:
   - title: source title from Ancestry
   - source_type: best fit (e.g., "photograph", "newspaper")
   - external_image_url: the Ancestry-hosted URL
   - ancestry_source_id: if visible in the URL
   - _provenance: same shape, prompt_template_id "path-b/extract-image/v1"
   - _batch_id: same batch
5. Then call `attach_to_entity` to link the Source to the Person:
   - target_id: P-... (the Person)
   - attachment_id: S-... (the Source from step 4 or pre-existing)
   - attachment_kind: "source_image"
   - _provenance: same shape, prompt_template_id "path-b/extract-image/v1"
   - _batch_id: same batch
6. Report back both `request_id` values.
7. STOP. Do NOT approve. I will review and approve manually.
```

---

## After all three prompts

You should now have ≥ 3 staged writes in your batch covering `create_note`, `create_evidence`, and at least one of (`create_source` | `attach_to_entity`). Approve each via `approve_staged_write`, then run:

```sh
pnpm acceptance:path-b-verify <batch-id>
```

If the verifier passes, generate the public report:

```sh
pnpm acceptance:report --skip-path-a --batch <batch-id>
```

(Or include `--gedcom <file>` if you also want to re-run Path A.)
