---
name: person-review
description: Review and clean up one person (or a short list of people) in an Otlet family archive, fact by fact. Use when asked to review, audit, sanity-check, clean up or fix up a person, their facts, sources or media, or to open to-dos for a person's missing birth, marriage and death records. Finds unsourced facts, scans and evidence not linked to the fact they support, duplicate or placeholder facts, date conflicts and broken relations, and proposes the fixes through the Otlet MCP tools. For what to work on across the whole tree use tree-maintenance; for branches and the review queue, branches-and-review.
---

# Person review

Goal: every fact on the person is backed by the records and media that support it, and nothing
contradicts. On the person's Facts tab in Otlet, each event should show its citations and its scan,
not leave the documents sitting in the gallery.

Follow the method in the `otlet-research` skill (evidence before conclusions, careful surety, no
silent autocorrect, a to-do instead of a guess, approving only when asked). Tools are named here by
their bare names; in Claude Code they are `mcp__plugin_otlet_otlet__<tool>`. Work only through these
tools: never read the archive's files or call Otlet's HTTP API yourself.

Provenance for this skill's writes (the rest of the envelope as in `otlet-research`):

```json
{ "model": "<your model id>", "version": "<your model's version, or today's date>", "prompt_template_id": "otlet/person-review@3.0.1" }
```

## 1. Audit (read only)

1. Find the person (`search` by name, or the id the researcher gave) and confirm with the researcher
   if several people match.
2. `get_tree_quality` with `person_id`: the person's score and issues. Each issue has a `check`, a
   `detail` and `refs` (the fact `P-…#CO-…`, evidence `S-…#EV-…` or media `AT-…` it is about); the
   answer also counts the open to-dos and lists the checks they already cover.
3. `get_entity` on the person: every fact (conclusion) with its `evidence_refs`, `attachment_ids`,
   `preferred` and surety; the relations; the gallery (`attachments` with their roles).
4. `get_entity` on each cited source (`S-…`) and each gallery item (`AT-…`): what the evidence says,
   the attachment's caption and transcription.
5. `list_todos` with `subject` set to the person and `status: ["open", "done", "wontfix"]`: what is
   open, and what was already settled or given up.
6. **Work already waiting** (it matters when you run again, or after an interrupted session):
   `list_staged_writes { target_entity: <person>, status: "proposed" }` and `list_batches { status:
   "open" }`. Reads show the archive as approved, so your earlier proposals don't show in steps 2 to
   4. Don't propose what is already waiting: the tools this skill uses (`update_conclusion`,
   `create_conclusion`, `create_source`, `create_evidence`, `attach_to_entity`, `delete_conclusion`)
   don't answer `already_proposed`; they stage a second copy.

On a branch, pass the same `branch` on every one of these calls.

Sort what you find into the audit codes below. Most come straight from `get_tree_quality`; a few you
read from the person record. Full table, with how to spot each one and its usual fix:
[references/audit-codes.md](references/audit-codes.md).

| Code | In short |
|---|---|
| `unlinked-media` | A scan or photo in the gallery that is on no fact |
| `uncited-evidence` | Evidence naming the person that none of their facts cites |
| `unsourced` | A fact with no cited evidence (for a birth, marriage or death a scan alone doesn't count) |
| `duplicate` / `placeholder` | The same fact twice with the same date, place or value, or an empty stub (e.g. an imported `OCCU` with no value) |
| `preferred` | A single-valued fact (birth, death…) with none or several marked preferred |
| `date-conflict` / `chronology` | A fact disagrees with its own evidence, two statements give different years, or dates in an impossible order |
| `relation` | A marriage without its spouse link, missing parents, a one-sided or dangling link |
| `place` | Place text not linked to a Place |
| core records | No birth, marriage or death record: see step 4 |

## 2. Look before you change

For every problem, read the record before deciding: the evidence statement, the source title, the
attachment's transcription. Decide what the document proves and for which facts (one certificate
often supports several: a marriage record gives both spouses' births and parents).

You can't see a scan's image through the tools. If a decision depends on what the image says and
there is no transcription, ask the researcher for the image or a transcription. Never change a date
or place from an index, a caption or a file name alone.

- **Mechanical fixes** (no question needed, still proposals): cite evidence on the fact it plainly
  supports when its `subject_refs` already include the person; link a scan the person already has to
  that fact; make a gallery document a source with evidence when a transcription (or the image the
  researcher gave you) shows what it is.
- **Ask first**, in one short list: evidence you found only by a name search (its `subject_refs`
  don't include the person), a gallery document without a transcription, changing a date or place,
  choosing between conflicting statements, changing a relation, detaching a record, removing a fact,
  treating two people as one.

## 3. Fix (staged, in rounds)

Before the first write, know where it lands (main, or the branch the researcher named) and whether
the token belongs to a workspace user: "Know where you are" in the `branches-and-review` skill.

Group each round in a batch (`start_batch`, `_batch_id` on each write, `end_batch`). On main each
write waits in the researcher's Review queue; you approve only when they ask. Recipes, with the order
that works: [references/fixes.md](references/fixes.md).

- **Gallery document → source, evidence, citation.** The source may have to be approved before
  anything can be attached to it, so stage `create_source` (with a `source_id` you mint) first and
  wait; then `attach_to_entity` (reuse the existing `AT-…`, never upload the file again) and
  `create_evidence`, in one batch; then cite it on each fact with `update_conclusion`. If the
  `document-to-evidence` skill is installed, follow it for this part.
- **Link what exists:** `update_conclusion` with the **full** `evidence_refs` and `attachment_ids`
  lists. Both replace the list: read the current values first and never drop one.
- **Fill text:** `update_conclusion` `value_patch` works only when the fact's value is an object
  (date, place, title, description, spouse…). A plain-text value (an occupation) or a bare date can't
  be patched: propose the corrected statement with `create_conclusion` and `preferred: true`.
- **Preferred:** `update_conclusion` with `preferred: true` (demotes the others); single-valued facts
  only. First check `list_staged_writes { target_entity }` for proposals still waiting on the other
  statements of that fact.
- One `update_conclusion` per fact per round, with every change for that fact in it (lists,
  `value_patch`, `preferred`): two waiting proposals that each replace the same list undo each other.
- Before the next round, check the last one with `list_staged_writes { batch_id }`. Go on only with
  what was approved; report rejections with the researcher's reason.

**Approving as you go.** If the researcher asked you to approve your own batches as you go, that
covers only mechanical fixes (citations, links, sources from transcribed documents). It never covers
removing a fact (`delete_conclusion`), marking two people (`mark_disambiguation_relation`), a changed
date or place, a relation change, or a choice between conflicting statements: each needs its own yes.

## 4. Core records → to-dos

Every person should have a birth (or baptism), a marriage for each spouse, and a death (or burial).
Each of those facts needs a record: **cited evidence** on the fact. A scan on the fact without
evidence doesn't count (the quality check doesn't count it either); make it a source with evidence.

Treat a person as possibly living when they are marked living, were born within the last 110 years
with no death or burial fact, or have no known birth year and no death fact. For them: no death
to-do (ask the researcher instead), and keep their details out of notes and to-do texts.

If the record is already among the person's sources or gallery, cite it instead (step 3). Otherwise
open one to-do per gap with `add_todo`, after matching the to-dos from step 1 across all statuses
(never re-open or re-add one that was closed `wontfix`; mention it). Titles, kinds, priorities and
`refs`: [references/core-records.md](references/core-records.md). Close a "Find … record" to-do only
once the citation that settles it is approved (`update_todo`, `status: "done"` and which record was
found and cited); while it waits, say it can be closed after approval.

## 5. Finish

- Check again with `get_tree_quality` (after the researcher approved, or at once on a branch) and say
  which problems you fixed, which you left and why.
- Conflicts that need the researcher's decision become to-dos of kind `inconsistent` or `question`.
- If the researcher keeps a "reviewed" tag or wants the findings kept as a note on the person, propose
  it (`update_person_metadata` with the full tag list, `create_note`); only when they use or ask for it.
- Report: what was linked, what was transcribed, which to-dos you opened or closed, the batch id,
  what needs their decision, and anything they must do in the app themselves.

## Ground rules

- Don't invent data: every date or place you add comes from a document you read, and is cited.
- Prefer original records over indexes and other people's trees; they are often wrong.
- Keep existing tags, citations and media. Only ever add to those lists unless the researcher says
  otherwise.
- Look in other places the researcher keeps records (a family website, an archive account) only when
  they point you there.
- Many people, or more than about 20 writes: suggest a branch (`branches-and-review` skill) and open
  it when the researcher agrees. A worklist across the tree: `tree-maintenance`.
