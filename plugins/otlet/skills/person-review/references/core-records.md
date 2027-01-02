# Core records and their to-dos

Every person should have three kinds of record, each backed by a cited evidence item or an attached
scan on the fact:

- a **birth** (or baptism);
- a **marriage** for each spouse;
- a **death** (or burial), unless the person may still be living: born within the last 100 years
  with no death or burial fact, or marked living.

A fact "has a record" when its `evidence_refs` or its `attachment_ids` is not empty. When a person has
several statements of the event, judge by the best one: the preferred statement with a record, else
any with a record, else the preferred one. Placeholder facts don't count.

## The to-dos

One to-do per gap and person. A marriage gap goes on each spouse.

| Gap | Kind | Title | Priority | `refs` | `check` |
|---|---|---|---|---|---|
| No birth or baptism fact | `missing` | Find birth or baptism record | high | the person | `no-birth` |
| Birth fact but no record | `unsourced` | Find birth record (date, place) | high | the fact `P-…#CO-…` | `unsourced-fact` |
| Spouse linked but no marriage fact | `missing` | Find marriage record with <spouse's name> | normal | the person and the spouse | |
| Marriage fact but no record | `unsourced` | Find marriage record with <spouse's name> (date, place) | normal | the fact and the spouse | `unsourced-fact` |
| Marriage fact, no spouse linked, no record | `unsourced` | Find marriage record (date, place) | normal | the fact | `unsourced-fact` |
| No death or burial fact (not living) | `missing` | Find death or burial record | normal | the person | `no-death` if the quality view reports it |
| Death fact but no record | `unsourced` | Find death record (date, place) | normal | the fact | `unsourced-fact` |

Fill the bracketed part from the fact ("Find birth record (3 May 1881, Neustadt)"); leave it out when
the fact has neither. `details` says what is missing and where to look (civil registers, church
books, the parish or town the family lived in) and what you already searched.

## Before you add one

1. `list_todos` with `subject` = the person (open ones by default; add `status: ["open", "done",
   "wontfix"]` to see closed ones too).
2. Match by title, ignoring the bracketed part: "Find birth record (3 May 1881, Neustadt)" and "Find
   birth record (1881)" are the same to-do. If it exists, don't add it again; mention it in your report.
3. If the record is already among the person's sources or gallery, cite it (person-review step 3)
   instead of opening a to-do.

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
