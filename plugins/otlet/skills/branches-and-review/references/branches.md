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

Take one before a large import, a clean-up or anything the researcher may want to compare against.

## Your branch, step by step

1. **Open:** `open_branch { title, purpose }` answers the branch `name` (`ai/<you>/<slug of the
   title>`) and `status` `opened`. `exists` means a branch with that title is already there: it may be
   old. `list_branches` shows its `behind`; records added to main after it was opened aren't on it, so
   writes that point at them fail until you bring it up to date.
2. **Work:** `branch: "<name>"` on every call. Batches belong to the branch they were started on, so
   `start_batch` and `end_batch` need the same `branch` (without it, `end_batch` can't find the batch).
   Writes answer `applied` with the branch. `get_entity`, `get_tree_quality` and `list_todos` with
   `branch` show the result at once.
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
2. Then `merge_branch` again with `tip` (and `main`) from the dry run, `reasoning`, and either a
   decision per record (`decisions: [{ id, decision: "approve" | "reject", reasoning, resolutions }]`)
   or `all: "approve"` for every record without conflicts, exactly as the researcher decided.
   `keep_branch: true` keeps the branch; otherwise it is deleted and its last state kept as a
   `merged/…` tag.
3. Refusals: the branch or main moved since the dry run (dry-run again), proposals still waiting on
   the branch, an open batch on it, or a merge that would break the archive (a missing reference, a
   one-sided relation). Report them; don't force anything.

`list_merges` lists past merges with each record's decision. `undo_merge { commit, id?, reasoning }`
puts a merge (or one record of it) back, as a new change on main: only when the researcher asks.

## Discarding

`discard_branch { name, reasoning }` removes one of your branches from the app (main isn't touched);
its last state is kept as a `discarded/…` tag, so it can be brought back. Ask the researcher first,
and end its open batches before (an open batch blocks it).

## Hypotheses and workspaces

- A **hypothesis** branch (`hypo/<slug>`) holds one alternative the researcher wants to try ("Karl
  Reppot's father was the smith, not the miller"). Work there when asked, like any branch; compare a
  person with `diff_entity` from main to it. The researcher promotes it (a merge) or abandons it (a
  discard) with the reasons.
- A **workspace** (`work/<user>/…`) is a person's own copy; their writes on main are refused with 403
  `workspace_only`. Work there when that person asks; only the owner merges it.
