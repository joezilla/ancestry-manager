# Transcribing, translating and writing evidence

## Transcription

The transcription is the document in text, as close to the page as Markdown allows. It lives on the
attachment (`update_attachment_transcription`), where the app shows it beside the scan and search
finds it.

- **As written.** Keep the original spelling, capitals, abbreviations and punctuation ("geb.",
  "Wm.", "do." for ditto). Don't modernize, correct or expand in the text itself; "Reppott" stays
  "Reppott" even if the family spells it "Reppot".
- **Line breaks and layout.** Keep line breaks where they carry meaning (a register's columns, the
  lines of a letter). A register page can be a Markdown table, one row per entry. Mark page breaks
  ("**[page 2]**") in a multi-page document.
- **Uncertain and missing text.** Mark it, don't guess silently: `[illegible]`, `[torn]`,
  `Ma[r?]ia` for an uncertain letter, `[Reppot?]` for an uncertain word. A short note at the end may
  explain a hard reading.
- **Expansions and notes** go in square brackets or a note at the end, clearly not part of the text:
  "geb. [geboren, born]".
- **Only what you can see.** Transcribe the pages you were given. Say which pages or entries you
  left out (the rest of a register page, say) instead of implying the transcription is complete.
- **Language**: pass `language` (`de`, `nl`, `la`, or a description like `Early Modern Dutch`).
- Never upload a transcription as a separate file, and never put it in a note instead.

## Translation

- One translation per language (`update_attachment_translation`, BCP 47 code such as `en`, `de`,
  `en-GB`). Translate the transcription, not your summary of it.
- Check the attachment's `translations[]` (`get_entity`) first: to revise a translation, reuse its
  language code exactly (`en-GB` and `en-gb` would make two files).
- Keep names and places as written; you may add a modern form in brackets the first time
  ("Cöln [Köln, Cologne]").
- Mark what is uncertain in the source the same way as in the transcription, and translator's notes
  in square brackets.
- Translate into the researcher's language unless they ask for another.

## Evidence

Evidence is one claim the document makes, on its source (`create_evidence`).

- **One item per claim or per entry.** A baptism entry that gives a birth date, a baptism date and
  the parents is usually one item naming all of them (`subject_refs`); a census household is one
  item per person or one per household, whichever the researcher prefers (ask once).
- **The statement quotes or closely paraphrases**, in the researcher's language, keeping names as
  written: "Anna, daughter of Karl Reppot, smith, born 3 May 1881, baptized 8 May 1881".
- **Record what it says, even when it is wrong.** An age of 30 is "age 30 stated", not a birth
  year. Disagreements are weighed in the conclusion, not hidden in the evidence.
- **`attachment_ids`**: the file it was read from (it must be on that source). `reasoning_note`:
  what kind of record it is and anything that affects its weight ("later copy of the register",
  "informant was the widow").
- **Surety** (leave it out for medium):

  | Source | Usual surety |
  |---|---|
  | Original record made at the event by someone in a position to know (civil birth entry, baptism entry at the baptism) | `high`, with the reason |
  | A copy, transcript, abstract or index of such a record; a register written up later | `medium` |
  | Ages and birth dates on death records, census ages, family stories, undated notes | `low` or `medium` |
  | Something you inferred rather than read | not evidence: it belongs in a conclusion's reasoning |

  Never raise the surety of your own evidence later without new evidence.

## Citing it on the fact

- A new fact: `create_conclusion` citing the evidence; `surety` no higher than the evidence it cites;
  `reasoning` says how the evidence supports it ("the register gives the date").
- An existing fact the document supports: `update_conclusion` adding the ref to `evidence_refs`
  (send the existing refs too; the list is replaced).
- An existing fact the document contradicts: record the document's version as evidence anyway,
  and don't change the fact. Either propose an alternative conclusion (not preferred) with its
  reasoning, or open a to-do (`list_todos` first, then `add_todo` kind `inconsistent`); say which
  in your report.
- The document is media for the fact too: `attachment_ids` on the conclusion puts the scan on the
  fact card. On `update_conclusion` that list **replaces** the current one: read the fact
  (`get_entity` on the person) and send the attachment ids already there plus the new one.
