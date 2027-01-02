---
name: person-review
description: Review and clean up one person (or a short list of people) in an Otlet family archive, fact by fact. Use when asked to review, audit, sanity-check, clean up or fix up a person, their facts, sources or media, or to open to-dos for a person's missing birth, marriage and death records. Finds unsourced facts, scans and evidence not linked to the fact they support, duplicate or placeholder facts, date conflicts and broken relations, and proposes the fixes through the Otlet MCP tools. For what to work on across the whole tree use tree-maintenance.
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
{ "model": "<your model id>", "version": "<your model's version, or today's date>", "prompt_template_id": "otlet/person-review@3.0.0" }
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
5. `list_todos` with `subject` set to the person: what is already open.

Sort what you find into the audit codes below. Most come straight from `get_tree_quality`; a few you
read from the person record. Full table, with how to spot each one and its usual fix:
[references/audit-codes.md](references/audit-codes.md).

| Code | In short |
|---|---|
| `unlinked-media` | A scan or photo in the gallery that is on no fact |
| `uncited-evidence` | Evidence naming the person that none of their facts cites |
| `unsourced` | A fact with no citation and no media |
| `duplicate` / `placeholder` | The same fact stated twice, or an empty stub (e.g. an imported `OCCU` with no value) |
| `preferred` | A single-valued fact (birth, death…) with none or several marked preferred |
| `date-conflict` / `chronology` | A fact disagrees with its own evidence, or dates in an impossible order |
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

- **Mechanical fixes** (no question needed, still proposals): cite evidence or link a scan the person
  already has to the fact it plainly supports; make a gallery document a proper source with evidence.
- **Ask first**, in one short list: changing a date or place, choosing between conflicting
  statements, detaching a record, removing a fact, treating two people as one.

## 3. Fix (staged, in batches)

Group the fixes in a batch (`start_batch`, `_batch_id` on each write, `end_batch`). On main each
write waits in the researcher's Review queue; you approve only when they ask. Recipes, with the order
that works: [references/fixes.md](references/fixes.md).

- **Gallery document → source, evidence, citation.** The source must exist before anything is
  attached to it, so stage `create_source` first and wait for it to be approved; then
  `attach_to_entity` (reuse the existing `AT-…`, never upload the file again) and `create_evidence`;
  then cite it on each fact with `update_conclusion`. If the `document-to-evidence` skill is
  installed, follow it for this part.
- **Link what exists:** `update_conclusion` with the **full** `evidence_refs` and `attachment_ids`
  lists. Both replace the list: read the current values first and never drop one.
- **Fill text:** `update_conclusion` `value_patch` (title, description, place, spouse…).
- **Preferred:** `update_conclusion` with `preferred: true` (demotes the others); single-valued facts
  only.
- One `update_conclusion` per fact per round: two waiting proposals that each replace the same list
  would undo each other. Reads show the archive as approved, so a staged fix isn't visible yet.

## 4. Core records → to-dos

Every person should have a birth (or baptism), a marriage for each spouse, and a death (or burial)
unless they may still be living (born within the last 100 years with no death fact, or marked
living). Each of those facts should be backed by a record: cited evidence or an attached scan.

If the record is already among the person's sources or gallery, cite it instead (step 3). Otherwise
open one to-do per gap with `add_todo`, after checking `list_todos`. Titles, kinds, priorities and
`refs`: [references/core-records.md](references/core-records.md). Close a "Find … record" to-do that
no longer applies with `update_todo` (`status: "done"` and which record was found and cited).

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
- Many people, or more than about 20 writes: do it on a branch (`branches-and-review` skill). A worklist
  across the tree: `tree-maintenance`.
