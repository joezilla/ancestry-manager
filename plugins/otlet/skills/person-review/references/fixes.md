# Fix recipes

Every write carries `_provenance` (see the person-review SKILL.md) and a fresh `_request_id`
(`<ULID>`, one per logical write; reuse it only to retry the identical call). Group each round in a
batch: `start_batch` with a description ("Anna Reppot: birth and marriage records linked"), the
returned id as `_batch_id` on each write, `end_batch` when the round is done. On a branch pass the
same `branch` on every call, `start_batch` and `end_batch` included.

On main your writes are proposals. A later write can only build on an earlier one once the researcher
has approved it (or you approved it because they asked). When a fix needs two or three rounds, say so
in your report and wait, or do the whole review on a branch, where writes apply at once.

## Gallery document to source, evidence, citation

The app applies attachments before it creates a source inside one batch, so the source goes first.

1. **Round A.** `create_source` with
   - `title`: what it is, where and when ("Birth of Anna Reppot, register office Neustadt 1881, no. 112");
   - `source_type`: a conventional value such as `birth_record`, `baptismal_record`, `marriage_record`,
     `death_record`, `burial_record`, `church_record`, `census`, `photograph`;
   - `author`: the issuing office or archive.
   Wait for the approval (or approve only if the researcher asked you to).
2. **Round B**, in this order:
   - `attach_to_entity` `{ target_entity: "S-…", attachment_id: "AT-…", role: "primary_scan" }`, reusing
     the attachment the gallery already has. Never upload the file again.
   - `create_evidence` `{ target_source_id, statement, subject_refs, surety, reasoning_note,
     attachment_ids, evidence_id }`: the statement is what the record says, with the transcription;
     `subject_refs` lists everyone it names who is in the tree; mint `evidence_id` (EV- plus a fresh
     ULID) so round C can cite it. Surety as `otlet-research` says (medium unless the record warrants
     more, with the reason).
3. **Round C.** `update_conclusion` on each fact it supports: `evidence_refs` = the current list plus
   `S-…#EV-…`, `attachment_ids` = the current list plus `AT-…`.

If the document has no transcription yet, put one on the attachment (`update_attachment_transcription`)
from the image the researcher gave you, keeping the original spelling, and say how sure you are of
each reading (old handwriting needs care).

## Link existing evidence or media to a fact

`update_conclusion` `{ entity_id, conclusion_id, evidence_refs: [...all], attachment_ids: [...all] }`.
Both lists replace what is there: `get_entity` first and add to the current list. One proposal per
fact per round.

## Fill text

`update_conclusion` `value_patch` merges into the fact's value: `title`, `description`, `place_text`,
`place_ref`, `spouse`, `spouse_ref`, `value` (plain text), `date`. A key set to `null` removes it. Give
a reasoning that quotes the old value when you change one.

## Preferred

`update_conclusion { preferred: true }` demotes the other statements of that fact in the same write.
`create_conclusion` with `preferred: true` does the same. Use it only on single-valued facts (birth,
death, baptism, burial, cremation, cause of death, name); occupations and residences can have many.

## Duplicate and placeholder facts

1. Move the citations and media of the weaker statement onto the better one (`update_conclusion` with
   the full lists) and make the better one preferred.
2. Ask the researcher. With their OK, propose `delete_conclusion` `{ entity_id, conclusion_id, reason }`
   ("duplicate of CO-…", "empty imported placeholder"). It is a proposal like any write; the media the
   fact linked stay, and git history keeps the old version.

## Relations

- A marriage fact naming a spouse who is not linked: `update_person_relations` (kind spouse, with
  `evidence_refs`), or `update_conclusion` `value_patch` `{ spouse_ref: "P-…" }` when the relation
  exists and the fact lacks the link.
- A one-sided or dangling relation: read both people first; propose the fix with the evidence, or a
  to-do of kind `inconsistent` if you can't tell which side is right.

## To-dos

`add_todo` `{ subject, title, kind, priority, details, refs, check }`, `update_todo` to close one,
`list_todos { subject }` to see what is open. To-dos are written at once, not staged. Put what you
already searched in `details` (archive, register, years, result) so the next search doesn't repeat it.
Pass `check` (e.g. `no-birth`) when a quality check raised the problem. Don't add to-dos for people the
researcher hasn't asked about.
