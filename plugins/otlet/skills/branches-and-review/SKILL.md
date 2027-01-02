---
name: branches-and-review
description: How to work with branches, snapshots, batches and the review queue in an Otlet family archive. Use when asked which branch you are on, to try something or do bulk work on a branch, to take or compare snapshots, to ask for a branch's review, merge or discard one, to see what is waiting for review, or to approve or reject proposals the researcher names. For the research method itself use otlet-research; for reviewing one person, person-review; for the tree's quality worklist, tree-maintenance.
---

# Branches and review

In Otlet nothing an agent writes reaches the research (main) without the researcher's decision.
There are two ways to get there: **proposals** on main, which wait in the Review queue one by one,
and **branches**, where your writes apply at once and the researcher later merges the branch record
by record. This skill is about choosing between them and handling both. The `person-review` and
`tree-maintenance` skills send their larger jobs here.

Follow the rules in the `otlet-research` skill; they always apply. Tools are named here by their
bare names; in Claude Code they are `mcp__plugin_otlet_otlet__<tool>`. Work only through these tools.

Provenance for this skill's writes (the rest of the envelope as in `otlet-research`):

```json
{ "model": "<your model id>", "version": "<your model's version, or today's date>", "prompt_template_id": "otlet/branches-and-review@3.0.1" }
```

## Know where you are

Check this before the first write of a session.

- Without `branch` every tool reads and writes **main**. No tool tells you which branch the
  researcher has open in the app; if they say they are looking at another branch, or you are meant to
  work on one, pass it as `branch` on **every** call (reads, writes, `start_batch`, `end_batch`,
  to-dos). If it isn't clear which branch they mean, ask.
- `list_branches`: main first, then each branch with its title, purpose, kind (`ai`, `hypo`,
  `work`, `plain`), who opened it, `ahead` (changes main lacks) and `behind` (main's changes it lacks),
  the review request, proposals still waiting on it, and whether it is yours.
- **Workspace users.** If `list_branches` shows a `work/<user>/…` branch marked yours, the token
  belongs to a workspace user. For them the server still stages record writes on main (they wait in
  the Review queue like anyone's), but refuses to-dos and approvals on main with 403
  `workspace_only`. Ask the researcher where to work before the first write: normally their
  `work/<user>/…` branch, for everything. If a to-do or an approval answers `workspace_only` after you
  already staged writes on main, don't write them again on the branch: report the staged ones (the
  researcher keeps or rejects them) and carry on where they say.
- `snap/<slug>` (from `list_snapshots`) reads the archive as it was; writes there are refused.

## Proposals on main

Each write answers `staged` with its id (the id you approve it by), or `unchanged`, `exists`,
`already_proposed`, which are answers, not errors. Only some tools answer `already_proposed`
(collections, artifacts); most record writes (`update_conclusion`, `create_source`,
`create_evidence`, `attach_to_entity`, `delete_conclusion`, `mark_disambiguation_relation`…) stage a
second copy. Before proposing, check `list_staged_writes { target_entity, status: "proposed" }`.
Reads show the archive as approved: your proposal is not visible in `get_entity` or
`get_tree_quality` until it is approved. A write can only point at records that exist, so work that
builds on itself goes in rounds, or on a branch.

- Group each piece of work in a batch: `start_batch` (a description the researcher will read),
  `_batch_id` on each write, `end_batch`. A write without a batch lands in a default batch of the day,
  shared with everyone else's unbatched writes.
- `list_staged_writes` shows what waits (filter by `status`, `batch_id`, `target_entity`,
  `proposed_by_agent`); `list_batches` the batches (`status` open, closed or all).
- Approve or reject **only when the researcher asks in this session**, and only what they named.
  How, and how to read the result: [references/review-queue.md](references/review-queue.md).

## Experiments and bulk work on a branch

A branch suits an import, a family line, a clean-up, anything over about 20 writes, or anything you
are not sure the researcher wants. Suggest one (and a snapshot before a large change); open them when
the researcher agrees, or when they asked for this kind of bulk work. Life cycle and arguments:
[references/branches.md](references/branches.md).

1. Large or risky change: `create_snapshot` (a title and why this point matters).
2. `open_branch` with a `title` and `purpose` (no `branch` argument; `from: "snap/<slug>"` starts
   from a snapshot). It is named `ai/<name>/<slug>`: the token's (or account's) name, then the title
   as a slug. If it answers `exists`, a branch with that title is already there. Reuse it only if it
   is clearly the same task (same purpose, yours in `list_branches`); then check `behind` and, if main
   moved on, bring it up to date (`update_branch_from_main`, dry run first). Otherwise choose a new
   title or ask. A write refused with 403 `not_your_branch` on a branch that carries your name means
   it was opened with another token (after a token rotation, say): open a new title and tell the
   researcher which old branch is left.
3. Pass the branch name as `branch` on every call. Writes answer `applied`; main is untouched.
   `get_tree_quality` with `branch` shows the effect at once.
4. `end_batch` (with `branch`) before you finish: an open batch blocks merging and discarding (409
   `branch_busy`). After an interrupted session, `list_batches { status: "open", branch }` and end
   each of your open batches with `end_batch { batch_id, branch }`.
5. `request_branch_review` with a `summary`: what it holds, the sources, what you were unsure of.
   Writing to the branch afterwards withdraws the request until you ask again.
6. The researcher reviews it in the app, beside the proposals. You merge (`merge_branch`) or undo a
   merge (`undo_merge`) **only when they ask**, always with a dry run first. You throw a branch away
   (`discard_branch`) only with their OK; its last state is kept as a tag.

`get_branch_changes` (with `name`) lists what a branch changed; `diff_entity` compares one record
between main, a branch, a snapshot or a commit.

**To-dos on a branch** are records of that branch: `list_todos` on main doesn't show them, a merge
brings them to main like any record, and a discard drops them. Research gaps that should outlive the
experiment go on main (for a workspace user, on their workspace).

## Other people's branches

- `hypo/…`: the researcher's alternative hypothesis. Write there only when asked.
- `work/<user>/…`: that person's workspace. Only they and the owner write there; others get 403
  `not_your_branch`. Only the owner merges it; you never do.
- Someone else's `ai/…` branch: read it; don't write to it, merge it or discard it unless the
  researcher asks.

## Report

Say where the work is: the branch (and whether its review is requested) or the batch id on main,
how many writes, and what the researcher has to decide. After a merge or an approval, say what
reached main and what was refused or left unmerged.
