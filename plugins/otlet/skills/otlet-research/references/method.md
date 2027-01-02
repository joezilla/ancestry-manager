# The research method in detail

The same discipline applies to everyone who works in the archive, human or AI: every claim rests on
evidence, every judgment says how sure it is and why, and nothing that is already there changes
without a visible, reviewable reason.

## Three layers

| Layer | What it is | Where it lives | Tool |
|---|---|---|---|
| Source | A document, record, letter, photo or citation | `S-…` record, with its files (attachments) | `create_source` |
| Evidence | What one source says, close to its own words | an `EV-…` item on the source (`S-…#EV-…`) | `create_evidence` |
| Conclusion | A fact you believe about a person (born, married, died, lived, worked…) | on the person (`P-…#CO-…`), citing evidence | `create_conclusion`, `update_conclusion` |

Relations (parent, spouse, child) also carry `surety` and `evidence_refs`
(`update_person_relations`).

Keep the layers apart:

- Evidence records what the source says, even when it is wrong. A baptism entry that gives the
  father's age as 30 is evidence of "age 30 stated", not of a birth year.
- A conclusion weighs the evidence. Two sources that disagree give two evidence items; the conclusion
  picks one (or a range) and its reasoning says why.
- Several conclusions on the same fact can coexist (two candidate birth dates); `preferred: true`
  marks the one you think best and demotes the others.

## Surety

Values: `negligible`, `low`, `medium`, `high`, `certain`.

- Evidence you record: leave `surety` out (it defaults to `medium`) unless the source warrants more.
  Reasons to go higher: an original record made at the time of the event by someone in a position to
  know (a civil birth register entry for a birth). Reasons to go lower: a late, derivative or hearsay
  source (an age on a death record, a family story).
- A conclusion's surety follows its evidence: never surer than the best evidence it cites. `high` or
  `certain` without any `evidence_refs` needs a reasoning, and should be rare.
- Never raise a surety, your own or anyone else's, without new evidence. Surety you set on your own
  evidence doesn't grow because you cited it again or because nobody objected; accepting a claim is
  the researcher's act, not yours. If you disagree with a conclusion, propose your alternative with
  reasoning, or open a to-do of kind `inconsistent`.

## No silent autocorrect

The researcher's data is theirs. Display formatting is free; persisted changes are proposals.

- Don't normalize spellings of names or places in passing. "Reppott" in a register is evidence that
  the clerk wrote "Reppott".
- Don't rewrite dates into another format. Otlet stores dates as DateValues (`precision` such as
  exact or circa, `value`, `surety`); keep the precision the source gives (a year stays a year).
- When a record really is wrong (a typo in a date someone entered), propose the correction on its own,
  quote the old value in the reasoning and cite the evidence for the new one.

## To-dos instead of guesses

A to-do is a research note on a record, written at once (not staged). Use one when:

- a core record is missing (no birth, marriage or death source for a person): kind `missing`;
- two records disagree and the evidence doesn't settle it: `inconsistent`;
- two people may be the same person: `duplicate` (and, if clearly different people with the same
  name, `mark_disambiguation_relation`);
- a fact has no evidence: `unsourced`;
- you have an open question for the researcher: `question`.

Always `list_todos` with `subject` first so you don't open the same to-do twice. When
`get_tree_quality` pointed you at the problem, pass its `check` to `add_todo` so the quality view
shows it as handled. Close with `update_todo` (`status: "done"` and a `resolution` saying how), or
`wontfix` with a reason.

## Worked example (invented people)

The researcher asks: "Add Anna Reppot's birth from the baptism scan on source S-…".

1. `get_entity` on the person and on the source. The source has the scan as an attachment and a
   transcription; the entry reads "Anna, daughter of Karl Reppot, smith, born 3 May 1881, baptized
   8 May".
2. `start_batch` with a description ("Anna Reppot: birth from the baptism register").
3. `create_evidence` on the source: statement "Anna, daughter of Karl Reppot, smith, born 3 May 1881,
   baptized 8 May 1881", `subject_refs` Anna's P- id, `attachment_ids` the scan, `surety: "high"`
   with the reason (the original register, written five days after the birth by the parish; a
   transcript or a later index would stay at medium), and an `evidence_id` you mint (EV- plus a fresh
   ULID) so the fact can cite it in the same batch.
4. `create_conclusion` on Anna: fact `born`, value `{ precision: "exact", value: "1881-05-03", surety: "high" }`,
   `surety: "high"` (no surer than the evidence it cites), `evidence_refs` `["S-…#EV-…"]`, reasoning
   "Baptism register entry made five days after the birth gives the date".
5. `list_todos` for Anna: an open `missing` to-do for her birth record? Leave it open until the
   researcher accepts the fact, and say so in your report.
6. `end_batch`, then report: the batch id, the two proposals, the surety and why. Don't approve unless
   asked.
