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
(face id, person or label, face box), events, `back_text`, notes, albums and `event_options`.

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
- Several photos: one `update_photo` per photo, all in one batch.
- `back_text: null` clears a transcription; only when the researcher asks.

## People in a photo

- `people_add`: a list of `{ "person_id": "P-…" }` or `{ "label": "the bride's sister" }`, each
  with an optional `region` (the face box on the front, as fractions of width and height:
  `{ "x": 0.42, "y": 0.18, "w": 0.1, "h": 0.14 }`). Add a box only when you can see the front and
  tell which face is whom.
- Use `person_id` only when the identification is sound: the back names them and the archive has
  one matching person of the right age, or the researcher told you. Otherwise use a `label` with
  the name as written ("Anna (back)") and say in your report who it might be.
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

1. Stage 1: `upload_attachment` + `create_attachment` for the front (and the back). Approval needed
   before the next step.
2. Stage 2: `create_photo` with `front_attachment_id` (required), `back_attachment_id`,
   `album_ids`, `title`, `date`, `place_ref` / `place_text`, `people` (same items as `people_add`),
   `back_text`, `events`, `notes`, `tags`, `original_artifact_id` (the physical print, if recorded).
   The answer's `target_entity` is the album; find the photo with `find_photos` `album_id` or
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

A new album's id is in the staged payload, not the answer; after approval `list_albums` shows it.
Removing a photo from an album never deletes the photo; deleting albums or photos is done in the
app, not over MCP.

## Example (invented people)

The researcher: "Transcribe the backs in the Reppot album; the scans of the backs are in this folder."

1. `list_albums` → "Reppot family prints"; `find_photos` with `album_id` and
   `back_untranscribed: true` → 3 photos. Match each to a back scan by the file names the researcher
   gave (ask if unclear).
2. Read the backs. One says "Anna u. Karl / im Garten 1905".
3. `search` "Reppot": one Anna Reppot (born 1881) and one Karl Reppot; a garden photo of 1905 fits
   both, but nothing on the front shows which face is whom.
4. `start_batch` ("Reppot album: 3 photo backs"); `update_photo` with `back_text` (as above),
   `people_add` Anna and Karl by `person_id` without face boxes, `date` "1905"; the other two
   photos likewise; `end_batch`.
5. Report: each back quoted with its reading, who was tagged and why (and that no face boxes were
   set), and the one back you couldn't read, left untouched for the researcher.
