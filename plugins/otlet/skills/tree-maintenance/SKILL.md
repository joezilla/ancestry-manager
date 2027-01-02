---
name: tree-maintenance
description: Keep a whole Otlet family archive healthy, working from its quality worklist. Use when asked what to fix first or clean up across the tree, how good the tree is, to work through one kind of problem for many people (no birth record, unsourced facts, scans not on a fact, one-sided relations, likely duplicate people), or to deal with duplicates, placeholders and deletions. For one person's full review use person-review; for branches and the review queue, branches-and-review; for the research method itself, otlet-research.
---

# Tree maintenance

The route to a clean tree: know where it stands, fix the problems that matter most first (the
researcher's own line before distant cousins), flag what can't be fixed now, and check again.

Follow the method in the `otlet-research` skill (evidence before conclusions, careful surety, no
silent autocorrect, a to-do instead of a guess, approving only when asked). Tools are named here by
their bare names; in Claude Code they are `mcp__plugin_otlet_otlet__<tool>`. Work only through these
tools.

Provenance for this skill's writes (the rest of the envelope as in `otlet-research`):

```json
{ "model": "<your model id>", "version": "<your model's version, or today's date>", "prompt_template_id": "otlet/tree-maintenance@3.0.0" }
```

## 1. Where the tree stands

`get_tree_quality` with no arguments: the overall score (0 to 100; red, amber, green), four areas
(missing data, inconsistencies, evidence gaps, duplicates) and every check ranked by impact. The
score weights the home person's line: direct ancestors count most, close family half, others little
(`home` picks another person's line). `include_stats: true` adds counts of what the archive holds.

Tell the researcher the score, the weakest area and the top three or four checks, in plain words.
Check ids, what each means and its fix: [references/worklist.md](references/worklist.md).

## 2. Pick the work

- `get_tree_quality` with `check` lists the people it affects, ancestors first, each with the detail
  and `refs`, and whether an open to-do already covers it (`has_open_todo`; a to-do closed `done` or
  `wontfix` doesn't count). Narrow with `lineage`, a list (`["ancestor"]`, or with `close`, `other`),
  and page with `limit` and `offset` (the answer has `total`).
- Start where the impact is highest and the fix is cheapest: documents already in the archive that
  aren't linked (`media-not-on-fact`, `uncited-evidence`) before records that must be found.
- Agree the scope with the researcher ("the 12 ancestors without a birth record"). One person in
  depth is the `person-review` skill; many people with the same problem is this one.
- `list_todos` (no subject) shows the open research questions across the archive, a page at a time
  (`total`, `limit`, `offset`); add `status: ["open", "done", "wontfix"]` to see closed ones too.
  Don't open what is already there, and don't re-open a question closed `wontfix`.
- Before the first write: know where it lands and whether the token belongs to a workspace user
  ("Know where you are" in `branches-and-review`), and what already waits: `list_batches { status:
  "open" }` and `list_staged_writes { status: "proposed", proposed_by_agent: "tree-maintenance" }`.
  The write tools used here don't answer `already_proposed`; a repeated call stages a second copy.

## 3. Work a check

For each person on the list: read the record (`get_entity`, the cited sources), fix what the evidence
in the archive supports, and open a to-do (`add_todo`, with the `check` id) for what needs a record
nobody has found yet. Passing `check` marks the problem as handled on the quality page.

Batches keep the review readable: one batch per check and family ("Reppot line: births linked to their
baptism entries"). Before the next batch that builds on one, check what was approved
(`list_staged_writes { batch_id }`). More than about 20 writes, a whole family line or anything
experimental: suggest a branch, open it when the researcher agrees, and ask for its review
(`branches-and-review` skill).

A request to approve your batches as you go covers mechanical fixes only (citations, links, to-dos),
never removing a fact, marking two people, a changed date or place, a relation change or a choice
between conflicting statements. Possibly living people (person-review, core records): no details of
theirs in notes or to-dos.

## 4. Duplicates, placeholders and deleting

Details: [references/duplicates-and-deletes.md](references/duplicates-and-deletes.md).

- **Two people who may be one** (`possible-duplicate`): compare both records side by side (facts,
  parents, spouses, sources). Don't move or remove anything on your own. Propose
  `mark_disambiguation_relation` with `different` (clearly two people; the check then stops flagging
  the pair) or `candidate_same` (likely one person, with your reasoning), and open a `duplicate` to-do
  on both. Otlet has no tool, over MCP or in the app, that merges or deletes people.
- **The same fact twice** (same date and place, or the same value), **or an empty placeholder fact:**
  move citations, media, photo links and to-do refs onto the better statement; once that move is
  approved, and with the researcher's OK, propose `delete_conclusion` with a `reason`. Different
  years are a conflict, not a duplicate: keep both.
- **Deleting:** over MCP you can only propose removing a fact (`delete_conclusion`), and only with the
  researcher's OK. You cannot delete people, sources, places, photos, albums or collections. The
  researcher deletes photos, albums and collections in the app; say which ones and why, and leave it
  to them.

## 5. Check again

Fixes on main count once the researcher has approved them (on a branch, once it is merged). Then run
`get_tree_quality` again, report how the score and the checks moved, close to-dos the fixes settled
(`update_todo`, `status: "done"` with a resolution), and suggest the next check.

## Report

The score before and after (or "after approval"), what you fixed and for whom (names first, ids
after), the batch or branch, the to-dos opened and closed, duplicates marked, what waits for the
researcher's decision, and anything only they can do in the app.
