---
name: photos-and-collections
description: How to work with photos, albums and collections of documents in an Otlet archive. Transcribe the handwriting on the backs of photos, tag who is in a picture and link it to their facts, add photos and arrange albums, group sources into collections (a family's letters), and record when a document was written and who wrote it, received it or is mentioned in it. Use for photos, photo backs, albums, collections, correspondence, document dates and writers, recipients and people mentioned. To add a document's content as evidence on a fact, use document-to-evidence.
---

# Photos, albums and collections

Workflows for the archive's pictures and for grouping its documents. The method (evidence vs
conclusion, surety, no silent corrections, `_request_id`, batches, approving only when asked) is in
the **otlet-research** skill; follow it throughout. Tools are named bare here; in Claude Code they
are `mcp__plugin_otlet_otlet__<tool>`.

## Seeing the images

No Otlet tool hands you an image's pixels. `get_photo` and `find_photos` give the front and back
attachment ids, not the pictures. Work from images the researcher gives you: files on their
computer (open them with your file tools) or pictures pasted into the chat. Never fetch them
through Otlet's HTTP API. If you can't see the back, don't transcribe it; ask for it. HEIC or TIFF:
read a JPEG copy (the document-to-evidence skill says how).

## Photo backs

1. `find_photos` with `back_untranscribed: true` lists photos whose back has no transcription yet
   (paged with `limit`/`offset`). Photos with no back scan at all aren't in that list (rows with
   `has_back` false): see [references/photos.md](references/photos.md#no-back-scan-yet).
2. **`get_photo` each photo before you write**: its date, place, people already tagged, `notes` and
   any `back_text`. Skip what is already there.
3. Ask the researcher for the back images you need (a batch at a time), or use the ones they gave.
4. `start_batch` ("Photo backs: Reppot album, 12 prints"), then per photo one `update_photo` with:
   - `back_text`: `{ "text": <as written, line breaks kept>, "language": "de", "translation": <in the researcher's language> }`;
   - `people_add`, only for people not yet tagged: `{ "label": "Anna (back)" }` with the name as
     written, or `{ "person_id": "P-…" }` when the identification is sound (photos.md says when);
   - `date` (free text as written: "Juni 1921", "abt. 1925") and `place_text` only if the photo
     has none. Don't overwrite a date or place already there: mention the difference in your report.
5. `end_batch`. `update_photo` has no reasoning field: quote the handwriting and your reading of it
   in your report. `notes` **replaces** the photo's notes: leave it out, or send the existing notes
   with your addition below them.

Details, face boxes and what not to infer: [references/photos.md](references/photos.md).

## What a photo shows

Link a photo to the facts it shows with `update_photo` `events`: a person's fact (`P-…#CO-…`, from
`get_photo`'s `event_options`, which lists the facts of the people tagged) or an event (`E-…`).
`events` **replaces** the list: send the existing ones too. Tag the people first (approved), then
the events.

## New photos

Two stages, because `create_photo` needs its files and its albums **approved**:

1. `upload_attachment` (front, and back if there is one) and `create_attachment` for each, same
   `_batch_id` (the steps, size limit and file types are in the document-to-evidence skill). A new
   album can go in this batch too. On main, report and stop for approval; on a branch, go on.
2. `create_photo` with `front_attachment_id`, `back_attachment_id`, `album_ids`, and what is known:
   `title`, `date`, `place_text` or `place_ref`, `people`, `back_text`, `notes`. The answer names
   the album, not the photo: find the new photo afterwards with `find_photos` `album_id`.

## Albums

- `list_albums` (all, flat; `parent_id` gives the nesting), `get_album` (its sub-albums and photos
  in order). Look before creating: `create_album` doesn't answer `exists`, so a repeat makes a
  second album with the same title.
- `create_album` with `title`, `kind` (`personal`, `family-history`, `other`), optional
  `description`, `date_range` (free text), `parent_id` for a sub-album.
- `update_album` renames, moves (`parent_id`), describes or sets `cover_photo_id`.
- `update_album_items`: `add` photo ids (at `position`, default the end), `remove` (the photo
  stays in the archive), or `order` (the full order). A photo can be in several albums.

## Collections, document dates and people on a document

A collection is a titled set of sources (a family's letters, a box of deeds); collections nest.
Adding a source to one never changes the source.

- Read: `list_collections`, then `get_collection` (sources sorted by document date, with their
  people and roles; filter with `person_id`, `role`, `year`, `include_subcollections`).
- Create: `create_collection` with `title`, `description`, `parent_id`, `sources`. A title already
  used under the same parent answers `exists` with its `collection_id`: `get_collection` it and,
  unless it is clearly the same set, ask the researcher before filling it.
- Fill: `update_collection_items` with `add_sources` / `remove_sources` and `add_subcollections` /
  `remove_subcollections`. `update_collection` renames, describes or moves.
- **When a document was written**: `update_source_metadata` with
  `frontmatter: { document_date: <DateValue> }`; the DateValue needs `surety`. Collections sort by it.
- **Who wrote, received or is named in it**: `update_source_people` with `add` / `remove` of
  `{ "person_id": "P-…", "role": "writer" }` (roles `writer`, `recipient`, `mentioned`), or `set`
  for the whole list. Read with `get_source_people`. These roles are not evidence: a letter's writer
  is who wrote it; what the letter says about people still goes in evidence (document-to-evidence).

**Approved first**: `create_collection` `sources`, `update_collection_items` (the collection and
its sources), `update_source_people` (the source and the people) and `create_photo` `album_ids`
need approved records. `update_source_metadata` works on a source staged in the same batch. Details
and date shapes: [references/collections.md](references/collections.md).

## Rules that bite

- **Read before you write.** `update_source_people`, `update_collection_items` and
  `update_collection` answer `unchanged` when nothing would change, and `create_collection`
  answers `exists` or `already_proposed`; but `update_photo` and `update_source_metadata` stage a
  second proposal even for an identical change, and tagging a person twice makes two tags. Check
  `get_photo` / `get_source_people` first.
- **Pending work is invisible to reads.** Before staging, look at `list_batches` and
  `list_staged_writes` for writes still waiting on the same photo, album, collection or source.
  Resuming a session: continue only from approved items.
- **Names on a back are evidence of a name, not of a person.** "Anna" on a back is a label until
  something identifies which Anna. A person still waiting for approval can't be tagged: use a label
  now and set `person_id` with `people_update` once they are approved.
- **No silent changes.** Keep the back's spelling; don't "fix" a title, date or caption in passing.
- **Batches**: one batch per album or collection session. More than about 20 writes: suggest a
  branch (otlet-research) and use one only if the researcher agrees; otherwise split the batches.

## Reporting back

List what you looked at, each proposal (photo or source names first, ids after) with the
handwriting quoted, the people you tagged by id or label and why, what waits for approval, and open
questions (unreadable backs; an unsure identification can be a to-do on the person, since to-dos
attach to people, sources, artifacts, places and events, not photos). Don't approve unless asked.

## More

- [references/photos.md](references/photos.md): photo backs, people and face boxes, events, new
  photos, albums, with an example.
- [references/collections.md](references/collections.md): collections, document dates, writer,
  recipient and mentioned, with an example.
- The **otlet-research** skill: the method, provenance, request ids, approvals, branches.
- The **document-to-evidence** skill: uploading files, transcribing documents, evidence and
  citations.
