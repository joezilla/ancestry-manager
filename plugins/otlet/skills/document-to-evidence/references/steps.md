# Document to evidence: every call

Arguments are the server's own names. Every write also takes `_provenance`, `_request_id` (a fresh
ULID per logical write) and `_batch_id`; add `branch` when you work on a branch (see the
otlet-research skill). Read the tool descriptions the server sends when unsure; they are the
authority.

## Provenance for this skill

```json
{ "model": "<your model id>", "version": "<your model's version, or today's date as YYYY-MM-DD>", "prompt_template_id": "otlet/document-to-evidence@3.0.0" }
```

Same rules as in the otlet-research skill: exact model id, one `version` for the whole session. The
`prompt_template_id` names this skill, so the researcher can see which workflow proposed a write.

## Order: what needs approval first

A write can only point at records that exist. The server checks some of them when you stage the
write, so these must wait until the file and source are **approved**:

| Needs approved first | Write |
|---|---|
| the attachment | `update_attachment_transcription`, `update_attachment_translation` |
| the source | `create_evidence` with `attachment_ids`, `update_source_people`, a collection entry |

These may go in the **same** batch as the new file or source: `create_attachment` after
`upload_attachment`; `attach_to_entity` to a source created in the batch; `update_source_metadata`
on that source; `create_evidence` without `attachment_ids`; `create_conclusion` citing evidence
created in the batch (with your own `evidence_id`).

Simplest rule: **stage 1** = file and source; **stage 2** = everything the document says. When the
file is already on an approved source, one batch does it all.

New people the document names (a child, a witness) follow the otlet-research order: `create_person`
in a batch of its own, approved, before evidence or facts point at them. Their ids are not in the
answer; find them with `search` after approval.

## Stage 1

| Call | Arguments | Answer |
|---|---|---|
| `start_batch` | `description` | `batch_id` |
| `upload_attachment` | `filename` (with extension), `content_base64` (no `data:` prefix), optional `mime`; `_batch_id` | `attachment_id`, `sha256`, `kind`, `mime`, `size_bytes`, `storage`, `original_filename`, `local_path` (git storage only), `blob_state` (queued is fine: the file is usable at once). Not staged. |
| `create_attachment` | the upload's `attachment_id`, `kind`, `mime`, `sha256`, `size_bytes`, `storage`, `original_filename`, `local_path` only if returned; optional `page_count` | `staged` |
| `create_source` | `source_id` (S- plus a fresh ULID), `title`, `source_type` (e.g. `church record`, `civil record`, `census`, `letter`, `newspaper`), optional `author`, `external_image_url`, `ancestry_source_id`, `tags` | `staged` (no id in the answer: that is why you mint `source_id`) |
| `attach_to_entity` | `target_entity` (the S- id), `attachment_id`, `role` (`primary_scan`, `supporting_scan`, `other`…), optional `caption` | `staged` |
| `end_batch` | `batch_id` | |

The same steps attach a file to a person (`target_entity` a P- id, e.g. a portrait) or a place; for
a person's profile picture use `attach_portrait_to_person` once the file is approved.

In Claude Code, the base64 of a small local file comes from the shell (`base64 -i <file>` on macOS,
`base64 -w0 <file>` on Linux). Pass it only for small files; a large base64 string makes the call
slow or fail. Over 25 MB the server refuses it anyway. Larger files: the researcher uploads them in
the app.

## Stage 2

| Call | Arguments | Notes |
|---|---|---|
| `update_attachment_transcription` | `attachment_id`, `transcription` (Markdown), `language` (e.g. `de`, `nl`, or a description such as `Early Modern Dutch`) | `''` clears it; `language: null` clears the language. Not idempotent: read first. |
| `update_attachment_translation` | `attachment_id`, `language` (BCP 47), `translation` (Markdown) | One file per language; `''` removes that translation. |
| `update_source_metadata` | `source_id`, `frontmatter: { document_date: <DateValue> }` | Also `title`, `author`, `date_published`, `repository`, `source_type`, `tags`. `null` clears a field. |
| `create_evidence` | `target_source_id`, `statement`, `subject_refs` (P- ids), `attachment_ids` (AT- ids on that source), `evidence_id` (EV- plus a fresh ULID), `reasoning_note`, optional `surety` | Default surety medium. |
| `create_conclusion` | `target_entity` (P-), `fact`, `value`, `surety`, `evidence_refs` (`S-…#EV-…`), `reasoning`, optional `preferred`, `attachment_ids` | A new fact. |
| `update_conclusion` | `entity_id` (P-), `conclusion_id` (CO-), `evidence_refs`, optional `reasoning`, `attachment_ids`, `value_patch`, `preferred` | `evidence_refs` and `attachment_ids` replace their lists. |

Optional extras: `update_evidence_attachments` (change which files an evidence item points at),
`update_source_attachments` (caption or role of a file on the source, or unlink it),
`update_source_regions` (mark where on a scan an entry is; send the full list). For a letter, who
wrote and received it: see the photos-and-collections skill (`update_source_people`).

## Values

**DateValue** (document dates and vital facts):

| Precision | Shape | Use for |
|---|---|---|
| `exact` | `{ "precision": "exact", "value": "1881-05-03" }` | a full date (day required) |
| `between` | `{ "precision": "between", "from": "1881-05", "to": "1881-05" }` | a month or year only, or a range |
| `circa` | `{ "precision": "circa", "value": "1881", "tolerance_years": 2 }` | an estimate (from an age, say) |
| `before` / `after` | `{ "precision": "before", "value": "1881-05-08" }` | "born before the baptism" |

Partial dates are `YYYY` or `YYYY-MM`. Each may carry `surety`. Keep the precision the source gives.

**Fact values:** `born`, `baptized`, `married`, `died` and `buried` take a DateValue only (the
server refuses a place inside it, and `value_patch` can't add one); record the place in the
evidence statement, and mention it in your report so the researcher can set it in the app. `name`
takes a string. Other facts (`residence`, `occupation`, a custom event) take an object with keys
such as `date`, `place_text`, `place_ref` (PL-), `description`, `value`, `title`.

## Worked example (invented people)

The researcher: "Here is the baptism entry for Anna Reppot (a PDF on my desktop). Add it."

1. Open the PDF. It reads, in German: "Anna, Tochter des Karl Reppot, Schmied, geb. 3. Mai 1881,
   getauft 8. Mai 1881".
2. `search` "Reppot": Anna and her father Karl exist; no baptism source yet. Anna has no birth fact.
3. Stage 1: `start_batch` ("Anna Reppot: baptism 1881, file and source"); `upload_attachment`;
   `create_attachment`; `create_source` (`source_id` S-`<ULID>`, title "Baptism of Anna Reppot,
   1881", `source_type` `church record`); `attach_to_entity` (`role` `primary_scan`); `end_batch`.
   Report and stop.
4. The researcher approves. Stage 2: `start_batch` ("Anna Reppot: birth and baptism from the
   register"):
   - `update_attachment_transcription`: the German text as written, `language` `de`;
   - `update_attachment_translation`: `en`, "Anna, daughter of Karl Reppot, smith, born 3 May
     1881, baptized 8 May 1881";
   - `update_source_metadata`: `document_date` exact 1881-05-08 (the entry was written at the
     baptism);
   - `create_evidence`: that statement, `subject_refs` Anna and Karl, `attachment_ids` the file,
     `evidence_id` EV-`<ULID>`, surety left at medium because this is a later copy of the register
     (an original entry made at the baptism could be `high`, with the reason);
   - `create_conclusion`: Anna, `born`, value exact 1881-05-03, `surety` medium, `evidence_refs`
     `["S-…#EV-…"]`, reasoning "Baptism register gives the birth date";
   - `create_conclusion`: Anna, `baptized`, exact 1881-05-08, citing the same evidence;
   - `end_batch`.
5. Report: the two batches, the proposals in order, the surety and why, and that the occupation
   "smith" for Karl is in the evidence but not proposed as a fact (ask whether they want it).
