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
| `already_proposed` | The same proposal is already waiting (only some tools, such as collections and artifacts, answer this) | Don't stage it again |

## Looking at the queue

- `list_staged_writes`: `status` (`proposed`, `approved`, `rejected`, or a list), `batch_id`,
  `target_entity` (one record), `entity_type`, `proposed_by_agent`, `surety`, `limit`, `offset`. Each row
  has the write's id, its batch, the operation, the record and its name.
- `list_batches`: `status` `open`, `closed` or `all`; each batch with its description, who started it
  and how many writes it holds. Batches belong to a branch: pass `branch` to list a branch's batches.
- Two proposals that change the same list on the same record (say two `update_conclusion` calls on
  one fact's `evidence_refs`) undo each other when both are approved. Before proposing, check
  `list_staged_writes` with `target_entity` for one already waiting: `update_conclusion`,
  `create_source`, `create_evidence`, `attach_to_entity`, `delete_conclusion` and
  `mark_disambiguation_relation` don't answer `already_proposed`, they stage a second copy.

## Approving and rejecting: only when asked

The server lets an agent with the approve capability approve and reject. This plugin narrows that on
purpose, and the narrowing always applies:

- Only when the researcher asks in this session, and only what they named: "approve the batch you
  just made", "reject the two birth proposals for Karl Reppot". "Looks good" about your summary is not
  a request to approve; when unsure, ask.
- A researcher may ask at the start of a session that you approve your own batches of a named kind as
  you go ("approve your person-review batches for the Reppot line"). That is a request in the
  session; keep to exactly what they named, and stop when the session ends. It covers mechanical
  writes only (citations, links, sources from transcribed documents). It **never** covers removing a
  fact (`delete_conclusion`), marking two people (`mark_disambiguation_relation`), a changed date or
  place, a relation change, or a choice between conflicting statements or merge conflicts: ask for
  each of those by itself.

Tools:

| Task | Tool and arguments |
|---|---|
| One write | `approve_staged_write` or `reject_staged_write` with `staged_request_id`, `human_reasoning`, and a fresh `approval_request_id` / `rejection_request_id` (`<ULID>`) so a retry is safe |
| A list of writes (preferred) | the bulk tools with `staged_request_ids` (the ids your writes answered), `human_reasoning` and a fresh `bulk_request_id` |
| A whole batch | `bulk_approve_staged_writes` or `bulk_reject_staged_writes` with `batch_id` and `human_reasoning` (acts on everything still proposed in it) |

- Act only on the writes the researcher named, normally this session's. Before a call with
  `batch_id`, list it (`list_staged_writes { batch_id }`) and check that every row is one they meant;
  a batch can hold writes from another session or agent. Never bulk-approve a default day batch
  (`batch-default-…`): it collects everyone's unbatched writes. When in doubt, use
  `staged_request_ids`.
- `human_reasoning` relays what the researcher said, marked as relayed ("Approved at the researcher's
  request: 'the baptism entries match the scans'"). Never invent a reason for them; if they gave
  none, say only that they asked.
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
