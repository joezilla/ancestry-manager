# Fix recipes

Every write carries `_provenance` (see the person-review SKILL.md) and a fresh `_request_id`
(`<ULID>`, one per logical write; reuse it only to retry the identical call). Group each round in a
batch: `start_batch` with a description ("Anna Reppot: birth and marriage records linked"), the
returned id as `_batch_id` on each write, `end_batch` when the round is done. On a branch pass the
same `branch` on every call, `start_batch` and `end_batch` included.

On main your writes are proposals. A later write can only build on an earlier one once the researcher
has approved it (or you approved it because they asked). When a fix needs two or three rounds, say so
in your report and wait, or do the whole review on a branch (suggest it; open it when the researcher
agrees), where writes apply at once.

**Between rounds:** `list_staged_writes { batch_id }` for the last round. Build only on what was
approved; a rejected or still-waiting prerequisite stops the writes that need it. Report rejections
with the reason the researcher gave.

**Nothing twice:** these tools don't answer `already_proposed`. Before each write, check
`list_staged_writes { target_entity, status: "proposed" }` for the record (the person, or the source)
and skip what is already waiting. A waiting `create_source` shows no target there, which is one more
reason to mint its `source_id` and keep it in your report.

## Gallery document to source, evidence, citation

Only when the document has a transcription, or the researcher gave you the image: you need to know
what it says. Otherwise ask for it, or open a to-do.

The source may have to exist before anything can be attached to it, so the safe order is the source
first, in its own round.

1. **Round A.** `search` for the source first (it may already be in the archive); then
   `create_source` with
   - `source_id`: mint it (`S-` plus a fresh ULID), so the next rounds can point at it and a re-run
     can find it;
   - `title`: what it is, where and when ("Birth of Anna Reppot, register office Neustadt 1881, no. 112");
   - `source_type`: a conventional value such as `birth_record`, `baptismal_record`, `marriage_record`,
     `death_record`, `burial_record`, `church_record`, `census`, `photograph`;
   - `author`: the issuing office or archive.
   Wait for the approval (or approve only if the researcher asked you to).
2. **Round B**, in one batch (the same `_batch_id` on both), in this order:
   - `attach_to_entity` `{ target_entity: "S-…", attachment_id: "AT-…", role: "primary_scan" }`, reusing
     the attachment the gallery already has. Never upload the file again.
   - `create_evidence` `{ target_source_id, statement, subject_refs, surety, reasoning_note,
     attachment_ids, evidence_id }`: the statement is what the record says, with the transcription;
     `subject_refs` lists everyone it names who is in the tree; mint `evidence_id` (EV- plus a fresh
     ULID) so round C can cite it. Surety as `otlet-research` says (medium unless the record warrants
     more, with the reason). A record about another event (a marriage record giving a spouse's age)
     supports a birth only with low surety and that reason.
3. **Round C.** `update_conclusion` on each fact it supports: `evidence_refs` = the current list plus
   `S-…#EV-…`, `attachment_ids` = the current list plus `AT-…`.

If the document has no transcription yet, put one on the attachment (`update_attachment_transcription`)
from the image the researcher gave you, keeping the original spelling, and say how sure you are of
each reading (old handwriting needs care).

## Link existing evidence or media to a fact

`update_conclusion` `{ entity_id, conclusion_id, evidence_refs: [...all], attachment_ids: [...all] }`.
Both lists replace what is there: `get_entity` first and add to the current list. One proposal per
fact per round, with every change for that fact in it (both lists, `value_patch`, `preferred`).

Evidence you found only by a name search (its `subject_refs` don't include the person) may be about
someone else: ask the researcher before citing it.

## Fill text

`update_conclusion` `value_patch` merges keys into the fact's value, **only when that value is an
object** (or empty): `title`, `description`, `place_text`, `place_ref`, `spouse`, `spouse_ref`,
`value`, `date` (a date value). A key set to `null` removes it. Adding a missing date to a birth whose
value has a place works this way.

The server refuses `value_patch` when the fact's value is plain text (an occupation "Farmer", an
imported `OCCU`) or a bare date (the `born`, `baptized`, `married`, `died` and `buried` facts hold
only a date, so their place can't be added this way either: put it in the evidence and ask the
researcher to set it in the app). For those, propose a new statement with `create_conclusion`
(`preferred: true` on a single-valued fact, the record in `evidence_refs`) and, with the researcher's
OK and once the new one is approved, the old one's removal (below).

Give a reasoning that quotes the old value when you change one. A changed date or place always needs
the researcher's OK first.

## Preferred

`update_conclusion { preferred: true }` demotes the other statements of that fact in the same write.
`create_conclusion` with `preferred: true` does the same. Use it only on single-valued facts (birth,
death, baptism, burial, cremation, cause of death, name); occupations and residences can have many.
Before you propose it, check `list_staged_writes { target_entity }` for proposals still waiting on
the other statements of the fact (their approval could undo yours).

## Duplicate and placeholder facts

A duplicate is the same fact with the same date and place (or the same value). Different years are a
conflict, not a duplicate: keep both (see [audit-codes.md](audit-codes.md)).

1. Move everything that points at the weaker statement onto the better one:
   - its citations and media: `update_conclusion` on the better one with the full lists (current
     plus the other's), and `preferred: true` on single-valued facts;
   - photos that show it: `find_photos { event: "P-…#CO-…" }`, then `update_photo` with the `events`
     list changed to the better statement (the list replaces the old one);
   - to-dos that name it in `refs`: `list_todos` and `update_todo` with the new ref.
2. Ask the researcher. With their OK, and only **after the move is approved** (a later round, or at
   once on a branch), propose `delete_conclusion` `{ entity_id, conclusion_id, reason }` ("duplicate of
   CO-…", "empty imported placeholder"). It is a proposal like any write; the media the fact linked
   stay, and git history keeps the old version. A standing "approve as you go" never covers it.

## Relations

Ask the researcher before any relation change; a standing "approve as you go" doesn't cover them.

- A marriage fact naming a spouse who is not linked: `update_person_relations` (kind spouse, with
  `evidence_refs`), or `update_conclusion` `value_patch` `{ spouse_ref: "P-…" }` when the relation
  exists and the fact lacks the link.
- A one-sided or dangling relation: read both people first; propose the fix with the evidence, or a
  to-do of kind `inconsistent` if you can't tell which side is right.

## To-dos

`add_todo` `{ subject, title, kind, priority, details, refs, check }`, `update_todo` to close one,
`list_todos { subject, status: ["open", "done", "wontfix"] }` to match before adding (page with
`limit` and `offset`). To-dos are written at once, not staged, on the branch you pass (to-dos on a
branch reach main only when it is merged). Put what you already searched in `details` (archive,
register, years, result) so the next search doesn't repeat it. Pass `check` (e.g. `no-birth`) when a
quality check raised the problem. Don't add to-dos for people the researcher hasn't asked about, and
no living person's details in them.

A workspace user's to-dos on main are refused (403 `workspace_only`); see the `branches-and-review`
skill.
