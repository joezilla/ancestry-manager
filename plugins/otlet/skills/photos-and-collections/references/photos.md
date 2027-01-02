# Photos and albums in detail

Every write takes `_provenance`, `_request_id` (a fresh ULID per logical write) and `_batch_id`,
plus `branch` on a branch (otlet-research skill). The server's tool descriptions are the authority
on arguments.

## Provenance for this skill

```json
{ "model": "<your model id>", "version": "<your model's version, or today's date as YYYY-MM-DD>", "prompt_template_id": "otlet/photos-and-collections@3.0.0" }
```

## Finding photos

`find_photos` filters (combine as needed; rows carry `id`, `title`, `date`, `has_back`,
`has_back_text`, `people_count`):

| Filter | Finds |
|---|---|
| `back_untranscribed: true` | photos with a back image and no back transcription |
| `untagged: true` | photos with nobody tagged |
| `person_id` | photos of one person |
| `event` | photos showing a fact (`P-…#CO-…`), an event (`E-…`), or any fact of a person (bare `P-…`) |
| `album_id`, `place_ref` | photos in an album, at a place |
| `limit`, `offset` | paging (up to 500) |

`get_photo` with `photo_id` gives the details: front and back attachment ids, date, place, people
(face id, person or label, face box), events, `back_text`, notes, albums and `event_options`. Call
it before every `update_photo`: that tool never answers `unchanged`, so whatever you send is staged.

A photo created without `album_ids` isn't found by `album_id`: look for it with `untagged: true` (if
nobody is tagged), `person_id`, or in the payload of its approved write (`list_staged_writes`).

## Transcribing a back

`update_photo` with `photo_id` and `back_text`:

```json
{ "text": "Anna u. Karl\nim Garten 1905", "language": "de", "translation": "Anna and Karl\nin the garden 1905" }
```

- `text` exactly as written: spelling, abbreviations, line breaks. Mark uncertain readings
  (`Ma[r?]ia`, `[illegible]`), as in the document-to-evidence skill's transcription rules.
- `language` of the writing; `translation` into the researcher's language (leave it out when the
  back is already in it).
- A stamp or printed studio name counts too ("Atelier Reppot, Musterstadt"): transcribe it; it dates
  and places the print.
- Already transcribed (`has_back_text`, or `back_text` in `get_photo`)? Don't send it again; a
  correction is a change to propose with your reason, not a silent rewrite.
- Several photos: one `update_photo` per photo, all in one batch.
- `back_text: null` clears a transcription; only when the researcher asks.

### No back scan yet

`back_untranscribed` lists only photos that have a back image. For a print whose back was never
scanned (`has_back` false in `find_photos` rows): the researcher scans it, you upload it and
`create_attachment` (the document-to-evidence skill), it is approved, then `update_photo` with
`back_attachment_id`, then `back_text` (they can go in the same call once the file is approved).

## Notes

`notes` is Markdown about the picture, and `update_photo` `notes` **replaces** all of it. Your
reasoning belongs in your report. If the researcher wants it on the photo, send the existing notes
from `get_photo` with your addition below them, never your text alone.

## People in a photo

- `people_add`: a list of `{ "person_id": "P-…" }` or `{ "label": "the bride's sister" }`, each
  with an optional `region` (the face box on the front, as fractions of width and height:
  `{ "x": 0.42, "y": 0.18, "w": 0.1, "h": 0.14 }`). Add a box only when you can see the front and
  tell which face is whom.
- Tag only people who aren't on the photo yet (`get_photo` `people`): the same person added twice
  gets two tags.
- Use `person_id` only when the identification is sound: the researcher told you, or the back
  names them and a check of the candidates leaves exactly one: `search` the first name and the
  surname as written (not a surname guessed from the album's title), and rule out every other
  person of that name alive at the photo's date. Otherwise use a `label` with the name as written
  ("Anna (back)") and list the candidates in your report.
- `person_id` must be an approved person. Someone you just proposed gets a `label` now; after
  approval, `people_update` sets their `person_id` on that face.
- `people_update` changes a tagged face by its face `id` (from `get_photo`): set `person_id` once
  someone is identified, fix a `label`, move or clear a `region` (null clears).
- `people_remove` takes face ids. Don't remove someone else's tag without the researcher's say.
- Don't infer ages, relations or events from how people look. A wedding photo is a wedding photo
  when the back or the researcher says so.

## What it shows (events)

`update_photo` `events`: a list of `P-…#CO-…` (a person's fact, e.g. their marriage) or `E-…`.
`get_photo` `event_options` lists the facts of the people already tagged; tag first, then link. The
list **replaces** the current one, so include what is there. A photo back that dates a fact the
archive lacks (a confirmation in 1921) is evidence: suggest adding it (the document-to-evidence
skill can turn the back into a source and evidence if the researcher wants that).

## Dates and places

`date` is free text as written or estimated: "12 May 1921", "abt. 1925", "summer 1938"; `null`
clears it. `place_ref` is a PL- id (`search` for the place), `place_text` free text. Only set them
when the photo has none, or propose a change with a reason in your report; never overwrite silently.

## New photos

1. Stage 1: `upload_attachment` + `create_attachment` for the front (and the back), and
   `create_album` if the photo goes in a new album. On main, approval is needed before the next
   step; on a branch the writes apply at once.
2. Stage 2: `create_photo` with `front_attachment_id` (required), `back_attachment_id`,
   `album_ids`, `title`, `date`, `place_ref` / `place_text`, `people` (same items as `people_add`),
   `back_text`, `events`, `notes`, `tags`, `original_artifact_id` (the physical print, if recorded).
   The albums must be approved (a new album can be approved with the files in stage 1). The
   answer's `target_entity` is the album; find the photo with `find_photos` `album_id` or
   `get_album`.

`update_photo` can also set `front_attachment_id` or `back_attachment_id` later (e.g. the back was
scanned afterwards), once that file is approved.

## Albums

| Task | Call |
|---|---|
| See them | `list_albums` (flat, with `parent_id`, photo counts, covers), `get_album` (`album_id`: breadcrumb, sub-albums, photos in order) |
| Make one | `create_album`: `title`, `kind` (`personal`, `family-history`, `other`), `description` (Markdown), `date_range` ("1920s–1950s"), `parent_id`, `original_artifact_id` (the physical album) |
| Change one | `update_album`: `album_id` and any of `title`, `kind`, `description`, `date_range`, `parent_id` (null = top level), `cover_photo_id` (one of its photos), `original_artifact_id`; null clears |
| Its photos | `update_album_items`: `album_id` with `add` (photo ids) and optional `position`, `remove`, or `order` (the full order) |

`create_album` never answers `exists`: the same title again makes a second album, so check
`list_albums` (and pending writes) first. A sub-album may name a parent created in the same batch
when the batch is approved whole. A new album's id is in the staged payload, not the answer; after
approval `list_albums` shows it.
Removing a photo from an album never deletes the photo; deleting albums or photos is done in the
app, not over MCP.

## Example (invented people)

The researcher: "Transcribe the backs in the Reppot album; the scans of the backs are in this folder."

1. `list_albums` → "Reppot family prints"; `find_photos` with `album_id` and
   `back_untranscribed: true` → 3 photos. Match each to a back scan by the file names the researcher
   gave (ask if unclear). `list_staged_writes`: nothing pending for these photos.
2. `get_photo` each: one has the date "1905" already, nobody is tagged on any of them.
3. Read the backs. One says "Anna u. Karl / im Garten 1905".
4. Candidates: `search` "Anna" and `search` "Karl" (the back gives no surname; the album's title is
   not evidence of one). Two Annas were alive in 1905 (Anna Reppot, born 1881, and Anna Hoff, born
   1870), one Karl (Karl Reppot). Nothing on the front shows which face is whom, and no one Anna is
   left after the check.
5. `start_batch` ("Reppot album: 3 photo backs"); `update_photo` with `back_text` (as above),
   `people_add` `{ "label": "Anna (back)" }` and `{ "label": "Karl (back)" }`, no face boxes, no
   `date` (the photo has one, which agrees); the other two photos likewise; `end_batch`.
6. Report: each back quoted with its reading; the labels and the candidates for each (Karl Reppot
   is the only Karl, so ask whether to tag him by id); that no face boxes were set; the one back you
   couldn't read, left untouched for the researcher.
