# Duplicates, placeholders and deleting

## What you can and cannot do

| Thing | Over MCP (you) | In the app (the researcher) |
|---|---|---|
| Remove a fact (a duplicate or empty statement) | Propose `delete_conclusion` with a `reason`, only with the researcher's OK and after what pointed at it has moved; it waits in the Review queue like any write | Delete the fact on the person's edit page |
| Mark two people as different, or as likely the same | Propose `mark_disambiguation_relation` (`different` or `candidate_same`, with reasoning) | The name-disambiguation page |
| Merge two people into one | Not possible | Not possible in Otlet today: keep both, marked `candidate_same`, with a `duplicate` to-do |
| Delete a person, source or place | Not possible | Not possible in Otlet today |
| Delete a photo, album or collection | Not possible | Possible (each is one change in git history, so it can be brought back) |
| Remove a file nobody uses | Not possible (`find_unreferenced_attachments` and `audit_blobs` only report) | Storage maintenance |

Never work around a missing delete (by emptying a record, renaming it "DELETE ME", or moving all its
facts away without being asked). Tell the researcher what you would delete and why; they decide.

## Two people who may be one

`get_tree_quality` with `check: "possible-duplicate"` lists pairs with the same name and births within
two years (the issue's `other_id` is the other person).

1. **Compare** both with `get_entity`: every fact with its dates and places, parents, spouses,
   children, the sources each cites. Look at who proposed each record and when (an import often makes
   the second copy).
2. **Decide what the evidence says**, not what the names suggest. Same parents, same spouse, or the
   same record cited from both: likely one person. Different parents, or overlapping lives in two
   places: two people.
3. **Propose:**
   - clearly two people: `mark_disambiguation_relation` `{ entity_id_a, entity_id_b, relation:
     "different", reasoning }`. Once approved, the quality check stops flagging the pair.
   - likely one person: `mark_disambiguation_relation` with `relation: "candidate_same"` and the
     reasoning; `add_todo` of kind `duplicate` on both (`check: "possible-duplicate"`, `refs` with the
     other person) saying which record looks more complete.
   - unsure: a `duplicate` to-do with what you compared, nothing else.
4. **Only if the researcher asks** you to consolidate: propose the missing facts, citations and
   relations on the record to keep (`create_conclusion`, `update_conclusion`, `update_person_relations`
   with the evidence), in one batch or on a branch. The other record stays; there is no merge.

Each `mark_disambiguation_relation` needs the researcher's yes, even when they asked you to approve
your batches as you go. Check `list_staged_writes { target_entity, status: "proposed" }` for both
people first: a mark already waiting isn't answered `already_proposed`, it is staged again.

Relatives of a duplicate often point at only one copy (a child linked to one father record, a
marriage to the other). List those links in the to-do so the researcher sees the whole picture.

## The same fact twice

A duplicate is two statements of the same fact with the same date and place, or the same value
(often from two imports); a full date and a year-only version of the same year count too. If the two
statements give **different years**, it is not a duplicate but a conflict: keep both, mark the
better-supported one preferred with reasoning (with the researcher's OK), or open an `inconsistent`
to-do. This is the same rule as in the `person-review` skill.

1. Pick the better statement: the one with more and better evidence, the fuller date.
2. Move everything that points at the weaker one onto it:
   - `update_conclusion` with the full `evidence_refs` and `attachment_ids` (current list plus the
     other's), and `preferred: true` on single-valued facts, in one call;
   - photos linked to the weaker statement: `find_photos { event: "P-…#CO-…" }`, then `update_photo`
     with its `events` list pointing at the better one;
   - to-dos whose `refs` name it: `update_todo` with the new ref.
3. Ask. With the researcher's OK, propose `delete_conclusion` `{ entity_id, conclusion_id, reason:
   "duplicate of CO-…" }` only **after the move is approved** (a later round, or at once on a branch),
   so no citation, photo link or to-do ref is left pointing at nothing.

## Placeholder facts

Imports leave stubs: an occupation or residence whose value is only the tag (`OCCU`, `RESI`), or a
fact with no value at all. If a record in the archive gives the content, fill it, citing the record:
`update_conclusion` `value_patch` works only when the value is an object (a residence with a place);
a plain-text value such as `OCCU` can't be patched, so propose a new statement with
`create_conclusion` and then, once it is approved, the stub's removal. Otherwise, with the
researcher's OK, propose `delete_conclusion` with the reason "empty imported placeholder". Several
across the tree: list them first and ask once.

## On a branch

For a large clean-up (many duplicates after an import), suggest a branch and open it when the
researcher agrees (`branches-and-review` skill): your writes there apply at once, you can check the quality on the branch (`get_tree_quality` with
`branch`), and the researcher reviews the whole clean-up record by record before it reaches main.
