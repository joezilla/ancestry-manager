# Audit codes: how to spot them and the usual fix

The audit needs no script: `get_tree_quality` with `person_id` reports most problems as quality
checks, and the rest you read from the person record (`get_entity`). The codes are the names to use
in your report; the checks are what the server calls them.

| Code | Quality check(s) | Also read from the person record | Usual fix |
|---|---|---|---|
| `unlinked-media` (document) | `media-not-on-fact` (scans with the role supporting scan) | Any gallery item that is on no fact's `attachment_ids` and isn't the portrait; the caption or file name often says what it is ("Birth certificate") | Read it (transcription), make it a source with evidence, cite it on the fact ([fixes.md](fixes.md#gallery-document-to-source-evidence-citation)) |
| `unlinked-media` (photo) | none | A portrait or place photo on no fact | Link it to the fact it illustrates (the birth house on the birth), or leave it in the gallery; either is fine |
| `uncited-evidence` | `uncited-evidence` (cited by no fact anywhere) | Evidence that names the person but is cited only on someone else's facts: `search` for the person's name, `get_collection` with `person_id` | Add it to the fact's `evidence_refs`. If the record is really about someone else (she is only the mother in her child's death record), leave it uncited and say so |
| `unsourced` | `unsourced-fact` (birth, baptism, marriage, death, burial with no evidence) | Other facts (occupation, residence…) with no evidence and no media | Look for a source among the person's records and gallery and cite it. Otherwise leave it, keep the surety low, and add it to the research list (a to-do for core records) |
| `duplicate` | `conflicting-facts` when the years differ and none is preferred | Two statements of the same fact with the same date and place (or the same name) | Move citations and media onto the better one, make it preferred, then propose removing the other with `delete_conclusion` (`reason`: "duplicate of CO-…"), only with the researcher's OK |
| `placeholder` | none | A fact whose value is only an imported tag (`OCCU`, `RESI`) or empty | Propose `delete_conclusion` with the researcher's OK, or fill it from a record you read |
| `preferred` | `conflicting-facts` | A single-valued fact (birth, death, baptism, burial, cremation, cause of death, name) with several statements and none or more than one preferred | `update_conclusion` with `preferred: true` on the best-sourced one |
| `date-conflict` | none | A fact's date differs from the date its own cited evidence gives (read the statement) | Read the record itself. Never fix a date from an index alone. Record what you found; change it only with the researcher's OK |
| `chronology` | `death-before-birth`, `lifespan`, `parent-age`, `born-after-parent-died` | Married before about 15, or after death | Read both records; usually one date or one identity is wrong. Record the finding as a to-do of kind `inconsistent` |
| `relation` | `one-sided-relation`, `no-parents` (direct ancestors), `parents-same-sex` | A marriage fact whose spouse (`spouse_ref`) is not a spouse relation, or names a spouse without `spouse_ref` | `update_person_relations`, or `update_conclusion` `value_patch` with `spouse_ref` |
| `place` | `place-unlinked` | Place text with no `place_ref` | Low priority; link it if the Place exists (`value_patch` `place_ref`) |
| core records | `no-birth`, `no-death`, `unsourced-fact` | Birth, marriage per spouse, death: see [core-records.md](core-records.md) | Cite the record if it is already there; otherwise a to-do |

Other checks the quality view reports for a person, worth a line in your report:

- `vague-date`: only a year or an approximate date; a record with the full date would pin it down.
- `no-sex`: sex not recorded (it drives the parent-age checks). Propose it only from a record.
- `low-surety`: the only record of an event is low or negligible confidence.
- `possible-duplicate`: another person with the same name and a birth within two years. Don't merge
  anything; see the `tree-maintenance` skill.

## Severity

Report errors first (impossible dates, dangling links), then warnings (unsourced vital facts,
documents and evidence not on their fact, conflicts), then the rest (places, vague dates, photos).
The quality score follows the same order: the checks with the highest weight cost the most.
