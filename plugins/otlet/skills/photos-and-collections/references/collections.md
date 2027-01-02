# Collections, document dates and people on a document

Every write takes `_provenance` (with `prompt_template_id` `otlet/photos-and-collections@3.0.0`, as
in [photos.md](photos.md#provenance-for-this-skill)), `_request_id` and `_batch_id`, plus `branch` on
a branch.

## What they are

- A **collection** is a titled, described set of sources: a family's letters, a box of deeds, the
  papers of one household. Collections nest (a sub-collection per correspondent, say). A source can
  be in several collections. Putting a source in a collection never changes, moves or re-uploads it.
  New collections are private.
- A source's **document date** is when the document itself was written (a letter's date), not the
  date of the events it describes. Collections sort by it; undated sources come last.
- A source's **people** say who wrote it (`writer`), who received it (`recipient`) and who is named
  in it (`mentioned`). A source can have several people in each role, and one person can hold
  several roles. These roles are separate from evidence: they describe the document, while what it
  says about people is evidence (the document-to-evidence skill).

## Reading

| Call | Gives |
|---|---|
| `list_collections` | all collections, flat (`parent_id` gives the nesting), with source and sub-collection counts |
| `get_collection` | `collection_id`, optional `person_id` (with `role`), `year`, `include_subcollections`, `limit` (default 200, max 1000), `offset`: the collection, its breadcrumb and sub-collections, its sources by document date with people and roles, and the filter options (people with counts, years) |
| `get_source_people` | `source_id`: the source's people and roles, its document date and its collections |

## Writing

| Task | Call and arguments | Answers |
|---|---|---|
| New collection | `create_collection`: `title`, `description` (Markdown), `parent_id`, `sources` (existing S- ids) | `staged`; `exists` with `collection_id` when a sibling has that title (case ignored); `already_proposed` when the same create is waiting |
| Rename, describe, move | `update_collection`: `collection_id`, `title`, `description`, `parent_id` (null = top level) | `unchanged` when it already looks like that |
| Add or remove sources, nest | `update_collection_items`: `collection_id`, `add_sources`, `remove_sources`, `add_subcollections` (moves that collection under this one), `remove_subcollections` (makes it top level); up to 1000 ids per list | `unchanged` when nothing would change; items already in place are skipped |
| Document date | `update_source_metadata`: `source_id`, `frontmatter: { "document_date": <DateValue> }`; `null` clears it | staged again even when identical: read first |
| Writer, recipient, mentioned | `update_source_people`: `source_id` with `add` and/or `remove` lists of `{ "person_id": "P-…", "role": "writer" }`, or `set` (the complete list; `[]` removes everyone) | `unchanged` when nothing would change |

All of these need the sources (and people) to exist already: a source still waiting for review
can't go into a collection or get people. A new collection's id is in the staged payload and in the
`exists` / `already_proposed` answers; after approval `list_collections` shows it.

## Document dates (DateValue)

| The document says | DateValue |
|---|---|
| "Musterstadt, 3. Nov. 1902" | `{ "precision": "exact", "value": "1902-11-03" }` |
| "November 1902" | `{ "precision": "between", "from": "1902-11", "to": "1902-11" }` |
| Only the year, or a postmark year | `{ "precision": "between", "from": "1902", "to": "1902" }` |
| Undated, but it mentions the new baby born 1903 | `{ "precision": "circa", "value": "1903", "tolerance_years": 1, "surety": "low" }`, and say why in your report |
| "Written before the move in 1905" | `{ "precision": "before", "value": "1905" }` |

`exact` needs a full `YYYY-MM-DD`. Add `surety` when the date is inferred. A date inferred from the
content is a judgment: give your reasoning in the report (the tool has no reasoning field).

## Roles, carefully

- `writer`: the person who wrote or signed it. A letter signed "your Karl" is by Karl only if the
  archive's Karl is the one who fits (correspondents, dates); if unsure, leave the role out and say so.
- `recipient`: the addressee (from the salutation or the envelope).
- `mentioned`: people the document names or clearly refers to. Don't add everyone in a family
  because "they" is used.
- People who aren't in the archive yet: `create_person` first (its own batch, approved), or leave
  them out and list them in your report.

## Example (invented people)

The researcher: "Make a collection of Karl Reppot's letters to Anna and date them."

1. `search` "Reppot letter" and `query` type `source`: four letters, all approved sources, none
   dated, none with people. `list_collections`: no such collection.
2. Read each letter (transcriptions via `get_entity` on its attachment, or the scans the researcher
   gives you). Three have full dates; one says only "Weihnachten 1904".
3. `start_batch` ("Karl Reppot's letters to Anna: collection, dates, writer and recipient");
   `create_collection` (title "Letters from Karl Reppot to Anna Reppot", `sources` the four ids);
   per letter `update_source_metadata` `document_date` (the Christmas one:
   `between` 1904-12 to 1904-12) and `update_source_people` `add` Karl as `writer`, Anna as
   `recipient`, and anyone named as `mentioned`; `end_batch`.
4. Report: the collection, each letter with its date and how you read it, the people and roles, and
   the two people mentioned who aren't in the archive yet.
