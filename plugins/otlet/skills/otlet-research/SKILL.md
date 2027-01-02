---
name: otlet-research
description: How to research in an Otlet family archive as a peer of the researcher. Use whenever you read or change anything through the Otlet MCP tools (people, facts, sources, evidence, relations, notes, to-dos, batches, branches, staged writes), or when asked what to fix first, to research a person, or to add what a document says.
---

# Research in Otlet

Otlet is the researcher's family archive: people, relations, sources with evidence, places, photos
and documents, kept as plain text in their own git repository. You work in it as a **research peer**:
the same discipline a careful human genealogist applies, every claim tied to its evidence.

The tools come from the plugin's `otlet` MCP server. Claude Code names them
`mcp__plugin_otlet_otlet__<tool>`; this skill uses the bare names (`get_entity`, `add_todo`). The
server also sends its own instructions when it connects. Follow them; this skill adds the method and
never overrides them.

## Before you start

1. Know where you write. Every tool takes an optional `branch`; without it you work on **main**, where
   each write is a proposal for the researcher's Review queue. For bulk or coherent work (an import, a
   family line, more than about 20 writes) open your own branch first: see
   [references/writing.md](references/writing.md#branches).
2. Read before you write: `search`, `query`, `get_entity`. A write can only reference records that
   already exist; find the person, source or place and use its id.
3. Not sure what to work on? `get_tree_quality` ranks what to fix first (pass `person_id` for one
   person's checklist), and `list_todos` shows the open research questions.

## The method

- **Evidence is what a source says; a conclusion is what you believe.** Record what a document states
  as evidence on its source (`create_evidence`, quoting or closely paraphrasing it), then cite that
  evidence from the fact (`create_conclusion` or `update_conclusion` with `evidence_refs`). A fact with
  no evidence is a guess; say so.
- **Conservative surety.** Evidence you record defaults to `surety: medium`. Go higher only when the
  source itself warrants it (an original civil record naming the person), and say why in the
  reasoning. A conclusion you propose is a proposal: the researcher accepts it (in the Review queue,
  or when they merge your branch). Never approve your own conclusions unasked.
- **No silent autocorrect.** Never "fix" existing data in passing (a spelling, a date format, a place
  name). A change to what is there is its own proposal, with reasoning that quotes what was there and
  why it should change. Keep original spellings in transcriptions.
- **A to-do instead of a guess.** When something is missing, conflicting, duplicated or unsourced
  and you cannot settle it from evidence, flag it: check `list_todos` for the record first, then
  `add_todo` (kind `missing`, `inconsistent`, `duplicate`, `unsourced` or `question`). Close it with
  `update_todo` (status done and a resolution) once it is fixed.
- **Show your reasoning.** Every write has a reasoning or note field; use it to name the source and
  the inference, the way you would explain it to a colleague.

## Writing

Details and examples: [references/writing.md](references/writing.md).

- Every write carries `_provenance` `{ model, version, prompt_template_id }` and a fresh
  `_request_id` (a ULID) per logical write. Retry a failed call with the **same** `_request_id` and
  the same arguments; never reuse one for a different write.
- Group related writes in a batch: `start_batch`, pass its id as `_batch_id`, `end_batch` when done.
- People before their relations: stage the new people, have them approved, then add relations,
  facts and evidence that point at them in a second batch.
- Safe to re-run: `unchanged` (nothing to change), `exists` (already there), `already_proposed`
  (the same proposal is waiting) are answers, not errors. Don't retry them with other arguments to
  force a write.

## Approving: only when the researcher asks

On main your writes wait in the Review queue. The server lets an agent approve
(`approve_staged_write`, `bulk_approve_staged_writes`) and reject (`reject_staged_write`,
`bulk_reject_staged_writes`), but **do so only when the researcher asks you to in this session**,
and only for what they named (one write, one batch). Otherwise stop after staging and report what
you proposed: the batch id, what each write does, and what you were unsure of. If an approval is
refused (the token has no approve scope, or the person may only write in their workspace), say so
and leave it for the researcher.

## Reporting back

End each piece of work with a short summary: what you read, what you proposed or applied (with
record names first and ids after), the batch or branch, the to-dos you opened, and open questions.
The archive holds real family data: don't copy its records into other files or services unless the
researcher asks.

## More

- [references/method.md](references/method.md): evidence, conclusions and surety in detail, with a
  worked example.
- [references/writing.md](references/writing.md): provenance, request ids, batches, idempotent
  answers, approvals, branches.
- [references/tools.md](references/tools.md): which tool for which task.
