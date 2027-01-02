---
name: document-to-evidence
description: How to turn a document into sourced facts in an Otlet archive, step by step. Upload a scan, PDF or picture of a record, attach it to a source, put the transcription and translations on the file, record what it says as evidence, and cite that evidence on a person's fact. Use when the researcher gives you a certificate, register entry, census page, letter or other document to add, asks you to transcribe or translate a document in the archive, or to source a fact from one. For photo backs, albums and collections use photos-and-collections.
---

# From document to evidence

This skill is the workflow for one document: file → source → transcription → evidence → citation.
The method behind it (evidence vs conclusion, surety, no silent corrections, `_request_id`,
batches, approving only when asked) is in the **otlet-research** skill; follow it throughout.
Tools are named bare here; in Claude Code they are `mcp__plugin_otlet_otlet__<tool>`.

## 1. See the document first

- There is no Otlet tool that hands you a file's pixels or pages. Read the document from what the
  researcher gives you: a file on their computer (open it with your file tools) or a file pasted
  into the chat. Never fetch it through Otlet's HTTP API.
- If you can't see it, or parts are illegible, say so. Never transcribe from a guess, a file name or
  an index entry as if it were the document.

## 2. Check what is already there

- Look for the source before making one: `search` (title words, names), `query` (type `source`,
  or `ancestry_source_id` for a record from Ancestry), `get_entity` on candidates. A source that
  exists gets the new file and evidence; don't make a second one.
- Look at the people too (`search`, `get_entity`): their existing facts, and which evidence those
  already cite. Note anything the document contradicts; that becomes evidence and maybe a to-do,
  never a silent change.

## 3. Stage 1: file and source (one batch)

The server only lets later steps point at a file or source that has been **approved**, so new files
go in two stages. `start_batch` ("Anna Reppot: baptism record, file and source"), then with the same
`_batch_id` on every call:

1. `upload_attachment` with `filename` and `content_base64` (stored at once, not staged). It answers
   `attachment_id`, `sha256`, `kind`, `mime`, `size_bytes`, `storage`, `original_filename` (and
   `local_path` only with git storage).
2. `create_attachment` with those fields verbatim (`local_path` only if it came back).
3. New source only: `create_source` with a `source_id` you mint (S- plus a fresh ULID) so the next
   call can name it, a `title` that says what and whose ("Baptism of Anna Reppot, 1881"),
   `source_type`, and `author` if known. For an image hosted online, `external_image_url`.
4. `attach_to_entity` with `target_entity` = the source, `attachment_id`, `role` `primary_scan`
   (`supporting_scan` for an extra page).

`end_batch`, then report and stop: the researcher approves it (or asks you to). **Big files:**
`upload_attachment` carries the whole file in the call, which suits small files only (a few hundred
KB). For a larger scan, ask the researcher to upload it in the app and tell you the source; continue
from there.

Already in the archive (the file is on an approved source)? Skip to stage 2.

## 4. Stage 2: what it says (second batch, after approval)

1. **Transcription** on the file: `update_attachment_transcription` with `attachment_id`,
   `transcription` (Markdown, exactly as written) and `language`. Never upload a transcription as a
   separate file.
2. **Translation** (if not in the researcher's language): `update_attachment_translation` with
   `attachment_id`, `language` (BCP 47: `en`, `de`, `en-GB`) and `translation`. One per language;
   the transcription stays as written.
3. **The document's own date** (when it was written): `update_source_metadata` with `source_id` and
   `frontmatter: { document_date: <DateValue> }`.
4. **Evidence**: `create_evidence` with `target_source_id`, `statement` (what the document says,
   quoted or closely paraphrased), `subject_refs` (the P- ids it names), `attachment_ids` (the
   file it was read from), an `evidence_id` you mint (EV- plus a fresh ULID), and `reasoning_note`.
   Leave `surety` out (medium) unless the source warrants more: see
   [references/transcribing.md](references/transcribing.md#evidence).
5. **Citation on the fact**: a new fact with `create_conclusion` (`target_entity`, `fact`, `value`,
   `surety`, `evidence_refs: ["S-…#EV-…"]`, `reasoning`); an existing fact with
   `update_conclusion` (`entity_id`, `conclusion_id`, `evidence_refs`). `evidence_refs` **replaces**
   the list, so include the refs already there. Evidence can be cited in the batch that creates it.

`end_batch` and report. Full argument lists, value shapes and a worked example:
[references/steps.md](references/steps.md).

## Rules that bite

- **Read before you re-write.** Repeating an identical transcription, translation or document date
  stages a second proposal (these don't answer `unchanged`). `get_entity` on the attachment shows
  the transcription as its body and lists `translations[]`; `get_attachment_translation` reads one.
- **Dates are DateValues.** `exact` needs a full `YYYY-MM-DD`; a year or month only is `between`
  with partial `from`/`to`, or `circa` for an estimate. Birth, baptism, marriage, death and burial
  facts take only a DateValue: the place goes in the evidence statement and your report.
- **Conservative surety**: a transcript, index or abstract stays medium or lower; a conclusion is
  never surer than its evidence.
- **Some tools have no reasoning field** (`create_source`, `update_source_metadata`,
  `update_attachment_transcription`): put the why in the batch description and your report.
- **Contradictions**: record the document's version as evidence anyway, then open a to-do
  (`list_todos` first, then `add_todo` kind `inconsistent`) instead of changing the fact.

## Reporting back

Say what the document is, what you transcribed (and what you couldn't read), each proposal in
order (names first, ids after), the batch ids, the surety you chose and why, and what waits for
approval before the next stage. Don't approve unless the researcher asks.

## More

- [references/steps.md](references/steps.md): every call with its arguments, answers and a worked
  example.
- [references/transcribing.md](references/transcribing.md): how to transcribe and translate, how to
  write evidence, surety by kind of source.
- The **otlet-research** skill: the method, provenance, request ids, approvals, branches.
- The **photos-and-collections** skill: photo backs, albums, collections, writers and recipients.
