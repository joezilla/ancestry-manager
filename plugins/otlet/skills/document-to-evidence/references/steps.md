# Document to evidence: every call

Arguments are the server's own names. Every write also takes `_provenance`, `_request_id` (a fresh
ULID per logical write) and `_batch_id`; add `branch` when you work on a branch (see the
otlet-research skill). The one exception is `upload_attachment`, which takes only `_batch_id`. Read
the tool descriptions the server sends when unsure; they are the authority.

## Provenance for this skill

```json
{ "model": "<your model id>", "version": "<your model's version, or today's date as YYYY-MM-DD>", "prompt_template_id": "otlet/document-to-evidence@3.0.1" }
```

Same rules as in the otlet-research skill: exact model id, one `version` for the whole session. The
`prompt_template_id` names this skill, so the researcher can see which workflow proposed a write.

## Order: what needs approval first

A write can only point at records that exist. The server checks some of them when you stage the
write, so these must wait until their records are **approved**:

| Needs approved first | Write |
|---|---|
| the attachment | `update_attachment_transcription`, `update_attachment_translation`, `create_evidence` with `attachment_ids` |
| the source | `update_source_people`, putting it in a collection |
| the people | `subject_refs`, `create_conclusion` on them, source roles |

These may go in the **same** batch as the new file or source: `create_attachment` after
`upload_attachment`; `attach_to_entity` to a source created in the batch; `update_source_metadata`
on that source; `create_evidence` without `attachment_ids`; `create_conclusion` citing evidence
created in the batch (with your own `evidence_id`). Such a batch applies cleanly when it is
approved whole; approving the citation alone, or rejecting the evidence, makes the citation fail.

Simplest rule: **stage 1** = file and source; **stage 2** = everything the document says. When the
file is already on an approved source, one batch does it all. On a branch writes apply as you make
them, so stage 2 can follow at once; on main, wait for the researcher's review.

New people the document names (a child, a witness) follow the otlet-research order: `create_person`
in a batch of its own, approved, before evidence or facts point at them. Their ids are not in the
answer; find them with `search` after approval.

## Before staging: pending work

Reads (`get_entity`, `search`, `query`) show approved records only. Before you stage, look at
`list_batches` and `list_staged_writes` for writes still waiting on the same source, attachment or
person (from you or another session). Don't stage them again: identical proposals are staged twice.

## Stage 1

| Call | Arguments | Answer |
|---|---|---|
| `start_batch` | `description` | `batch_id` |
| `upload_attachment` | `filename` (with extension), `content_base64` (no `data:` prefix), optional `mime`; `_batch_id`. No `_provenance`, no `_request_id`. | `attachment_id`, `sha256`, `kind`, `mime`, `size_bytes`, `storage`, `original_filename`, `local_path` (git storage only), plus `batch_id` and `blob_state` (queued is fine: the file is usable at once). Stored at once, not staged. |
| `create_attachment` | exactly the upload's `attachment_id`, `kind`, `mime`, `sha256`, `size_bytes`, `storage`, `original_filename`, and `local_path` only if returned; optional `page_count`. Not `batch_id`, `blob_state` or other answer fields. | `staged` |
| `create_source` | `source_id` (S- plus a fresh ULID), `title`, `source_type` (e.g. `church record`, `civil record`, `census`, `letter`, `newspaper`), optional `author`, `external_image_url`, `ancestry_source_id`, `tags` | `staged` (no id in the answer: that is why you mint `source_id`) |
| `attach_to_entity` | `target_entity` (the S- id), `attachment_id`, `role` (`primary_scan`, `supporting_scan`, `other`…), optional `caption` | `staged` |
| `end_batch` | `batch_id` | |

The same steps attach a file to a person (`target_entity` a P- id, e.g. a portrait) or a place; for
a person's profile picture use `attach_portrait_to_person` once the file is approved.

### The upload itself

- **Not idempotent.** Each call stores a new file with a new `attachment_id`, even for the same
  bytes. If a call seems to fail, check `list_staged_writes` and the source before uploading again;
  after a later refusal, reuse the `attachment_id` you already have.
- **Small files only.** The base64 is part of your own output, so keep to files of tens of KB.
  Check the size first (`stat -f%z <file>` on macOS, `stat -c%s <file>` on Linux). Anything larger:
  the researcher uploads it in the app (or drops it on the source) and tells you the source.
- **Accepted types**: JPEG, PNG, HEIC/HEIF, TIFF, WebP, PDF, and audio, video and text files. Other
  types are refused: tell the researcher instead of trying. You can't view HEIC or TIFF: read a
  converted JPEG copy (`sips -s format jpeg <file> --out <copy>.jpg` on macOS), upload the original.
- **A rejected upload stays stored.** Rejecting `create_attachment` doesn't remove the file;
  `find_unreferenced_attachments` lists such files, and the researcher deletes them in the app.
- The base64 comes from the shell: `base64 -i <file>` (macOS), `base64 -w0 <file>` (Linux).

### An image hosted online

For a record you can only view online, `create_source` with `external_image_url` is the whole of
stage 1: no upload, `create_attachment` or `attach_to_entity`. With no file, there is nowhere for a
transcription: quote the entry in the evidence statement (without `attachment_ids`), and suggest
the researcher saves the image and uploads it in the app if they want the scan kept.

## Stage 2

| Call | Arguments | Notes |
|---|---|---|
| `update_attachment_transcription` | `attachment_id`, `transcription` (Markdown), `language` (e.g. `de`, `nl`, or a description such as `Early Modern Dutch`) | `''` clears it; `language: null` clears the language. Not idempotent: read first. |
| `update_attachment_translation` | `attachment_id`, `language` (BCP 47), `translation` (Markdown) | One file per language; `''` removes that translation. `en-GB` and `en-gb` would be two: reuse the code listed in the attachment's `translations[]`. |
| `update_source_metadata` | `source_id`, `frontmatter: { document_date: <DateValue> }` | Also `title`, `author`, `date_published`, `repository`, `source_type`, `tags`. `null` clears a field. The DateValue needs `surety`. |
| `create_evidence` | `target_source_id`, `statement`, `subject_refs` (P- ids), `attachment_ids` (AT- ids on that source), `evidence_id` (EV- plus a fresh ULID), `reasoning_note`, optional `surety` | Default surety medium. |
| `create_conclusion` | `target_entity` (P-), `fact`, `value`, `surety`, `evidence_refs` (`S-…#EV-…`), `reasoning`, optional `preferred`, `attachment_ids` | A new fact. |
| `update_conclusion` | `entity_id` (P-), `conclusion_id` (CO-), `evidence_refs`, optional `reasoning`, `attachment_ids`, `value_patch`, `preferred` | `evidence_refs` and `attachment_ids` replace their lists: read the fact first and resend what is there. |

Optional extras: `update_evidence_attachments` (change which files an evidence item points at; it
replaces the list), `update_source_attachments` (caption or role of a file on the source, or unlink
it), `update_source_regions` (mark where on a scan an entry is; send the full list). For a letter,
who wrote and received it: see the photos-and-collections skill (`update_source_people`).

## Refusals and resuming

- **A refused write** (400) in an open batch: read the message, fix the arguments, retry with a
  fresh `_request_id` in the same batch. If it can't be fixed, `end_batch` and tell the researcher
  which of the batch's writes to reject (the others may not make sense alone).
- **Resuming** (a new session, or the researcher rejected part of stage 1): `list_batches` and
  `list_staged_writes` show what is pending, approved or rejected. Continue only from approved
  items: no stage 2 on a source or file that is still waiting or was rejected. Restage rejected
  items only if the researcher still wants them, with fresh `_request_id`s.

## Values

**DateValue** (document dates and vital facts). `surety` is **required**: staging accepts a
DateValue without it, but the approval then fails.

| Precision | Shape | Use for |
|---|---|---|
| `exact` | `{ "precision": "exact", "value": "1881-05-03", "surety": "medium" }` | a full date (day required) |
| `between` | `{ "precision": "between", "from": "1881-05", "to": "1881-05", "surety": "medium" }` | a month or year only, or a range |
| `circa` | `{ "precision": "circa", "value": "1881", "tolerance_years": 2, "surety": "low" }` | an estimate (from an age, say) |
| `before` / `after` | `{ "precision": "before", "value": "1881-05-08", "surety": "medium" }` | "born before the baptism" |

Partial dates are `YYYY` or `YYYY-MM`. Keep the precision the source gives; `surety` is `low`,
`medium` or `high`, no higher than the source supports.

**Fact values:** `born`, `baptized`, `married`, `died` and `buried` take a DateValue only (the
server refuses a place inside it, and `value_patch` can't add one); record the place in the
evidence statement, and mention it in your report so the researcher can set it in the app. `name`
takes a string. Other facts (`residence`, `occupation`, a custom event) take an object with keys
such as `date`, `place_text`, `place_ref` (PL-), `description`, `value`, `title`.

## Worked example (invented people)

The researcher: "Here is an extract from the baptism register for Anna Reppot (a PDF on my
desktop). Add it."

1. Check the size (40 KB: fine to upload). Open the PDF. It is a certified extract, in German:
   "Auszug aus dem Taufregister … Anna, Tochter des Karl Reppot, Schmied, geb. 3. Mai 1881,
   getauft 8. Mai 1881 … ausgestellt 12. März 1938".
2. `search` "Anna Reppot", "Karl Reppot", "Taufe Reppot": Anna and her father Karl exist; no
   baptism source yet. Anna has no birth fact. `list_staged_writes`: nothing pending for them.
3. Stage 1: `start_batch` ("Anna Reppot: baptism extract 1938, file and source");
   `upload_attachment`; `create_attachment`; `create_source` (`source_id` S-`<ULID>`, title
   "Baptism of Anna Reppot, 1881 (extract of 1938)", `source_type` `church record`);
   `attach_to_entity` (`role` `primary_scan`); `end_batch`. On main: report and stop.
4. The researcher approves. Stage 2: `start_batch` ("Anna Reppot: birth and baptism from the
   register extract"):
   - `update_attachment_transcription`: the German text as written, `language` `de`;
   - `update_attachment_translation`: `en`, "Extract from the baptism register … Anna, daughter of
     Karl Reppot, smith, born 3 May 1881, baptized 8 May 1881 … issued 12 March 1938";
   - `update_source_metadata`: `document_date` `{ "precision": "exact", "value": "1938-03-12",
     "surety": "high" }` (the date the extract was written, printed on it; not the baptism);
   - `create_evidence`: that statement, `subject_refs` Anna and Karl, `attachment_ids` the file,
     `evidence_id` EV-`<ULID>`, surety left at medium because this is a later copy of the register
     (the original entry, made at the baptism, could be `high`, with the reason);
   - `create_conclusion`: Anna, `born`, value `{ "precision": "exact", "value": "1881-05-03",
     "surety": "medium" }`, `surety` medium, `evidence_refs` `["S-…#EV-…"]`, reasoning "Baptism
     register extract gives the birth date";
   - `create_conclusion`: Anna, `baptized`, exact 1881-05-08 (surety medium), citing the same
     evidence;
   - `end_batch`.
5. Report: the two batches, the proposals in order, the surety and why, that the conclusions cite
   evidence from the same batch (approve the batch whole), and that the occupation "smith" for Karl
   is in the evidence but not proposed as a fact (ask whether they want it).
