# Writing to the archive

These rules restate and expand the instructions the Otlet server sends when it connects. The
server's instructions describe what the server does and allows; this file says how to work with it.
Where this file is stricter (approving, merging, writing to main), it is deliberately so: follow it,
even where the server says an agent may do more.

## Provenance on every write

Every write tool requires `_provenance`:

```json
{ "model": "<your model id>", "version": "<your model's version, or today's date as YYYY-MM-DD>", "prompt_template_id": "otlet/otlet-research@3.0.1" }
```

- `model`: the exact model id you run as (e.g. the id Claude Code reports), not a family name.
- `version`: your model's version string if you know one; otherwise the date you start the session,
  as an ISO 8601 date. Pick it once and keep it for the session.
- `prompt_template_id`: `otlet/<skill>@<plugin version>`, i.e. the skill whose method you follow and
  the version of this plugin, exactly as written above for this skill. When you follow another Otlet
  skill, use its name with the same version.

The server refuses a write without it. Use the same envelope for the whole session. Provenance is
how the researcher can tell later who proposed what, and under which method.

## `_request_id`: one fresh ULID per logical write

- Mint a new ULID (26 characters, Crockford base32: digits and capital letters without I, L, O, U;
  written here as `<ULID>`) for each write you mean to make. Never reuse an id from an example, a
  log or an earlier session.
- If a call fails in transit (timeout, dropped connection) and you are not sure it arrived, send the
  **identical** call again with the **same** `_request_id`: the server answers with the original
  result instead of staging a second copy.
- Never reuse an id for a different write or on another branch: the server refuses with 409.
- Without `_request_id` the server mints a new one for each call, so it can't tell a retry from a new
  write: a retried create may stage a second copy. (Some writes answer `already_proposed` when an
  identical proposal is already waiting, but don't rely on that.)
- Approvals have their own keys: `approval_request_id` (`approve_staged_write`),
  `rejection_request_id` (`reject_staged_write`), and `bulk_request_id` for the bulk tools, which
  applies only to a call with `staged_request_ids` (a call with `batch_id` needs none: it acts only
  on what is still proposed).

## Batches

Group the writes of one piece of work so the researcher reviews them together:

1. `start_batch` with a `description` of the work ("Reppot family: baptisms 1878-1890 from the parish
   register") returns a `batch_id`.
2. Pass it as `_batch_id` on every related write (and on `upload_attachment`, `create_attachment`,
   `attach_to_entity` for a file).
3. `end_batch` when done. After that the batch takes no more writes (409).

Keep a batch to one coherent piece of work. More than about 20 writes, or a whole family line or
import: use a branch instead (below).

## Order: people before their relations

A write can only point at records that already exist. To draft a family:

1. First batch: `create_person` for each new person (search first so you don't duplicate someone
   already there). Ask the researcher to review it, or approve it if they asked you to.
2. Second batch, once the people exist: `update_person_relations`, facts (`create_conclusion`), notes
   and evidence that reference them.

Evidence can be cited in the same batch it is created in: give `create_evidence` your own
`evidence_id` (EV- plus a fresh ULID) and cite `S-…#EV-…` from the fact.

## Answers that are not errors

| Answer | Meaning | What to do |
|---|---|---|
| `staged` | Proposal waiting in the Review queue (main) | Report it; don't approve unasked |
| `applied` | Written at once (on a branch, or a write that is never staged) | Report it |
| `unchanged` | The record already looks like that | Nothing; move on |
| `exists` | The thing you tried to create is already there | Use the returned id |
| `already_proposed` | An identical proposal (same record, same change) is already waiting | Don't stage it again; report the waiting one |

Never change arguments just to get past `unchanged`, `exists` or `already_proposed`.

Written at once, never staged: to-dos (`add_todo`, `update_todo`), file uploads
(`upload_attachment`), batches, snapshots (`create_snapshot`) and the GEDCOM export
(`export_gedcom_7`, local mode only: with sign-in, personal tokens can't export; the researcher
exports from the app).

## Never change main directly

On main, your record writes are proposals. A token with the approve scope could also change main at
once through Otlet's HTTP API; don't. Use only the MCP tools, and let main change only through the
Review queue or a merge the researcher asked for.

## Approving and rejecting: only when asked

The server allows an agent to approve and reject. This plugin deliberately narrows that, and the
narrowing always applies: the researcher decides when.

- Approve or reject **only when the researcher asks in this session**, and only what they named: one
  write (`approve_staged_write`, `reject_staged_write` with the `staged_request_id`), or a batch or
  list (`bulk_approve_staged_writes`, `bulk_reject_staged_writes` with `batch_id` or
  `staged_request_ids`).
- `human_reasoning` is required: record the researcher's instruction and reason ("Approved at the
  researcher's request: baptism entries checked against the scans").
- Check the result per item: a bulk approval reports `approved`, `failed` (with the problem) or
  `skipped_terminal` for each write. Report the failures; don't retry them blindly.
- A refusal is an answer: a token without the approve scope, or a person who may only write in their
  own workspace (403 `workspace_only`), cannot approve. Tell the researcher; don't look for a way
  around it. A 401 or "not allowed" means the token is wrong, expired or lacks a scope: stop and ask
  the researcher to update it in the plugin's options.
- "Looks good" about your summary is not a request to approve. When unsure, ask.

## Branches

The archive has a main branch (the research) and may have others.

- Without `branch` you work on main: your record writes are staged.
- `branch` exceptions: `open_branch` takes no `branch` (it starts from main; to start from a snapshot
  pass `from`). `discard_branch`, `merge_branch`, `update_branch_from_main` and
  `request_branch_review` name the branch they act on in `name`; leave `branch` out.
- For bulk or coherent work (an import, a family line, more than about 20 writes): `create_snapshot`
  first if the change is large or risky, then `open_branch` (it is named `ai/<name>/<slug>`: the
  token's or account's name, then the title as a slug), pass its name as `branch` on **every** call,
  and call `request_branch_review` with a summary when done. On your branch writes apply at once
  (`applied`); main stays untouched until the researcher merges it record by record.
- `list_branches` shows the branches; `get_branch_changes` what one changed; `diff_entity` compares a
  record between two points (main, a branch, `snap/<slug>`, a commit).
- Merging (`merge_branch`) and `undo_merge` follow the same rule as approving: only when the
  researcher asks, dry run (`dry_run: true`) first, and show them the plan and its conflicts.
- `discard_branch` throws away one of your branches (its last state is kept as a tag); ask first.
- A `hypo/…` branch is the researcher's alternative hypothesis: write there only when asked. A
  `work/<user>/…` branch is that person's workspace; others get 403 `not_your_branch`.

### Workspace users

Some researchers work in a workspace: they can't change main directly. Their record writes on main
are staged for review like anyone's, but approving, merging and to-dos on main answer 403
`workspace_only`. Check before the first write (`list_branches` shows their `work/<user>/…` branch as
yours, or the researcher tells you) and pass that branch as `branch` on every call, to-dos included.
If the refusal comes after you staged writes on main, don't write them again on the branch: report
them. The owner reviews and merges the workspace; you never do.

## Text

Notes (`create_note`), entity bodies and descriptions are GitHub-flavored Markdown. Cite records
inline as `[[person:P-…]]`, `[[source:S-…]]`, `[[source:S-…#EV-…]]` or `[[place:PL-…]]`, with
`|Text` for the link text. Don't start a note line with "## Note (": the server writes those headers.
