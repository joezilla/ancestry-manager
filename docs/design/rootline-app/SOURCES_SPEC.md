# Source library: scans, indexes and negative evidence

Reference implementation: `ui_kits/web/sources.html` with `SourceLibrary.jsx`, `sources.css` and
`data/sources-data.json`. The sample data is parsed from a real research archive: three registers of
the Archiwum Państwowe w Gdańsku, 838 scans, read for one research question.

## 1. What research needs

- **Provenance travels with every scan:** archive, fonds and unit, the online viewer and whether it needs
  a login, when it was viewed, which scans map to which pages and years.
- **Readings are uncertain.** A name read as "Dirl?" is a different thing from a name read as "Dirl".
  Readings get corrected ("first misread as Roßmayer; corrected").
- **Negative evidence is a result.** "Read 676 scans for Rosenmeyer in any spelling: none" is as valuable
  as a find, but only if it records what was read, what was ruled out and why, and where the gaps are
  (an image missing at the archive is a gap, not a "none").
- **Spelling varies.** Rosenmeyer, Rosenmeier, Rosenmejer and Rosenmayer are one name to a researcher.
- **Scans are large and sometimes restricted.** Images from login-only viewers often must stay on the
  researcher's own machine.

## 2. Data model

```
Archive     { id, name, short, city }
Collection  { id, archive, fonds, unit, title, subtitle, kind, years, readYears, language,
              arrangement, online: { site, url, access }, viewed, folder, ref?, note?, pageNote? }
Scan        { collection, n, file, pages[], status: read|unread|unavailable|blank, section? }
IndexBlock  { scan, page, dates, raw }                  // one page or column as read
Reading     { block, text, uncertain, near }            // one entry: "Johann Georg ex Gottfried Dirl? & Maria"
Question    { id, label, project, target, variants[], conclusion }
Coverage    { question, scan, result: none|near|found|withdrawn, notes[] }   // what reading this scan established
RuledOut    { question, scan, text }                    // "Rosenmüller, zoom-checked, not Rosenmeyer"
Edit        { reading, text }                           // a corrected reading; the original is kept
Link        { reading, person, stance: match|mention|against, note }
```

- Uncertainty lives in the text, as it does in the researcher's notes: a `?` after a word. The UI underlines
  it with a dotted line. Keep the original reading when it's edited.
- `Coverage` belongs to a question, not to the scan. The same scan can be read for Rosenmeyer and later
  for Haussmann. In the prototype there's one question, so a scan's `status` stands in for it.
- A `Link` with stance `match` makes the scan "found" for the question. `against` attaches the reading as
  evidence against a candidate parent set in the tree explorer (the v4 spec's links carry the note).

## 3. Status: one meaning everywhere

| Status | Meaning | Mark |
|---|---|---|
| found | a reading is linked as a match | solid green |
| withdrawn | a possible match was read, then ruled out on a closer look | amber outline |
| near | read; similar names seen and ruled out | amber |
| none | read; nothing relevant | pale green |
| blank | blank pages | grey |
| unavailable | the archive's own image is missing | red hatching |
| unread | not read for this question yet | outline |

The same colours appear in the scan strip, the coverage bars, the scan's status pill and the legend.

## 4. Screen

- **Top bar:** search across every index, with "Spelling variants" on by default, and "Open scans folder".
- **Library (left):** archives, then registers, each with its kind, years, reference, scan count and a coverage
  bar. Below them, the research questions with their totals.
- **Register header:** reference crumb, title, years read, a link to the online viewer with its access level
  (free or login needed), and expandable provenance.
- **Scan strip:** one cell per scan, coloured by status. Wide registers (over 120 scans) switch to small cells.
  The tooltip gives scan number, pages and dates or section. ← and → step through scans.
- **Scan workspace:** the image (zoom 100 to 600%, drag to pan, Ctrl/⌘ + scroll) and a readings panel:
  - the scan's status for the active question, any withdrawn match, and the similar names ruled out;
  - index blocks by page and date, one row per reading. Each row has Edit (keeps the original,
    "Restore original") and Link (to a person, as a match, a mention or evidence against);
  - "Add a reading" for scans read but not yet indexed name by name.
- **Research question page:** conclusion, spellings searched, coverage per register (bar and "N of M read,
  K unavailable"), linked readings, and the full ruled-out list with withdrawn items first.
  It says "kept so nobody has to check them again".
- **Search results:** grouped by register, each hit with scan, page and date and the reading. A year matches
  the index blocks' dates. A search that matches a research question's spellings shows that question's
  conclusion as a card, so "0 matches" reads as a documented negative, not a dead end.

## 5. Spelling-variant search

Normalize both the query and the text, then match substrings:
- lowercase; ß→ss; ä/ö/ü and ae/oe/ue → a/o/u;
- ey, ei, ej, ay, ai, aj, eij, eu → ei;
- y→i, ph→f, th→t, dt→t, ck→k, tz→z, c before a/o/u → k, w→v;
- collapse doubled letters; drop h after a vowel before a consonant (Kahl ≈ Kal).

Search runs over the names as read, not the researcher's commentary. Text like "(checked: not Rosenmeyer)",
"- not relevant" and "None R." is stripped before matching, or every note ruling a name out would match
that name. Results still show the full text.

For production, add Daitch–Mokotoff soundex as a second mode for Slavic and Germanic surnames, and let a
question carry its own variant list (as the sample does) so contractions like Roßmayer are searched
explicitly.

## 6. Scans stay where the researcher keeps them

The prototype never uploads images. "Open scans folder" reads a local folder and matches files by name
(`APG_10-354_0319_scan163.jpg`), then shows them from the researcher's disk. A scan not found locally shows
where it should be and links to the online viewer.

For the app:
- **Linked local library** (desktop or File System Access API): store the folder handle per archive. Images
  never leave the machine; only the index, coverage and links sync.
- **Uploaded library** (optional, per collection): for freely licensed sources, store images in the app's
  storage.
- Each collection records which mode it uses, because access terms differ by archive and viewer.

## 7. Importing an existing folder

The sample data came from plain files, and the app should import the same shape:
- `README.md` → collection provenance (archive, reference, viewer link, access, scans to pages and years);
- `readlog.txt` → coverage and ruled-out notes, by scan or range (`140`, `146-154`, `443-451 A`);
- `index_*.txt` → index blocks (`183 p364 Aug 1698: …` or `063 1694 pp122-123: …`), split into readings at `;`;
- image filenames → scan numbers.

Show a preview of what was parsed, with unparsed lines listed, before saving.

## 8. Known gaps in the prototype

- One research question; coverage per question isn't modelled separately yet.
- Linking offers a fixed list of people. In the app it's the tree's person search, plus "create person".
- Edits and links are kept in this browser only.
- No full-page transcription editor yet: readings are per entry. A page-level transcription with entries
  marked inside it is the next step.
