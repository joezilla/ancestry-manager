# Core records and their to-dos

Every person should have three kinds of record, each backed by **cited evidence** on the fact:

- a **birth** (or baptism);
- a **marriage** for each spouse;
- a **death** (or burial), unless the person may still be living.

A birth, baptism, marriage, death or burial fact "has a record" when its `evidence_refs` is not
empty. A scan in its `attachment_ids` without evidence doesn't count (the `unsourced-fact` check
counts only evidence): make the scan a source with evidence and cite it. When a person has several
statements of the event, judge by the best one: the preferred statement with a record, else any with
a record, else the preferred one. Placeholder facts don't count.

**Possibly living:** marked living; or born within the last 110 years (the quality check's own
limit) with no death or burial fact; or no known birth year and no death or burial fact. No death
to-do for them: ask the researcher. Keep a possibly living person's details (dates, places, names of
their children) out of to-do titles, `details` and notes.

## The to-dos

One to-do per gap, on the person you were asked to review. For a marriage gap, name the spouse in the
title and `refs`, and mention in your report that the spouse has the same gap (add a to-do on the
spouse only if the researcher asks for it, or reviews them too).

| Gap | Kind | Title | Priority | `refs` | `check` |
|---|---|---|---|---|---|
| No birth or baptism fact | `missing` | Find birth or baptism record | high | the person | `no-birth` |
| Birth fact without a date | `missing` | Find birth record with the date (place) | high | the fact `P-…#CO-…` | `no-birth` |
| Birth fact but no record | `unsourced` | Find birth record (date, place) | high | the fact `P-…#CO-…` | `unsourced-fact` |
| Spouse linked but no marriage fact | `missing` | Find marriage record with <spouse's name> | normal | the person and the spouse | |
| Marriage fact but no record | `unsourced` | Find marriage record with <spouse's name> (date, place) | normal | the fact and the spouse | `unsourced-fact` |
| Marriage fact, no spouse linked, no record | `unsourced` | Find marriage record (date, place) | normal | the fact | `unsourced-fact` |
| No death or burial fact (not possibly living) | `missing` | Find death or burial record | normal | the person | `no-death` if the quality view reports it |
| Death fact but no record | `unsourced` | Find death record (date, place) | normal | the fact | `unsourced-fact` |

Fill the bracketed part from the fact ("Find birth record (3 May 1881, Neustadt)"); leave it out when
the fact has neither. `details` says what is missing and where to look (civil registers, church
books, the parish or town the family lived in) and what you already searched.

**A birth without a date** (the quality view says "Birth recorded without a date"): if the fact cites
a record, read it. When it gives the date, propose it: `update_conclusion` `value_patch` `{ date }`
if the fact's value is an object (a `birth` or `death` fact with a place, say); if the value is a bare
date (the `born`, `baptized`, `married`, `died`, `buried` facts hold only a date) or plain text,
propose a new statement with `create_conclusion` (`preferred: true`, citing the record). No record
with the date: the to-do above.

## Before you add one

1. `list_todos` with `subject` = the person and `status: ["open", "done", "wontfix"]` (the default is
   open only). The answer has `total`; page with `limit` and `offset` when there are more rows.
2. Match by title, ignoring the bracketed part: "Find birth record (3 May 1881, Neustadt)" and "Find
   birth record (1881)" are the same to-do. Open: don't add it again; mention it. Done: check the
   record it names is still cited. **Wontfix:** someone decided it can't be done (a lost register);
   don't re-open it or add it again, mention it in your report. Only an open to-do with a `check`
   covers that check on the quality page; a closed one doesn't.
3. If the record is already among the person's sources or gallery, cite it (person-review step 3)
   instead of opening a to-do.

To-dos belong to the branch they were written on: one added on a branch isn't on main until the
branch is merged, and is lost if the branch is discarded. Research gaps that should outlive an
experiment go on main.

## Closing

An open "Find … record" to-do whose record is now cited (after the researcher approved the
citation): `update_todo` `{ id, status: "done", resolution: "<which record was found and cited>" }`.
One that can't be done (the register was destroyed): `status: "wontfix"` with the reason. Don't close a
to-do while the citation that settles it is still waiting for review; say in your report that it can
be closed once approved.

## Many people at once

For a list of people ("everyone in the Reppot line"), run the audit for each person, collect the
to-dos, and show the researcher the list before adding them. Add to-dos only for the people they asked
about. The `tree-maintenance` skill covers choosing people from the quality worklist.
