# The review queue

On main every record write you make is a proposal. The researcher sees it in the app's Review queue,
grouped by batch, and approves or rejects it. Branches waiting for review appear there too.

## What a write answers

| Answer | Meaning | What to do |
|---|---|---|
| `staged` (with its id) | Waiting for review | Report it; keep the id |
| `applied` | Written at once (on a branch, or a write that is never staged: to-dos, uploads, batches, snapshots) | Report it |
| `unchanged` | The record already looks like that | Move on |
| `exists` | What you tried to create is there | Use the returned id |
| `already_proposed` | The same proposal is already waiting | Don't stage it again |

## Looking at the queue

- `list_staged_writes`: `status` (`proposed`, `approved`, `rejected`, or a list), `batch_id`,
  `target_entity` (one record), `entity_type`, `proposed_by_agent`, `surety`, `limit`, `offset`. Each row
  has the write's id, its batch, the operation, the record and its name.
- `list_batches`: `status` `open`, `closed` or `all`; each batch with its description, who started it
  and how many writes it holds. Batches belong to a branch: pass `branch` to list a branch's batches.
- Two proposals that change the same list on the same record (say two `update_conclusion` calls on
  one fact's `evidence_refs`) undo each other when both are approved. Before proposing, check
  `list_staged_writes` with `target_entity` for one already waiting.

## Approving and rejecting: only when asked

The server lets an agent with the approve capability approve and reject. This plugin narrows that on
purpose, and the narrowing always applies:

- Only when the researcher asks in this session, and only what they named: "approve the batch you
  just made", "reject the two birth proposals for Karl Reppot". "Looks good" about your summary is not
  a request to approve; when unsure, ask.
- A researcher may ask at the start of a session that you approve your own batches of a named kind as
  you go ("approve your person-review batches for the Reppot line"). That is a request in the
  session; keep to exactly what they named, and stop when the session ends.

Tools:

| Task | Tool and arguments |
|---|---|
| One write | `approve_staged_write` or `reject_staged_write` with `staged_request_id`, `human_reasoning`, and a fresh `approval_request_id` / `rejection_request_id` (`<ULID>`) so a retry is safe |
| A whole batch | `bulk_approve_staged_writes` or `bulk_reject_staged_writes` with `batch_id` and `human_reasoning` (acts only on what is still proposed) |
| A list of writes | the bulk tools with `staged_request_ids`, `human_reasoning` and a fresh `bulk_request_id` |

- `human_reasoning` records the researcher's instruction and reason ("Approved at the researcher's
  request: baptism entries checked against the scans").
- Read the result per item: a bulk call answers how many succeeded, failed and were skipped (already
  approved or rejected), and a status per write. Report failures with their problem; don't retry them
  blindly (a failure usually means the record changed since, or the write points at something that
  doesn't exist yet).
- Order matters: new people (and new sources) must be approved before the writes that point at them
  (relations, facts, evidence, attachments), which is why such work is staged in two batches.
- Refusals are answers: no approve capability on the token, or 403 `workspace_only` (the researcher
  can't approve on main). Tell the researcher; don't look for another way. 401 or "not allowed": stop
  and ask them to update the token in the plugin's options.

## After approval

Approved writes are on main: `get_entity` and `get_tree_quality` now show them. Close to-dos they
settled (`update_todo`, `status: "done"`) and report what changed.
