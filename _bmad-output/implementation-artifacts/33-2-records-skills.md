# Story 33.2: Records skills: documents, photos, collections

Status: done

<!-- Created 2027-01-02 by bmad-create-story on lane-h (from dev at ba092a3). Source: epics.md Epic 33 (owner decisions 2026-12-31, cross-cutting ACs, Story 33.2), Story 33.1 (conventions, Review Findings, Completion Notes), project-context.md, CLAUDE.md, packages/server/src/mcp-text-format.ts (MCP_SERVER_INSTRUCTIONS), the MCP tool table (mcp-tools/__snapshots__/tools-list.json), the operations (create-source, create-evidence, attach-to-entity, create-conclusion, photos, collections, update-source-metadata), core DateValue validator, docs/operating/path-b-operating-kit/path-b-prompts.md. Tool behaviour checked on a throwaway server (port 3994, scratch data repo, invented names) before the story was written; results in Dev Notes "Verified behaviour". -->

## Story

As an Otlet user who researches with Claude,
I want the plugin to know the exact workflows for documents, photos and collections,
so that when I hand Claude a scan, a letter or a box of photos, it files them the way the archive expects (file, source, transcription, evidence, citation; photo backs, people, albums, collections, document dates and roles) without trial and error or guessing arguments.

## Owner decisions (binding, epics.md Epic 33, 2026-12-31)

- Writes stay staged; the agent approves or rejects only when the user asks it to in the session (33.1 narrowing, applies to these skills too).
- A CI test keeps the skills in step with the server's tool list (drift guard from 33.1).
- Cross-cutting: root README "Agentic research with Claude" stays current; invented names only, no personal paths or ids; AI as a research peer; each SKILL.md short with details in `references/`; every tool named exists on the server.

## Story decisions (this story; conservative choices, owner may revise)

| # | Decision | Why |
|---|---|---|
| D1 | Two skills: `plugins/otlet/skills/document-to-evidence/` and `plugins/otlet/skills/photos-and-collections/`, each `SKILL.md` (≤150 lines, the guard's limit) plus `references/`. | Epic 33.2 names them; 33.1 layout. |
| D2 | Both rely on `otlet-research` for the method (evidence vs conclusion, surety, no silent autocorrect, `_request_id`, batches, approvals only on request) and say so in one line instead of repeating it. They restate only what the workflow needs (order, arguments, ids, answers). | Keeps SKILL.md short; one source for the method. |
| D3 | `prompt_template_id` is `otlet/<skill>@<plugin version>` (`otlet/document-to-evidence@3.0.0`, `otlet/photos-and-collections@3.0.0`), as 33.1's writing.md already prescribes for "another Otlet skill". The drift guard pins every `prompt_template_id` in a skill folder to that skill's name and the app version. | Provenance tells the researcher which workflow proposed a write; moves with the version like 33.1. |
| D4 | Descriptions are written to not overlap: `document-to-evidence` triggers on a document/scan/certificate/register entry/letter to add, transcribe, translate or source a fact from; `photos-and-collections` on photos, photo backs, albums, collections, correspondence, document dates and writer/recipient/mentioned. `otlet-research` stays the umbrella (unchanged description); its "More" list and `tools.md` link to the two skills. | Claude picks by description; `otlet-research` loads for any Otlet work anyway. Description of `otlet-research` untouched to keep the merge with 33.3 easy. |
| D5 | Two stages for new files, as the server requires (verified): stage 1 = `upload_attachment`, `create_attachment`, `create_source` (with a minted `source_id`), `attach_to_entity`; once approved, stage 2 = transcription, translation, source people, collections, photos, evidence with `attachment_ids`, conclusions. | The server refuses a transcription/translation, `create_photo`, `update_source_people` or a collection entry that points at a file or source still waiting for review. |
| D6 | The skills never read files through Otlet's HTTP API (33.1 rule). To see an image or PDF they use what the researcher gives them (a local path Claude Code can open, or a file pasted into the chat). `upload_attachment` (base64 in the call) is for small files; larger ones the researcher uploads in the app and Claude continues from the attachment or source. | No MCP tool returns file content; a base64 argument of a real scan is too large to pass. Recorded as an open question (a read tool for attachment images). |
| D7 | Path B prompts reused for: quoting the source verbatim, checking for an existing source first (`query` by `ancestry_source_id`), `external_image_url` for online-hosted images, "stage and stop". Not reused: prompt 3's `attach_to_entity` arguments (`target_id`, `attachment_kind`, an `S-` id as attachment), which the server refuses today. | Path B predates the attachment model (Story 13.5). |
| D8 | Drift guard changes are additive: a new `describe` block at the end of `claude-plugin.test.ts` (non-vacuous tool checks for the two skills, `prompt_template_id` per skill folder, descriptions distinct). Existing tests untouched. | Easy merge with 33.3, which may add its own block. |

## Acceptance Criteria

1. **Skill `document-to-evidence`** (`plugins/otlet/skills/document-to-evidence/SKILL.md` + `references/`): frontmatter `name` = folder, a description per D4. Covers, with the server's real argument names: reading the document (what the researcher gives; no HTTP API); checking for an existing source first (`search`, `query`, `get_entity`); stage 1 `upload_attachment` → `create_attachment` (upload fields verbatim, `local_path` only when returned) → `create_source` (minted `source_id`, `title`, `source_type`, optional `author`, `external_image_url`) → `attach_to_entity` (`target_entity`, `attachment_id`, `role` e.g. `primary_scan`), same `_batch_id`; stage 2 after approval: `update_attachment_transcription` (`attachment_id`, Markdown `transcription`, `language`), `update_attachment_translation` (`attachment_id`, BCP 47 `language`, `translation`), `update_source_metadata` `document_date` (DateValue), `create_evidence` (`target_source_id`, `statement`, `subject_refs`, minted `evidence_id`, `attachment_ids`, surety default medium, `reasoning_note`), then the citation: `create_conclusion` (`target_entity`, `fact`, `value`, `surety`, `evidence_refs`, `reasoning`) or `update_conclusion` (`evidence_refs` replaces the list: keep the existing refs). States the DateValue rules (exact needs YYYY-MM-DD; partial dates via `between`/`circa`; vital facts born/baptized/married/died/buried take only a DateValue) and transcription rules (as written, original spelling and line breaks, uncertain readings marked, no transcription file). Links `otlet-research` for the method.
2. **Skill `photos-and-collections`** (`plugins/otlet/skills/photos-and-collections/SKILL.md` + `references/`): covers photo backs (`find_photos` `back_untranscribed`, `get_photo`, reading the back image, `update_photo` `back_text` `{text, language, translation}`, `people_add` with `person_id` or `label`, `date`/`place_text`, `events` from `event_options`, `events` replaces the list); new photos (upload + `create_attachment`, approved, then `create_photo` with `front_attachment_id`, `back_attachment_id`, `album_ids`); albums (`list_albums`, `get_album`, `create_album` with `parent_id`, `update_album`, `update_album_items` add/remove/order/position); collections (`list_collections`, `get_collection` with filters, `create_collection` with `parent_id` and `sources`, `update_collection`, `update_collection_items` add/remove sources and sub-collections; a collection never changes a source); `update_source_metadata` `document_date`; `update_source_people` (`add`/`remove`/`set` of `{person_id, role}`, roles `writer`, `recipient`, `mentioned`; separate from evidence; read with `get_source_people`). Links `otlet-research` and `document-to-evidence`.
3. **Order and answers match the server (verified):** both skills say which writes need their file or source approved first (D5), which writes answer `unchanged` / `exists` / `already_proposed` (`update_source_people`, `update_collection_items`, `update_collection`, `create_collection`) and which re-stage an identical change (`update_attachment_transcription`, `update_attachment_translation`, `update_source_metadata`, `update_photo`), so Claude reads before writing. Where a tool has no reasoning field, the reasoning goes in the batch description and the report.
4. **Provenance:** each skill's references give the exact `_provenance` with `prompt_template_id` `otlet/<skill>@<plugin version>`; the drift guard pins it (D3).
5. **Cross-links:** `otlet-research` SKILL.md "More" and `references/tools.md` point to the two skills; each new skill points back to `otlet-research`.
6. **Drift guard** (additive, D8): passes for the new files (every tool and prefix valid, SKILL.md ≤150 lines, frontmatter, no secrets/paths/addresses); new checks that the two skills name their core tools (not vacuous), that every `prompt_template_id` in a skill folder is `otlet/<that skill>@<app version>`, and that skill descriptions are distinct.
7. **Docs:** plugin README skill list and "Try it" prompts, `docs/operating/claude-plugin.md` "What it contains" table (and the maintainer note on `prompt_template_id`), CHANGELOG entry under `## Unreleased`, root README section "Agentic research with Claude" still accurate (touch only if it lists skills).
8. **Invented names only** (Reppot is the approved fixture surname); no personal paths, ids or addresses.
9. `claude plugin validate --strict` passes on the repo root and `plugins/otlet`; build, typecheck (exit code), lint and the full vitest suite pass. No new dependencies, routes or MCP tools; `permissions.ts`, `local-mode-routes.txt`, the MCP pin and the tools snapshot untouched.

## Tasks / Subtasks

- [x] T1 Drift guard first (AC 6): add the Story 33.2 `describe` block; see it fail without the skills.
- [x] T2 `document-to-evidence` SKILL.md + `references/steps.md` + `references/transcribing.md` (AC 1, 3, 4, 8).
- [x] T3 `photos-and-collections` SKILL.md + `references/photos.md` + `references/collections.md` (AC 2, 3, 4, 8).
- [x] T4 Cross-links in `otlet-research` (AC 5).
- [x] T5 Plugin README, guide, CHANGELOG, root README check (AC 7).
- [x] T6 `claude plugin validate --strict` (AC 9).
- [x] T7 Full checks (AC 9).

### Review Findings

Code review 2027-01-02 (three layers: Blind Hunter 19, Edge Case Hunter 18, Acceptance Auditor 8 findings, overlapping). After merging and deduplicating: **30 patch** (all applied, owner pre-approved), **1 defer** plus 8 server follow-ups in `deferred-work.md`, **0 dismissed**.

**Verified on a throwaway server** (`E2E_PORT=3994 node packages/web/e2e/serve.mjs`, scratch data repo, invented Reppot names; writes staged through the app's `/api/<tool>` routes with an agent's `x-ai-model` header, which run the same operations registry as MCP, and approved as a human; server stopped, temp files removed):

- **edge 1, confirmed (server bug):** `update_source_metadata` with `document_date` `{precision: exact, value: 1881-05-08}` and no `surety` is **staged**, and the approval then **fails** 400 ("document_date: must have required property 'surety'"). The same with `surety: high` stages and approves. Staging accepts what apply refuses: skills fixed (surety in every DateValue example, stated as required), server follow-up deferred.
- **edge 3, confirmed:** `update_photo` `notes` replaces the whole notes body (a photo created with a researcher's note showed only the agent's text afterwards). Skills: reasoning goes in the report; if notes are wanted, send the existing notes plus the addition.
- **edge 2 / blind 4, confirmed:** `people_add` of a person already tagged, approved, makes a **second face** for the same person. Two identical pending `update_photo` (`people_add` a label) and two identical pending `update_source_metadata` are **both staged** (no `already_proposed`), and `get_photo` shows nothing of pending proposals. Skills: `get_photo` before `people_add`, check `list_batches` / `list_staged_writes` for pending writes on the same target, reuse an upload's `attachment_id` on retry.
- **edge 11, confirmed in part:** in one batch with a new album and collection, `create_photo` with the pending album in `album_ids` → 400 "album_ids[0] must be album ids"; `update_collection_items` on the pending collection → 400; `create_collection` with a pending source in `sources` and `update_source_people` on a pending source → 400 "no source"; `people_add` of a person id that doesn't exist → 400. But `create_album` with a pending `parent_id` and `update_source_metadata` on a pending source were staged, and the batch approved whole applied all five writes. Skills list exactly these.
- **Also seen:** `create_album` never answers `exists`: a second album with the same title was created and applied (skills: `list_albums` first; server follow-up). The `/api` upload answer also carries `bytes_written`, `content_type` and `suggested_create_source_request_id`, which `create_attachment` must not get (skills list the exact fields).

Patches (source → fix):

- [x] [Review][Patch] blind 1, 19: photos worked example inferred the surname from the album title and tagged by `person_id` after one search → example now `get_photo` first, searches first names, finds two Annas, uses labels and lists candidates, sets no date because the photo has one [photos.md]
- [x] [Review][Patch] blind 2: worked example's document date "written at the baptism" vs evidence "later copy" → the document is now a 1938 register extract; `document_date` is the extract's date (surety high), evidence medium as a later copy [steps.md]
- [x] [Review][Patch] blind 3: `attachment_ids` on a conclusion replaces the list → resend existing ids [SKILL.md, steps.md, transcribing.md]
- [x] [Review][Patch] blind 4, edge 2, edge 12 (verified): re-runs and pending proposals make duplicates; `person_id` must be approved → `get_photo` first, tag only people not yet on the photo, pending check with `list_batches` / `list_staged_writes`, label until approved then `people_update` [both skills]
- [x] [Review][Patch] blind 5, edge 5: upload takes no `_provenance` / `_request_id`, is not idempotent, rejected uploads stay stored → stated; check the source's attachments first; reuse the first `attachment_id`; `find_unreferenced_attachments` [d-t-e SKILL.md, steps.md]
- [x] [Review][Patch] blind 6, edge 6: a few hundred KB of base64 is beyond what an agent can emit → tens of KB, check the size first (`stat`), otherwise the researcher uploads in the app [d-t-e SKILL.md, steps.md]
- [x] [Review][Patch] edge 7: file types → accepted types listed; HEIC/TIFF read through a JPEG copy (`sips`), original uploaded; other types refused before staging [both skills, steps.md]
- [x] [Review][Patch] blind 7, 8, edge 17, auditor 3: guard matched only the JSON `prompt_template_id` → matches any `otlet/<skill>@<version>` in a skill folder (prose too): the skill must exist and the version equal the plugin version; a skill's own provenance block must name that skill; folders without `SKILL.md` skipped. Mutation-checked (wrong version in prose, unknown skill fail; another skill's id in prose and a stray folder pass) [claude-plugin.test.ts]
- [x] [Review][Patch] blind 9, edge 17, auditor 8: "descriptions distinct" was trivial; both triggered on "letters" → test now requires each records skill's "Use when/for" trigger phrases to be absent from the other's (mutation-checked with "letters" in both); `document-to-evidence` no longer names letters, `photos-and-collections` says correspondence [test, both descriptions]
- [x] [Review][Patch] blind 10, edge 15: `exists` on a generic title → `get_collection` it and ask before filling [p-a-c SKILL.md, collections.md]
- [x] [Review][Patch] blind 11, auditor 2: "all need sources approved" was wrong for `update_source_metadata` → the exact list of writes that need approved records, with `update_source_metadata` as the exception [p-a-c SKILL.md, collections.md, steps.md]
- [x] [Review][Patch] blind 12: new people only in steps.md → in d-t-e SKILL.md stage 1: own batch, approved, ids via `search`
- [x] [Review][Patch] blind 13: contradiction rule differed → same rule in SKILL.md and transcribing.md (evidence anyway; alternative fact not preferred, or a to-do; say which)
- [x] [Review][Patch] blind 14: "those fields verbatim" would pass `batch_id` / `blob_state` → exact field list [SKILL.md, steps.md]
- [x] [Review][Patch] blind 15: README "Try it" looked one-shot → two rounds; "add it" proposes, doesn't approve [plugins/otlet/README.md]
- [x] [Review][Patch] blind 16: ">20 writes use a branch" → suggest a branch, use it only if the researcher agrees, otherwise split batches [p-a-c SKILL.md]
- [x] [Review][Patch] blind 17: `external_image_url` path → no upload / `create_attachment` / `attach_to_entity`; quote the entry in the evidence statement [d-t-e SKILL.md, steps.md]
- [x] [Review][Patch] blind 18, auditor 6: `otlet-research` "every write has a reasoning or note field" → one line softened ("in a write's reasoning or note field (or your report)") [otlet-research SKILL.md]
- [x] [Review][Patch] edge 1 (verified): DateValue examples lacked `surety` → every example carries it, stated as required [steps.md, collections.md, both SKILL.md]
- [x] [Review][Patch] edge 3 (verified): `notes` replaces the body → new "Notes" section; reasoning in the report [p-a-c SKILL.md, photos.md]
- [x] [Review][Patch] edge 4, auditor 1: `query` has no `ancestry_source_id` argument (and the field isn't indexed) → `search` by title words and names, `query` type `source`, compare titles. Also corrects D7 and the Completion Notes, which repeat the wrong check; Path B prompt 3 stays stale (deferred) [d-t-e SKILL.md]
- [x] [Review][Patch] edge 8: a conclusion citing same-batch evidence fails if approved alone or the evidence is rejected → approve the batch whole or the evidence first [d-t-e SKILL.md, steps.md, example]
- [x] [Review][Patch] edge 9: partial or rejected stage 1 → "Resuming": `list_batches` / `list_staged_writes`, continue only from approved items [d-t-e SKILL.md, steps.md, p-a-c SKILL.md]
- [x] [Review][Patch] edge 10, auditor 4: on a branch writes apply at once → go on to stage 2; wait only on main [both skills, steps.md, photos.md]
- [x] [Review][Patch] edge 11 (verified): album/collection in the same batch → albums and collections added to the approved-first list; approved sources go straight into `create_collection`; a sub-album may name a parent from the same batch approved whole [p-a-c SKILL.md, photos.md, collections.md]
- [x] [Review][Patch] edge 13: photos without a back scan → "No back scan yet" (`has_back` false, upload, approve, `back_attachment_id`, then `back_text`) [photos.md]
- [x] [Review][Patch] edge 14: photo created without `album_ids` → find with `untagged`, `person_id` or the approved write's payload [photos.md]
- [x] [Review][Patch] edge 16: translation language code case → reuse the code in `translations[]` [d-t-e SKILL.md, steps.md, transcribing.md]
- [x] [Review][Patch] edge 18: refusal mid-batch → fix and retry in the same batch with a fresh `_request_id`; if giving up, `end_batch` and name what to reject [d-t-e SKILL.md, steps.md]
- [x] [Review][Patch] auditor 5: to-do subjects include artifacts [p-a-c SKILL.md]

Deferred:

- [x] [Review][Defer] auditor 7: the new skills reach installed plugins only with a version bump (CLAUDE.md Plugin rule); a release decision (3.0.1 or the next minor), not this story.
- [x] [Review][Defer] Server follow-ups (from open questions 1 to 5 and 8, edge 1, edge 2, edge 4, auditor 1): see `deferred-work.md`, "Deferred from: code review of 33-2-records-skills".

## Dev Notes

### What exists today (read before changing)

- **Plugin (33.1):** `plugins/otlet/` with `.claude-plugin/plugin.json` (3.0.0), `.mcp.json`, README, skill `otlet-research` (SKILL.md 85 lines, `references/method.md`, `writing.md`, `tools.md`). Conventions: bare backticked tool names, prefix `mcp__plugin_otlet_otlet__` stated once; `<ULID>` placeholders, never a literal id; provenance `{ model, version, prompt_template_id }`; approvals, rejections, merges only when the researcher asks, and only what they named; workspace users (403 `workspace_only`) write on `work/<user>/…`; 401 → stop and ask for a new token; a missing tool → say so, don't improvise; never call Otlet's HTTP API; report names first, ids after.
- **Drift guard:** `packages/server/src/mcp-tools/claude-plugin.test.ts` scans every `.md`/`.json` under `plugins/otlet`, the marketplace file and the guide. Any verb-first snake_case word (25 fixed verbs) that is not an argument name of some tool counts as a tool mention and must exist. Watch for this when writing prose: words like `update_photo` are fine, but invented compound words starting with a tool verb (`get_image`, `find_source`) fail. Also SKILL.md ≤150 lines, frontmatter `name` = folder, description > 40 chars; no `amt_…`, long hex/base64url strings, `/Users/…`, private IPs.
- **Server instructions** (`packages/server/src/mcp-text-format.ts`): Files, Transcriptions, Photos and Collections paragraphs are the source the skills expand. One point differs from observed behaviour: "All of them are safe to re-run" in the Collections paragraph covers `update_source_metadata`, which re-stages an identical `document_date` (open question).

### Verified behaviour (throwaway server, port 3994, 2027-01-02)

Sequence run with invented people (Anna and Karl Reppot), a 389-byte PDF and 70-byte PNGs, all writes bulk-approved by the test client:

- `create_person`: `sex` is `male`/`female`/`unknown`/`other`; the answer has no person id (find it with `search` `text` after approval).
- `upload_attachment` (no `_provenance` needed) returns `attachment_id`, `sha256`, `kind`, `mime`, `size_bytes`, `storage`, `original_filename`, `batch_id` (and `local_path` only for git storage). `create_attachment` with those fields, `create_source` with a minted `source_id`, `attach_to_entity` to that source: all staged in one batch and approved fine.
- In the **same** batch, `update_attachment_transcription` and `update_attachment_translation` answered 400 "no attachment AT-…" (the attachment isn't applied yet). After approval both worked; the transcription is the attachment's body, `language` is stored, the translation is read back with `get_attachment_translation` and listed in `translations[]`.
- `create_evidence` with `attachment_ids` and a minted `evidence_id` on the approved source, and `create_conclusion` citing `S-…#EV-…` of evidence staged in the **same** batch: both approved fine.
- `create_conclusion` for `born`/`baptized`: `value` must be a DateValue (`{precision, value, surety}`); `place_text` inside it is refused ("not allowed for precision 'exact'"), and `update_conclusion` `value_patch` is refused on a DateValue fact. So a vital fact's place can't be set over MCP (open question).
- `create_photo` in the same batch as its `create_attachment`s: 400 "no attachment". After approval it worked; its answer's `target_entity` is the album, not the photo (find the photo with `find_photos` `album_id` or `get_album`). `find_photos` rows carry `id`, `has_back`, `has_back_text`.
- `update_photo` with `back_text`, `date`, `people_add` (two `person_id`s and one `label`) worked; `get_photo` then offered `event_options` (facts of the tagged people); `update_photo` `events` with one of them worked; `find_photos` `back_untranscribed` then no longer listed the photo, `find_photos` `event` with a bare P- id did.
- `create_collection` with `sources` of an existing source: staged; the same title again in the batch (fresh `_request_id`) answered `already_proposed` with the `collection_id`; after approval, a case-different title answered `exists`.
- `create_collection` `sources` and `update_source_people` pointing at a source staged in the same batch: 400 "no source". `update_source_metadata` and `create_evidence` (without `attachment_ids`) on such a source: staged and approved fine.
- `update_collection_items` and `update_source_people` repeated: `unchanged`. `update_source_metadata` (same `document_date`), `update_attachment_transcription` (same text) and `update_photo` (same `back_text`) repeated: staged again.
- `create_album` with `parent_id`, `update_album_items` `remove`: worked; removing the cover photo cleared the cover.

### DateValue (core `validate-date-value.ts`)

`exact` `{value: "YYYY-MM-DD"}` (full date required); `circa` `{value, tolerance_years?}`; `before`/`after` `{value}`; `between` `{from, to}`; partial dates `YYYY` or `YYYY-MM`; optional `surety`. A year-only or month-only date: `between` with the same partial `from`/`to`, or `circa` for an estimate.

### Other tool facts used by the skills

- `attach_to_entity` roles: `primary_scan`, `supporting_scan`, `transcript`, `audio_clip`, `video_clip`, `gedcom_export`, `portrait`, `other`. Targets P-, S-, AR-, E-, PL-.
- `update_source_attachments` edits caption/role or unlinks; `update_evidence_attachments` replaces an evidence item's file list; `update_source_regions` draws regions (optional, mention only).
- `create_photo` / `update_photo` `date` is free text as written ("abt. 1925"); `people_add` items `{person_id | label, region?}`; `people_update` by face `id`; `people_remove` face ids; fields set to null are cleared; `events` replaces the list.
- `get_collection` filters `person_id`, `role`, `year`, `include_subcollections`, paging `limit`/`offset`.
- Tools without a reasoning field: `create_source`, `update_source_metadata`, `create_album`, `update_album_items`, `create_collection`, `update_source_people`, `update_attachment_transcription` (photos have `notes`, evidence `reasoning_note`, conclusions `reasoning`).

### Testing

- Vitest in `packages/server` (node env), run by the root `npx vitest --run --maxWorkers=4` (CI).
- `claude plugin validate --strict .` and `claude plugin validate --strict plugins/otlet`.

### Project Structure Notes

- New: `plugins/otlet/skills/document-to-evidence/**`, `plugins/otlet/skills/photos-and-collections/**`.
- Modified (small, additive): `plugins/otlet/skills/otlet-research/SKILL.md` (More list), `references/tools.md` (one paragraph), `plugins/otlet/README.md`, `docs/operating/claude-plugin.md`, `CHANGELOG.md`, `packages/server/src/mcp-tools/claude-plugin.test.ts`.
- Not touched: 33.3's skills (person-review, tree-maintenance, branches-and-review), server code, CLAUDE.md, `_bmad/`.
- `sprint-status.yaml` is not in this worktree (gitignored); not updated.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Epic 33, Story 33.2]
- [Source: _bmad-output/implementation-artifacts/33-1-plugin-skeleton-mcp-core-skill.md (Story decisions, Review Findings, Completion Notes)]
- [Source: packages/server/src/mcp-text-format.ts MCP_SERVER_INSTRUCTIONS]
- [Source: packages/server/src/mcp-tools/__snapshots__/tools-list.json]
- [Source: packages/server/src/operations/create-evidence.ts, attach-to-entity.ts, create-source.ts, create-conclusion.ts]
- [Source: packages/core/src/dates/validate-date-value.ts]
- [Source: docs/operating/path-b-operating-kit/path-b-prompts.md]
- [Source: _bmad-output/project-context.md Top 10 rules 2, 6, 7, 8]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), 2027-01-02, worktree lane-h (from dev at ba092a3).

### Debug Log References

- Tool behaviour checked first on a throwaway server (`E2E_PORT=3994 node packages/web/e2e/serve.mjs`, scratch data repo, MCP over HTTP switched on and a token generated through `/api/settings/mcp`, a throwaway MCP SDK client). Sequences run end to end with invented Anna and Karl Reppot, a 389-byte PDF and 70-byte PNGs, approved with `bulk_approve_staged_writes` by the test client: (1) people; (2) upload → `create_attachment` → `create_source` (minted id) → `attach_to_entity`; (3) after approval: transcription, translation, `document_date`, evidence with `attachment_ids`, conclusions citing same-batch evidence; (4) photo files, album, then `create_photo` into the album; `find_photos` `back_untranscribed` → `update_photo` `back_text` + `people_add` (ids and a label) + `date` → `events` from `event_options`; (5) collections (`already_proposed`, `exists`), `update_collection_items`, `update_source_metadata` `document_date`, `update_source_people` writer/recipient, `get_collection` filtered by writer, repeats (`unchanged` vs re-staged); (6) same-batch references to a new source. Findings are in Dev Notes "Verified behaviour" and shaped the skills (two stages, read before re-writing, ids to mint, DateValue rules). Server stopped; the temp folder was removed by the script; client scripts and test files in /tmp removed.
- Drift guard: the new `describe` block was red (4 failures) before the skills existed, green after. Mutation check: a made-up `get_photo_back` and a wrong `prompt_template_id` in a reference file failed the guard with file and name; reverted.
- `claude plugin validate --strict .` and `claude plugin validate --strict plugins/otlet`: passed (only the plugin-directory advice about a missing `privacyPolicyUrl`, as in 33.1).
- Checks: `pnpm -s build` 0, `pnpm -s typecheck` 0, `pnpm lint` 0 (0 errors, 4 existing warnings elsewhere), `npx vitest --run --maxWorkers=4`: 523 files passed, 3 skipped; 5035 tests passed, 1 expected fail, 43 skipped.
- Code review fixes (after merging dev into lane-h): server claims verified on a throwaway server (port 3994; see Review Findings). Checks: `pnpm install --frozen-lockfile` 0, `pnpm -s build` 0, `pnpm -s typecheck` 0, `pnpm lint` 0 (0 errors, 4 existing warnings), `npx vitest --run --maxWorkers=4`: 5035 passed, 1 expected fail, 43 skipped; `claude plugin validate --strict` passed on the repo root and `plugins/otlet`. SKILL.md lengths: document-to-evidence 123, photos-and-collections 126 lines.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- Skill `document-to-evidence` (SKILL.md 104 lines; `references/steps.md` every call with arguments, answers, order table, value shapes, worked example; `references/transcribing.md` transcription, translation, evidence writing, surety by kind of source, citing). Skill `photos-and-collections` (SKILL.md 113 lines; `references/photos.md` finding photos, backs, people and face boxes, events, dates, new photos, albums, example; `references/collections.md` collections, document dates, roles, example). Both defer the method to `otlet-research`, state the tool prefix once, use `<ULID>` placeholders and invented Reppot names, approve only when asked (via otlet-research), and give their own `prompt_template_id` (`otlet/<skill>@3.0.0`).
- Path B prompts reused for "quote verbatim", "check for an existing source first (`ancestry_source_id`)", `external_image_url` and "stage and stop". Prompt 3's `attach_to_entity` arguments (`target_id`, `attachment_kind`, an S- id as the attachment) are out of date; the server refuses them today. The Path B kit itself was not changed (out of scope).
- Cross-links: `otlet-research` SKILL.md "More" (+4 lines) and `references/tools.md` (one paragraph) point to the two skills; `otlet-research`'s description is unchanged (D4) to keep the merge with 33.3 simple.
- Drift guard: one new `describe` block appended at the end of `claude-plugin.test.ts` (core tools named by each skill; every `prompt_template_id` in a skill folder = `otlet/<folder>@<app version>`, which also covers 33.3's skills if they give one; distinct descriptions; the records skills mention `otlet-research`). Existing tests untouched.
- Docs: plugin README (third bullet, three "Try it" prompts, a line on what Claude can see, the skill commands), guide "What it contains" (two rows) and the maintainer note on `prompt_template_id` per skill, CHANGELOG Unreleased (one bullet under "Claude plugin"). Root README unchanged: it lists no skills and stays accurate.
- No server changes, no new dependencies, routes or MCP tools; `permissions.ts`, `local-mode-routes.txt`, the MCP pin and the tools snapshot untouched. `sprint-status.yaml` is not in this worktree (gitignored), so not updated.

- Review correction: the check "existing source by `query` with `ancestry_source_id`" (D7 and the Path B bullet above) was wrong; `query` has no such argument and the field isn't indexed. The skill now searches by title words and names. Open question 6 is done (one line softened in `otlet-research`). Open questions 1 to 5 and 8 are server follow-ups in `deferred-work.md`.

**Open questions / decisions for the owner**

1. **No MCP tool returns a file's content.** The server instructions say "read the back image", and `get_photo` says "read the images with your attachment tools", but no tool gives an image or PDF to the agent, and the skill forbids Otlet's HTTP API. The skills therefore work from files the researcher gives Claude (a local path or a pasted file). A read tool (e.g. returning MCP image content for an attachment, with a size cap) would make photo backs and scans work without the researcher fetching files. Server story, not done here.
2. **Uploads of real scans.** `upload_attachment` takes the file as base64 inside the call; for anything beyond a few hundred KB that is impractical for an agent. The skills say: small files only; larger ones the researcher uploads in the app. A plugin helper (a small script or hook that uploads a local path through the HTTP route with the plugin's token) could close this, but it touches the "never call the HTTP API" rule and the token handling; owner decision.
3. **Not idempotent although the instructions say so.** The server's Collections paragraph says "All of them are safe to re-run", but `update_source_metadata` with an identical `document_date` stages a second proposal; so do `update_attachment_transcription` and `update_photo` with identical content (checked), and probably `update_attachment_translation` (not checked). The skills say "read before you re-write". Either the server answers `unchanged` for these (preferred, small server change) or the instructions text is narrowed.
4. **A vital fact's place can't be set over MCP.** `born`/`baptized`/`married`/`died`/`buried` take only a DateValue; `place_text` in it is refused and `update_conclusion` `value_patch` is refused on a DateValue fact. The skills put the place in the evidence and tell the researcher to set it in the app. Worth a server story if agents should record places on vital facts.
5. **Ids not in the answers.** `create_person`, `create_photo` and `create_album` answers carry no new id (`create_photo`'s `target_entity` is the album); `create_source` and `create_evidence` accept a client-minted id, which the skills use. The skills tell Claude how to find the others after approval. Returning the new id in the staged answer (as `create_collection` does) would simplify this.
6. **`otlet-research` says "Every write has a reasoning or note field"**, which is not true (`create_source`, `update_source_metadata`, `update_source_people`, `create_album`, `create_collection`, `update_attachment_transcription` have none). The records skills say where the reasoning goes instead; the sentence in `otlet-research` could be softened (left alone to avoid a conflict with 33.3).
7. **Provenance after approval (observation).** In the e2e, conclusions and source updates approved by the test client show `created_by`/`updated_by` `{kind: "human"}` on the record, while the staged write keeps the agent's provenance (`proposed_by_agent`). Likely intended (the approver applies it), but worth a look if provenance on the record itself should name the agent.
8. **Path B prompt 3** uses `attach_to_entity` arguments the server refuses today (see above); the kit could be updated or marked historical.

### File List

- `plugins/otlet/skills/document-to-evidence/SKILL.md` (new)
- `plugins/otlet/skills/document-to-evidence/references/steps.md` (new)
- `plugins/otlet/skills/document-to-evidence/references/transcribing.md` (new)
- `plugins/otlet/skills/photos-and-collections/SKILL.md` (new)
- `plugins/otlet/skills/photos-and-collections/references/photos.md` (new)
- `plugins/otlet/skills/photos-and-collections/references/collections.md` (new)
- `plugins/otlet/skills/otlet-research/SKILL.md` (modified: links in "More"; review: one line on reasoning softened)
- `plugins/otlet/skills/otlet-research/references/tools.md` (modified: one paragraph points to the skills)
- `plugins/otlet/README.md` (modified: skills, prompts, what Claude can see)
- `docs/operating/claude-plugin.md` (modified: contents table, maintainer note)
- `CHANGELOG.md` (modified: Unreleased bullet)
- `packages/server/src/mcp-tools/claude-plugin.test.ts` (modified: Story 33.2 block appended)
- `_bmad-output/implementation-artifacts/33-2-records-skills.md` (this story)
- `_bmad-output/implementation-artifacts/deferred-work.md` (review: server follow-ups)

## Change Log

- 2027-01-02: Story created (bmad-create-story) on lane-h; status ready-for-dev.
- 2027-01-02: Implemented (bmad-dev-story): two skills, cross-links, docs, drift-guard block; status review.
- 2027-01-02: Code review (bmad-code-review): 30 patches applied to the skills, README, guide note, `otlet-research` (one line) and the drift guard; server behaviour behind four findings verified on a throwaway server; server follow-ups deferred; status done.
