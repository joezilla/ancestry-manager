# The quality worklist

`get_tree_quality` arguments:

| Argument | Use |
|---|---|
| (none) | Overall score, the four areas, every check ranked by impact |
| `check` | The people one check affects, ancestors first (`limit` up to 200, default 50; `offset` to page; `lineage`, a list such as `["ancestor"]` or `["ancestor", "close"]`, to keep only those) |
| `person_id` | One person's score and issues (the `person-review` skill) |
| `home` | Whose line to weight (default: the archive's first person) |
| `include_stats` | Also counts of records, tree shape, activity and storage |
| `branch` | Read the quality of a branch or a snapshot instead of main |

Each person's score starts at 100 per area and loses points per issue, up to a cap per check. Red is
below 60, amber below 85, green from 85.

## The checks

| Check | Area | What it means | What fixes it | To-do kind |
|---|---|---|---|---|
| `no-birth` | missing | No birth or baptism fact, or one without a date | Find a birth or baptism record; add the fact with its source | `missing` |
| `no-death` | missing | Born over 110 years ago, no death or burial fact (or one without a date) | Look for a death or burial record | `missing` |
| `no-parents` | missing | A direct ancestor with no parents: the line ends here | Look for parents in baptism or marriage records | `missing` |
| `vague-date` | missing | Only a year, an approximate date or a range on a vital fact | A record with the full date | `missing` |
| `place-unlinked` | missing | A place written as text, not linked to a Place | Link it to the Place (`update_conclusion` `value_patch` `place_ref`) | `missing` |
| `no-sex` | missing | Sex not recorded | Record it from a record (`update_person_metadata`) | `missing` |
| `death-before-birth` | inconsistent | The dates contradict each other | Check both records | `inconsistent` |
| `lifespan` | inconsistent | Lived more than 110 years | One date, or the identity, is probably wrong | `inconsistent` |
| `parent-age` | inconsistent | A parent very young or old at this birth | Check the parent link and both births | `inconsistent` |
| `born-after-parent-died` | inconsistent | Born after the mother died, or over 9 months after the father died | Check the link and the dates | `inconsistent` |
| `conflicting-facts` | inconsistent | Different years for the same event, none preferred | Weigh the evidence; mark the best statement preferred, with reasoning | `inconsistent` |
| `one-sided-relation` | inconsistent | A relation recorded on only one of the two people, or pointing at someone missing | Read both; fix with `update_person_relations` and the evidence | `inconsistent` |
| `parents-same-sex` | inconsistent | Both birth parents recorded as the same sex | One link or one sex is probably wrong | `inconsistent` |
| `unsourced-fact` | evidence | A birth, baptism, marriage, death or burial with no evidence cited | Cite a source the archive has, or a to-do to find one | `unsourced` |
| `low-surety` | evidence | The only record of an event is low or negligible confidence | A better record; don't raise surety without new evidence | `unsourced` |
| `media-not-on-fact` | evidence | A scan in the gallery (supporting scan) linked to no fact | Link it to the fact it supports, or make it a source with evidence | `other` |
| `uncited-evidence` | evidence | Evidence names the person but no fact anywhere cites it | Cite it on the fact it supports | `unsourced` |
| `possible-duplicate` | duplicates | Same name, births within two years | Compare; mark the pair (see duplicates-and-deletes.md) | `duplicate` |

## A good order

1. **Inconsistencies on the researcher's own line.** An impossible date often hides a wrong link, and
   everything built on it inherits the error. Read, don't guess: most become `inconsistent` to-dos
   with what you found.
2. **Documents the archive already has:** `media-not-on-fact` and `uncited-evidence`. Cheap and they
   move `unsourced-fact` too.
3. **Duplicates** on the line (compare and mark; the researcher decides).
4. **Missing core records** (`no-birth`, `no-death`, `unsourced-fact`): cite what exists, open to-dos
   for the rest (`person-review` has the titles and kinds).
5. **Polish:** `place-unlinked`, `vague-date`, `no-sex`, `low-surety`, distant relatives.

Stop after each step, report, and let the researcher choose the next; a to-do is a fine outcome when
the evidence isn't in the archive.

## To-dos from the worklist

- `add_todo` with `subject` (the person), a one-line `title`, the `kind` from the table, `refs` from the
  issue, `details` saying what you looked at, and `check` set to the check id. The worklist then shows
  the issue as covered while the to-do is open.
- `list_todos` first (by `subject`, or `kind` across the archive, with `status: ["open", "done",
  "wontfix"]`; the default is open only), a page at a time (`total`, `limit`, `offset`), so the same
  question isn't opened twice. A question closed `wontfix` stays closed: don't add it again, mention it.
- `update_todo` closes one (`done` with a resolution, or `wontfix` with the reason).
- To-dos belong to the branch they were written on (see `branches-and-review`); research gaps go on
  main. No details of possibly living people in them.
