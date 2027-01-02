---
name: document-to-evidence
description: How to turn a document into sourced facts in an Otlet archive, step by step. Upload a scan, PDF or picture of a record, attach it to a source, put the transcription and translations on the file, record what it says as evidence, and cite that evidence on a person's fact. Use when the researcher gives you a certificate, register entry, census page or other record to add, asks you to transcribe or translate a document in the archive, or to source a fact from one. For photo backs, albums, collections of correspondence and who wrote or received a document, use photos-and-collections.
---

# From document to evidence

This skill is the workflow for one document: file → source → transcription → evidence → citation.
The method behind it (evidence vs conclusion, surety, no silent corrections, `_request_id`,
batches, approving only when asked) is in the **otlet-research** skill; follow it throughout.
Tools are named bare here; in Claude Code they are `mcp__plugin_otlet_otlet__<tool>`.

## 1. See the document first

- No Otlet tool hands you a file's pixels or pages. Read the document from what the researcher
  gives you: a file on their computer (open it with your file tools) or a file pasted into the
  chat. Never fetch it through Otlet's HTTP API.
- You read JPEG, PNG, WebP and PDF. For HEIC or TIFF, read a JPEG copy you make (macOS:
  `sips -s format jpeg <file> --out <copy>.jpg`) but upload the original. Otlet refuses other
  formats (GIF, Word files…): say so before staging anything.
- If you can't see it, or parts are illegible, say so. Never transcribe from a guess, a file name or
  an index entry as if it were the document.

## 2. Check what is already there

- **The source**: `search` with title words and the names in the document, `query` type `source`,
  then `get_entity` on candidates (an Ancestry record id is not searchable; compare titles). A
  source that exists gets the new evidence, and the file only if it isn't on it yet (`get_entity`
  lists its attachments); don't make a second source or upload the same scan twice.
- **The people**: `search`, `get_entity`: their facts and which evidence those already cite. Note
  anything the document contradicts; that becomes evidence and maybe a to-do, never a silent change.
- **Pending proposals**: reads show only approved records. `list_batches` and `list_staged_writes`
  show what is still waiting; don't stage a second copy of a write that is already pending.

## 3. Stage 1: file and source (one batch)

Later steps can only point at a file, source or person that is **approved**. New people the
document names (a child, a witness) come first, in a batch of their own: `create_person`, approved,
then find their ids with `search` (the answer has none). Then `start_batch` ("Anna Reppot: baptism
record, file and source") and, with the same `_batch_id` on every call:

1. `upload_attachment` with `filename` and `content_base64` (no `_provenance` or `_request_id`). It
   is stored at once, not staged, and a retry stores a second copy: keep the first answer.
2. `create_attachment` with the answer's `attachment_id`, `kind`, `mime`, `sha256`, `size_bytes`,
   `storage`, `original_filename` and `local_path` (only if it came back); not `batch_id` or
   `blob_state`.
3. New source only: `create_source` with a `source_id` you mint (S- plus a fresh ULID) so the next
   call can name it, a `title` that says what and whose ("Baptism of Anna Reppot, 1881"),
   `source_type`, and `author` if known.
4. `attach_to_entity` with `target_entity` = the source, `attachment_id`, `role` `primary_scan`
   (`supporting_scan` for an extra page).

`end_batch`. On **main**, report and stop: the researcher approves it (or asks you to). On a
branch (otlet-research) writes apply at once: go on to stage 2.

**Size**: the file travels as base64 inside your call, so upload only small files (tens of KB):
check the size first. For anything larger, ask the researcher to upload it in the app and tell you
the source; continue from there. **An image hosted online** (a record viewer): `create_source`
with `external_image_url` and no upload; there is no file to hold a transcription, so quote the
entry in the evidence statement. Already in the archive (the file on an approved source)? Stage 2.

## 4. Stage 2: what it says (second batch, after approval)

1. **Transcription** on the file: `update_attachment_transcription` with `attachment_id`,
   `transcription` (Markdown, exactly as written) and `language`. Never upload a transcription as a
   separate file.
2. **Translation** (if not in the researcher's language): `update_attachment_translation` with
   `attachment_id`, `language` (BCP 47: `en`, `de`, `en-GB`; reuse the code of an existing
   translation exactly) and `translation`. One per language; the transcription stays as written.
3. **The document's own date** (when it was written, not the event): `update_source_metadata` with
   `source_id` and `frontmatter: { document_date: <DateValue with surety> }`.
4. **Evidence**: `create_evidence` with `target_source_id`, `statement` (what the document says,
   quoted or closely paraphrased), `subject_refs` (the P- ids it names), `attachment_ids` (the
   file it was read from), an `evidence_id` you mint (EV- plus a fresh ULID), and `reasoning_note`.
   Leave `surety` out (medium) unless the source warrants more: see
   [references/transcribing.md](references/transcribing.md#evidence).
5. **Citation on the fact**: a new fact with `create_conclusion` (`target_entity`, `fact`, `value`,
   `surety`, `evidence_refs: ["S-…#EV-…"]`, `reasoning`); an existing fact with
   `update_conclusion` (`entity_id`, `conclusion_id`, `evidence_refs`). `evidence_refs` and
   `attachment_ids` **replace** their lists: send the ones already there too. A citation of
   evidence from the same batch applies only with that evidence: ask the researcher to approve the
   batch whole, or the evidence first.

`end_batch` and report. Full argument lists, value shapes and a worked example:
[references/steps.md](references/steps.md).

## Rules that bite

- **Read before you re-write.** An identical transcription, translation or document date stages a
  second proposal (no `unchanged`). `get_entity` on the attachment shows the transcription as its
  body and lists `translations[]`; `get_attachment_translation` reads one.
- **Dates are DateValues, always with `surety`** (the server refuses one without it when the write
  is approved). `exact` needs a full `YYYY-MM-DD`; a year or month only is `between` with partial
  `from`/`to`, or `circa` for an estimate. Birth, baptism, marriage, death and burial facts take
  only a DateValue: the place goes in the evidence statement and your report.
- **Conservative surety**: a transcript, index or abstract stays medium or lower; a conclusion is
  never surer than its evidence.
- **Some tools have no reasoning field** (`create_source`, `update_source_metadata`,
  `update_attachment_transcription`): put the why in the batch description and your report.
- **Contradictions**: record the document's version as evidence anyway, then either propose an
  alternative fact (not preferred) or open a to-do (`list_todos` first, `add_todo` kind
  `inconsistent`); never change the existing fact. Say which you did.
- **A refused write** (400): fix it and retry in the same open batch with a fresh `_request_id`.
  If you give up, `end_batch` and tell the researcher what to reject.
- **Resuming** a session or a half-done document: `list_batches` and `list_staged_writes` first.
  Continue only from approved items; restage what was rejected, if still wanted. A rejected upload
  stays stored: `find_unreferenced_attachments` lists such files for the researcher to delete in
  the app.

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
