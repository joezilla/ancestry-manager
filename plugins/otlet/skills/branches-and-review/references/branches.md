# Branches and snapshots in detail

Tools that act on a branch by name take it in `name`, not `branch`: `get_branch_changes`,
`discard_branch`, `merge_branch` (leave `branch` out), and `update_branch_from_main` and
`request_branch_review` (`name`, or the `branch` you pass). `open_branch` takes no `branch` at all.
`diff_entity` takes `from` and `to`. Every other tool reads or writes the branch you pass as `branch`.

## Snapshots

| Task | Tool |
|---|---|
| Name the state of the research now | `create_snapshot` `{ title, reasoning, at? }` (`at`: main, a branch or a commit; default the branch you pass, else main). Applied at once; the same title on the same point answers `exists` |
| List them | `list_snapshots` |
| Read the archive as it was | any read tool with `branch: "snap/<slug>"`; writes answer 409 `read_only_ref` |
| Compare a record with then | `diff_entity { id, from: "snap/<slug>", to: "main" }` |
| Start a branch from one | `open_branch { title, from: "snap/<slug>" }` |

Suggest one before a large import, a clean-up or anything the researcher may want to compare
against; take it when they agree or asked for that work.

## Your branch, step by step

1. **Open** (when the researcher agreed, or asked for bulk work): `open_branch { title, purpose }`
   answers the branch `name` (`ai/<name>/<slug>`: the token's or account's name, then the title as a
   slug) and `status` `opened`. `exists` means a branch with that title is already there: it may be
   old or hold another task. Reuse it only when it is clearly the same task; otherwise a new title, or
   ask. `list_branches` shows its `behind`; records added to main after it was opened aren't on it, so
   writes that point at them fail until you bring it up to date.
2. **Work:** `branch: "<name>"` on every call. Batches belong to the branch they were started on, so
   `start_batch` and `end_batch` need the same `branch` (without it, `end_batch` answers 404, batch not
   found). After an interrupted session: `list_batches { status: "open", branch }`, then `end_batch {
   batch_id, branch }` for each of yours. Writes answer `applied` with the branch. `get_entity`,
   `get_tree_quality` and `list_todos` with `branch` show the result at once. To-dos written on the
   branch belong to it: not listed on main, merged to main as records, dropped by a discard.
3. **Check:** `get_branch_changes { name }` lists each changed record (added, modified, deleted) field
   by field, a page at a time (`next_cursor`); `kinds` and `types` narrow it. `diff_entity` shows one
   record between main and the branch.
4. **Keep up with main:** `update_branch_from_main { name, dry_run: true }` answers what would come in
   and any conflicts. Then call it again without `dry_run`, with `resolutions` for each conflict
   (record id → path → `"main"`, `"branch"` or `{ "value": … }`) and the `tip`/`main` the dry run gave.
   Main is not touched. Ask the researcher before resolving a conflict against their data.
5. **Finish:** `end_batch` for every open batch (with `branch`), then `request_branch_review { name,
   summary }`. The summary is what the researcher reads first: what you added or changed, the sources,
   what you were unsure of, and what you left for them.

## Merging: only when the researcher asks

The researcher normally merges in the app. If they ask you to:

1. `merge_branch { name, dry_run: true }`: every record the branch changed, whether main changed it
   too, and its conflicts (paths such as `/display_name`, `/relations/parent:P-…`, `body`). Show the
   researcher the plan and the conflicts.
2. Then `merge_branch` again with `tip` (and `main`) from the dry run, `reasoning`, and the
   researcher's decisions: a decision for **every record with a conflict** (`decisions: [{ id,
   decision: "approve" | "reject", reasoning, resolutions }]`, with a resolution per conflicting path
   as they chose), and, if they said so, `all: "approve"` for the records without conflicts.
   `all: "approve"` never decides a conflict. Pass `keep_branch: true` unless the researcher said the
   branch can go (otherwise it is deleted and its last state kept as a `merged/…` tag).
3. Read the result: report which records reached main and which were left unmerged (rejected, or
   with no decision), and why.
4. Refusals are answers; report them and don't force anything:
   - the branch or main moved since the dry run (409): dry-run again and show the new plan;
   - proposals still waiting on the branch: `list_staged_writes { branch, status: "proposed" }` shows
     them; the researcher decides them first;
   - an open batch on it (409 `branch_busy`): end it (`end_batch` with `branch`);
   - a merge that would break the archive (a missing reference, a one-sided relation);
   - 403: the token has no approve capability, or it belongs to a workspace user (`workspace_only`,
     even on a branch), or it is someone's workspace, which only the owner merges.

`list_merges` lists past merges with each record's decision. `undo_merge { commit, id?, reasoning }`
puts a merge (or one record of it) back, as a new change on main: only when the researcher asks.

## Discarding

`discard_branch { name, reasoning }` removes one of your branches from the app (main isn't touched);
its last state is kept as a `discarded/…` tag, so it can be brought back. Ask the researcher first,
and end its open batches before (an open batch blocks it with 409 `branch_busy`). To-dos on the
branch go with it: re-add on main the ones the researcher wants to keep.

## Hypotheses and workspaces

- A **hypothesis** branch (`hypo/<slug>`) holds one alternative the researcher wants to try ("Karl
  Reppot's father was the smith, not the miller"). Work there when asked, like any branch; compare a
  person with `diff_entity` from main to it. The researcher promotes it (a merge) or abandons it (a
  discard) with the reasons.
- A **workspace** (`work/<user>/…`) is a person's own copy. On main, their record writes are staged
  for review, but their to-dos and approvals are refused with 403 `workspace_only`. Work there when
  that person asks; only the owner merges it.
