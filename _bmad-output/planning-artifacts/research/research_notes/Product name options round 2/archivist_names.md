# Archivist / record-keeper persona names (product name that doubles as the AI assistant's name)

Scope: "Avery" plus 13 alternatives from historical librarians, archivists, genealogists, chroniclers and mythic record-keepers: Otlet, Bede, Jacobus, Panizzi, Bodley, Seshat, Clio, Hypatia, Ezra, Pinakes (Callimachus), Mnemosyne, Nabu and Griot. Living people were left out. Checks were run on 2026-12-31 (the registry clock read 2027-01-01 UTC).

Method and citation conventions:
- **USPTO**: POST to the tmsearch backend (`https://tmsearch.uspto.gov/prod-stage-v1-0-0/tmsearch`) with `wordmark:<NAME>`. I counted all hits and live hits, then listed the live hits in IC 009/042/045 (the class field format is `"IC 042"`). I added targeted cross-checks (`wordmark:X AND goodsAndServices:(chatbot* OR "artificial intelligence" OR genealog* OR archiv*)`) and wildcards (`*OTLET*`, `BEDE*`, `SESHAT*`, `HYPATIA*`). The method is the same as in `Product name conflicts and options/new_names_trademarks.md`. Cited as [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information). You can open each serial at `https://tsdr.uspto.gov/#caseNumber=<serial>&caseType=SERIAL_NO&searchType=statusSearch`. **EU, WIPO and common-law marks were not checked (UNVERIFIED).**
- **Domains**: RDAP for .com/.app/.dev/.family/.org (404 = AVAILABLE). For .ai, .io and .co I queried the registry whois directly (`whois.nic.ai`, `whois.nic.io`, `whois.registry.co`). Plain `whois` for .ai only returns the IANA referral text, which first gave a false "available" for otlet.ai and bede.ai. For registered domains I fetched the page `<title>` with curl. "AVAILABLE" means not registered at the registry on 2026-12-31. It says nothing about premium pricing. Cited as [RDAP/whois check](https://about.rdap.org/).
- **Namespaces**: HTTP status of `github.com/<n>`, `registry.npmjs.org/<n>` and `hub.docker.com/v2/users/<n>/` (404 = free). Cited as [namespace check](https://github.com).

## Who each figure was and why the name fits (persona fit 1–5, gender connotation)

### Takeaway
The strongest fits on meaning are **Otlet** (father of documentation and index-card knowledge organization), **Jacobus** (founder of scientific American genealogy) and **Bede** (the chronicler who spread AD dating). **Panizzi** (cataloguing rules) and **Bodley** (library founder) fit well but are harder to say or more institution-bound. **Avery** is pleasant and gender-neutral, but no famous archivist carries it, so its persona story is weak.

### Cited Findings
- **Otlet**: Paul Otlet (1868–1944), Belgian. With Henri La Fontaine he built the Répertoire Bibliographique Universel, an index-card "analog search engine" that led to the Universal Decimal Classification, and the Mundaneum "city of knowledge". He died in December 1944, so his name is a public-domain historical figure. — [Wikipedia: Paul Otlet](https://en.wikipedia.org/wiki/Paul_Otlet); [History of Information: RBU](https://www.historyofinformation.com/detail.php?entryid=653); [Slate (FR)](https://www.slate.fr/culture/130-ans-ancetre-internet-moteurs-recherche-cree-belgique-mundaneum-repertoire-bibliographique-universel-paul-otlet-henri-la-fontaine)
- **Bede**: the Venerable Bede (c. 673–735), Northumbrian monk and chronicler. His *Ecclesiastical History of the English People* (731) used the anno Domini era of Dionysius Exiguus and led Western Europe to adopt it. — [Wikipedia: Bede](https://en.wikipedia.org/wiki/Bede); [World History Encyclopedia](https://www.worldhistory.org/Bede/)
- **Jacobus**: Donald Lines Jacobus (1887–1970), genealogist of New Haven, Connecticut. He founded *The American Genealogist* (1922) and wrote *Families of Ancient New Haven* and *Genealogy as Pastime and Profession*. He is called the founder of the modern school of scientific genealogy and was the first genealogist in the National Genealogy Hall of Fame. The American Society of Genealogists gives a Donald Lines Jacobus Award. — [Wikipedia: Donald Lines Jacobus](https://en.wikipedia.org/wiki/Donald_Lines_Jacobus); [Gale blog](https://blog.gale.com/who-was-donald-lines-jacobus-and-why-should-you-care/)
- **Panizzi**: Sir Anthony (Antonio) Panizzi (1797–1879), Keeper of Printed Books and later Principal Librarian of the British Museum (1856–66). He wrote the *91 Rules* for cataloguing (1841), the basis of later cataloguing codes. — [History of Information: 91 Rules](https://historyofinformation.com/detail.php?entryid=2426); [Wikipedia: Anthony Panizzi](https://en.wikipedia.org/wiki/Anthony_Panizzi)
- **Bodley**: Sir Thomas Bodley (1545–1613), diplomat and scholar who founded the Bodleian Library in Oxford. Its head is still called "Bodley's Librarian". — [Wikipedia: Thomas Bodley](https://en.wikipedia.org/wiki/Thomas_Bodley); [Wikipedia: Bodley's Librarian](https://en.wikipedia.org/wiki/Bodley%27s_Librarian)
- **Seshat**: Egyptian goddess of writing and record-keeping. — [Wikipedia: Seshat](https://en.wikipedia.org/wiki/Seshat)
- **Pinakes / Callimachus**: the *Pinakes* of Callimachus was the catalogue of the Library of Alexandria. — [The Pínakes of Callimachus (Library Quarterly)](https://www.journals.uchicago.edu/doi/10.1086/618523)
- **Avery**: the owner's idea. I found no well-known archivist or librarian named Avery in this run. (UNVERIFIED: Columbia's Avery Architectural & Fine Arts Library is named for Henry Ogden Avery. That is the only library link I know of, and it is weak.)

### Inferences
| Name | Figure | Fit (1–5) | Gender connotation | Pronunciation / friendliness |
|---|---|---|---|---|
| Otlet | documentation pioneer, index cards | 5 | male figure; the word reads neutral | French "ot-LAY", most English speakers say "OT-let"; short, a little unusual |
| Jacobus | scientific genealogy founder | 5 (genealogy-specific) | male | Latinate, 3 syllables; "ask Jacobus" is stiff, "Jake" would lose the link |
| Bede | chronicler, dated records | 4 | male monk, but the name sounds soft and neutral | one syllable ("beed"), very friendly; religious association |
| Panizzi | cataloguing rules (the 91 Rules fit "sources and evidence") | 4 | male | 3 syllables, Italian; memorable but harder |
| Bodley | library founder | 3 | male | friendly ("BOD-lee"), but tied to one Oxford institution |
| Avery | none (generic persona) | 3 | unisex; US usage now leans female | very friendly |
| Seshat | goddess of records | 4 | female | "SESH-at"; unfamiliar |
| Clio | muse of history | 4 | female | very friendly |
| Hypatia | scholar of Alexandria (mathematician, not an archivist) | 2 | female | 4 syllables |
| Ezra | biblical scribe; Ezra–Nehemiah contains genealogy lists (background knowledge, not sourced here) | 3 | male | friendly |
| Pinakes | Alexandrian catalogue (a thing, not a person) | 3 | — | hard |
| Mnemosyne | titaness of memory | 3 | female | hard to spell and say; "Mnemo" |
| Nabu | Mesopotamian god of scribes | 3 | male | friendly |
| Griot | West African hereditary oral historian and genealogist | 4 on meaning | — | cultural-appropriation risk if a non-West-African product takes it (judgment) |
- Leave out **Dewey**: the American Library Association voted in 2019 to remove Melvil Dewey's name from its top medal because of his documented racism, antisemitism and harassment (background knowledge, UNVERIFIED in this run). The name carries baggage.
- **Jacobus** is the only figure who died recently (1970). Descendants, or the ASG (which gives an award in his name), might object to a commercial AI product bearing his name. This is a judgment call. The product is free and open source, which softens it.

### Gaps
- I did not confirm whether Jacobus has living heirs or whether any group holds rights to his name.
- No source was found that links "Avery" to a historical archivist.

## Conflicts: US trademarks (IC 9/42) and existing software and AI products

### Takeaway
**Avery is blocked for an AI assistant.** UnitedHealthcare runs an AI companion called "Avery" for 21 million members. It holds a live AVERY registration for chatbot software in IC 042 and filed a new AVERY application for AI chatbot software. CCL Label (Avery labels) separately holds AVERY registrations for software in IC 9/42. **Clio, Ezra and Nabu** are also blocked or near-blocked by large same-class owners. **Pinakes** is clear at the USPTO but is already the name of a GPL, self-hosted open-source library system. **Otlet, Bede, Jacobus, Panizzi and Bodley** have no live US marks in IC 9/42/45.

### Cited Findings
- **AVERY**: 310 USPTO records. The live ones in IC 9/42 include:
  - Optum, Inc., reg. 6302828 (IC 042, "computer chatbot software for … messaging platforms, managing online chat").
  - UnitedHealth Group, new application serial 50216542 (IC 042, "chatbot software using artificial intelligence (AI) for answering questions about healthcare plans").
  - CCL Label, Inc., reg. 2009493 (IC 009, "computer software for designing and printing labels") and reg. 6075523 / 5956520 (IC 042, online software tools).
  - Avery Dennison registrations in other classes.
  - Zero records for "AVERY AI" or "ASK AVERY".
  — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- UnitedHealthcare launched "Avery", an AI companion and chatbot for care navigation, in the UHC app. It is reported to be available to 21 million members and to resolve about 90% of interactions without a human (company-reported figures). — [UHC newsroom](https://www.uhc.com/news-articles/newsroom/avery-announcement); [Becker's Payer](https://www.beckerspayer.com/virtual-care/unitedhealthcares-ai-assistant-expands-to-21-million-members/); [MedCity News (2026-03)](https://medcitynews.com/2026/03/unitedhealthcare-unveils-ai-companion-to-improve-navigation/)
- Other "Avery" AI assistants:
  - "Avery the AI Secretary" (iOS, released Nov 2024). — [App Store](https://apps.apple.com/us/app/-/id6737627466)
  - TextAvery (WhatsApp assistant, Product Hunt, Jul 2025). — [Product Hunt](https://www.producthunt.com/products/textavery/launches)
  - Arcade's "Avery" writing assistant. — [Arcade docs](https://docs.arcade.software/kb/build/interactive-demo/edit/ai-and-avery)
  - askavery.com's page title is "Avery · The Productivity OS". — [RDAP/whois check](https://about.rdap.org/)
- **OTLET**: 0 USPTO records. `*OTLET*` returns only unrelated marks (BOOTLET, DOTLET, HOTLETS, THE ROOTLETS). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
  - otlet.app is live as "Otlet — Peer Intelligence for Small-Cap IR Teams", an investor-relations product, so a different field. otlet.ai was registered 2025-12-24 through Squarespace Domains and showed no page title. — [RDAP/whois check](https://about.rdap.org/)
  - A web search for an Otlet app or software found none, only look-alikes (Otio AI research assistant, Otter.ai). — [App Store: Otio](https://apps.apple.com/us/app/id6763363776)
- **BEDE**: 7 USPTO records, 1 live, none in IC 9/42/45. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
  - bede.com is "Official Durham links and the story of Bede" (about the historical figure). bede.app is parked. — [RDAP/whois check](https://about.rdap.org/)
  - A web search found no AI product named Bede. The nearest are BeeAI (IBM) and "Bee" assistants, which are phonetic neighbors only. — [IBM Research: BeeAI](https://researcher.watson.ibm.com/blog/bee-ai-app)
- **JACOBUS**: 14 records, 3 live, none in IC 9/42/45. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- **PANIZZI**: 2 records, 1 live, not in IC 9/42/45. **BODLEY**: 1 record, dead. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- **SESHAT**: live reg. 8192252 (Donoma, Inc., IC 042 data-security SaaS). The other live SESHAT marks are in IC 3 and 33. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
  - Unrelated but active "Seshat" AI ventures include a Toronto AI-data startup, a Socratic education assistant and Seshat Labs (Web3 ML). — [CB Insights](https://www.cbinsights.com/company/seshat); [Seshat AI policy](https://seshat.cursus.edu/en/ai-governance); [DIA Data](https://www.diadata.org/web3-ai-map/seshatlabs/)
  - The **Seshat Global History Databank** is an academic historical-data project, which sits close to the history and archive space. — [Seshat Databank](https://seshatdatabank.info/node/3038856)
  - seshat.ai returns a Cloudflare challenge page, so it is active. — [RDAP/whois check](https://about.rdap.org/)
- **CLIO**: 122 records, 41 live.
  - Themis Solutions (Clio, legal practice SaaS) holds reg. 5117198 (IC 9/42), a pending CLIO application in IC 9/41/42 that covers "Libraries; … legal research" (serial 50179194), and CLIO DUO (IC 9/42).
  - **HEY CLIO** (serial 50208534, IC 042, "virtual assistant software using artificial intelligence") is pending.
  - **ASK CLIO** (reg. 7873896, IC 042, AI SaaS) is registered.
  - ABC-CLIO (Bloomsbury) holds live marks for history reference publishing.
  — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- **HYPATIA**: Adobe reg. 3592994 (IC 009, font software) is live. HYPATIA.AI (serial 50144003, IC 042, cloud consulting) is pending. HYPATIA (dead, 1652182) was database-management software. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
  - hypatia.ai's page title is "Hypatia AI - From the Motherboard to the Browser Pane". — [RDAP/whois check](https://about.rdap.org/)
- **EZRA**: 128 records, 36 live.
  - EZRA AI, Inc. holds reg. 6342047 and a serial with a Notice of Allowance, 99502876 (IC 9/42, AI cancer screening). ezra.ai's title is "MRI Screening Service".
  - Adecco Group holds EZRA reg. 6186069 (IC 9/41/42, coaching platform) plus EZRA EDGE and FOCUS BY EZRA.
  — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- **PINAKES**: 0 USPTO records. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
  - Existing software: fabiodalez-dev/pinakes, an "Open-Source Integrated Library System" under GPL-3 for self-hosted collections, plus a Python knowledge-base tool and a Rust media server with the same name. — [ecosyste.ms: fabiodalez-dev/pinakes](https://awesome.ecosyste.ms/projects/github.com%2Ffabiodalez-dev%2Fpinakes); [git.frzn.dev/NotAShelf/pinakes](https://git.frzn.dev/NotAShelf/pinakes)
  - pinakes.app's title is "Pinakes". — [RDAP/whois check](https://about.rdap.org/)
- **MNEMOSYNE / MNEMO**: MNEMO (Mnemo, Inc., serial 99547128, Notice of Allowance, IC 9/42, "software for organizing and viewing" images) covers photo organizing, which is next to this product's photo albums. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
  - (UNVERIFIED in this run: "Mnemosyne" is also a long-standing open-source flashcard program.)
- **NABU**: NABU CASA reg. 6659515 (Nabu Casa, Inc., IC 042, home-automation cloud) belongs to the company behind the self-hosted Home Assistant project (the Home Assistant link is background knowledge). Other live marks: NABU (AdNabu, IC 042) and NABU (Modak, IC 9/42). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- **GRIOT**: 59 records, mostly dead. A dead, abandoned GRIOT application (serial 86823968, IC 042) covered "historical and other information regarding families", the same concept as this product. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- **CALLIMACHUS**: a new application (serial 50189535, The Callimachus Project, IC 9/42, conversational AI) plus CALLIMACHUS VOICE (AI software to "record, analyze, transcribe, archive"). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
| Name | Rating | Main reason |
|---|---|---|
| Avery | **blocked** (for an assistant named "Avery"); caution for a compound product name such as "Avery Genealogy" | UHC/Optum AVERY AI chatbot marks in IC 042 plus a famous, widely deployed AI companion; CCL AVERY software marks |
| Otlet | **clear** | 0 marks; otlet.app is an investor-relations tool in a different field |
| Bede | **clear** | no IC 9/42/45 marks; no AI product found |
| Jacobus | **clear** (trademark); caution (heirs/ASG optics) | no same-class marks |
| Panizzi | **clear** | no same-class marks |
| Bodley | **clear to caution** | no US mark, but strong association with the Bodleian (University of Oxford marks not checked, UNVERIFIED) |
| Seshat | **caution** | SESHAT IC 042 registration; a history databank with the same name |
| Hypatia | **caution** | Adobe IC 009 mark; active hypatia.ai AI product |
| Mnemosyne | **caution** | MNEMO photo-organizing software mark allowed |
| Pinakes | **caution to blocked** | same-name GPL self-hosted library software; pending AI mark for CALLIMACHUS |
| Clio | **blocked** | Clio legal SaaS, HEY CLIO AI assistant, ASK CLIO registered |
| Ezra | **blocked** | EZRA AI Inc. and Adecco EZRA in IC 9/42 |
| Nabu | **blocked** (in the self-hosted space) | Nabu Casa / Home Assistant |
| Griot | **caution** (cultural) | legal field mostly clear; appropriation optics |

### Gaps
- EU (EUIPO) and WIPO marks and state registrations were not searched. "Clear" means "no US federal conflict found", not a clearance opinion.
- I did not check whether Optum's AVERY registration covers "AI assistant" broadly enough to block "ask Avery" for genealogy. Given a famous, same-class AI chatbot, the risk of consumer confusion is high (inference).

## Domains, GitHub, npm and Docker Hub

### Takeaway
Every bare `.com`, `.ai`, `.io` and GitHub user/org name is taken for all 14 names, as expected. Qualified forms are wide open for Otlet, Bede, Jacobus, Panizzi and Bodley. For Avery, almost everything is gone (only `averyarchive.org` is free). **Jacobus and Panizzi even have `.ai` and `.io` free, and Bodley has `.ai` free. Bede has `bede.co` free.** The bare npm package name is free for Otlet, Bede, Jacobus, Panizzi, Bodley and Pinakes.

### Cited Findings
Registry status on 2026-12-31 (A = available, R = registered) — [RDAP/whois check](https://about.rdap.org/)

| Name | .com | .ai | .io | .co | .family | .app | .dev | ask<n>.com | get<n>.app | <n>archive.org | <n>archive.com |
|---|---|---|---|---|---|---|---|---|---|---|---|
| avery | R | R | R | R | R | R (premium for sale, TopDomains) | R | R ("Avery · The Productivity OS") | R | **A** | R |
| otlet | R | R (2025-12-24) | R | R | **A** | R (IR tool) | **A** | **A** | **A** | **A** | **A** |
| bede | R (Durham/Bede site) | R | R | **A** | **A** | R (parked) | R | **A** | **A** | **A** | **A** |
| jacobus | R | **A** | **A** | R | **A** | R | **A** | **A** | **A** | **A** | **A** |
| panizzi | R | **A** | **A** | R | **A** | R | **A** | **A** | **A** | **A** | **A** |
| bodley | R | **A** | R | **A** | **A** | R | **A** | **A** | **A** | **A** | **A** |
| seshat | R | R | R | R | **A** | R | R | R | R | **A** | **A** |
| clio | R | R | R | R | R | R | R | R | R | **A** | R |
| hypatia | R | R (active AI) | R | R | **A** | R (for sale) | R | R | **A** | **A** | **A** |
| ezra | R | R (MRI screening) | R | R | R | R | R | R | R | **A** | **A** |
| pinakes | R | R | R | R | **A** | R ("Pinakes") | R | **A** | **A** | **A** | **A** |
| mnemosyne | R | R | R | R | **A** | R | R | R | **A** | **A** | **A** |
| nabu | R | R | R | R | **A** | R | R | R | R | **A** | **A** |
| griot | R | – | – | – | **A** | R | R | R | R | R | R |

(The griot .ai/.io/.co were not queried. Rows follow the RDAP/whois output. The first pass used a generic whois and wrongly showed otlet.ai, bede.ai, otlet.co and bodley.co as available. The registry-whois re-check corrected otlet.ai and bede.ai to registered and otlet.co to registered. bodley.co stayed available and bede.co came back "DOMAIN NOT FOUND", so available.)

Namespaces — [namespace check](https://github.com)
- GitHub user/org: **taken** for all 14 bare names. **Free**: `averyarchive`, `avery-archive`, `otletarchive`, `otlet-archive`, `bedearchive`, `bede-archive`, `pinakesarchive`, `jacobusarchive`, `panizziarchive`, `bodleyarchive`, `seshatarchive`, `hypatiaarchive`, `askavery`, `askotlet`, `askbede`.
- npm bare package: **free** for otlet, bede, pinakes, jacobus, panizzi, bodley. **Taken** for avery, seshat, clio, hypatia, ezra, mnemosyne, nabu. All `<n>archive` names checked are free.
- Docker Hub namespace: **taken** for all bare names except `panizzi`. All `<n>archive` forms checked are free.

### Inferences
- The cleanest set per name:
  - **Otlet**: `otletarchive.org` (+ `.com`), `otlet.family`, `otlet.dev`, GitHub `otlet-archive`, npm `otlet`.
  - **Bede**: `bede.family` + `bede.co` + `askbede.com`, GitHub `bede-archive`, npm `bede`.
  - **Jacobus**: `jacobus.ai` + `jacobus.io` + `jacobus.family` + `jacobus.dev`, npm `jacobus`.
  - **Panizzi**: `panizzi.ai` + `panizzi.io` + `panizzi.dev`; Docker Hub `panizzi` is free too.
  - **Bodley**: `bodley.ai` + `bodley.co` + `bodley.family` + `bodley.dev`.
- For Avery, the only practical form is `averyarchive.org`. With the trademark situation, that is not enough.

### Gaps
- Premium or reserved pricing for the "AVAILABLE" domains was not checked, particularly short .ai/.co names such as `bede.co`, `jacobus.ai`, `panizzi.ai` and `bodley.ai`. Confirm at a registrar before relying on them.
- Whether Docker Hub v2 `users` returns 404 for existing organizations (as opposed to users) was not verified. Treat the Docker result as indicative.

## Searchability: can a bare human name rank, and which qualifier pattern to use?

### Takeaway
A bare historical name will not rank as the product in search: "Otlet", "Bede" and "Panizzi" belong to Wikipedia, the Mundaneum, Durham and the British Museum, and "Avery" belongs to labels and UnitedHealthcare. Use a fixed two-word product name ("**Otlet Archive**", "**Bede Archive**") with the person name as the assistant ("ask Otlet"). The doc site and repository should use the qualified form.

### Cited Findings
- The "Otlet" and "Bede" searches returned the historical figures, the Mundaneum, Durham's bede.com and similarly spelled products (Otio, Otter, BeeAI). No single product dominates either name, which leaves room for a qualified term. — [Wikipedia: Paul Otlet](https://en.wikipedia.org/wiki/Paul_Otlet); [App Store: Otio](https://apps.apple.com/us/app/id6763363776); [IBM Research: BeeAI](https://researcher.watson.ibm.com/blog/bee-ai-app)
- "Avery" AI searches are crowded: UHC Avery, Avery the AI Secretary, TextAvery and Arcade's Avery. — [UHC](https://www.uhc.com/news-articles/newsroom/avery-announcement); [App Store](https://apps.apple.com/us/app/-/id6737627466); [Product Hunt](https://www.producthunt.com/products/textavery/launches)

### Inferences
- Pattern: **Product = "<Name> Archive"** (or "<Name> Genealogy" in marketing copy). **Assistant = "<Name>"**. **Doc site = `<name>archive.org`** (or `<name>.family`). **Repo/org = `<name>-archive`**. "Otlet Archive" and "Bede Archive" had 0 hits in USPTO and all checked registries.
- The name's own history fits the qualifier: Otlet literally built a universal archive, and Bede kept a dated chronicle.
- Rootline could stay the product name, with "Otlet" (or Bede or Jacobus) as the assistant persona only. That avoids a full rename, and a persona name used only inside the app carries much less trademark exposure (inference, not legal advice).

### Gaps
- No live SERP-ranking data (keyword difficulty, search volume) was collected.

## Shortlist (best 4–5) with recommended domain form

### Takeaway
1. **Otlet**: clear, fit 5. Product "Otlet Archive", doc site `otletarchive.org`, also take `otlet.family` + `otlet.dev`, GitHub `otlet-archive`, npm `otlet`. Watch-outs: pronunciation (ot-LAY vs OT-let), and otlet.app is an unrelated investor-relations tool.
2. **Bede**: clear, fit 4. The most friendly to say ("ask Bede"). Doc site `bede.family` or `bedearchive.org`; the short `bede.co` is free. Watch-out: religious association and the Durham heritage site at bede.com.
3. **Jacobus**: clear on trademarks, fit 5 for genealogy. It has the best domains of all (`jacobus.ai`, `jacobus.io`, `jacobus.family`, `jacobus.dev` free). Watch-outs: stiff as an assistant name, a male Latin name, and he died in 1970, which raises heir/ASG optics.
4. **Panizzi**: clear, fit 4. The "91 Rules" make a good sourcing and citation story. `panizzi.ai`, `panizzi.io`, `panizzi.dev`, `panizzi.family` and the Docker Hub namespace are free. Watch-out: harder to spell and say.
5. **Bodley**: clear to caution, fit 3. Friendly sound, with `bodley.ai`, `bodley.co` and `bodley.family` free. Watch-out: strong Bodleian/Oxford association (check UK marks).

**Avery: do not use as the assistant name.** UnitedHealthcare's "Avery" AI companion (21 M members) holds an IC 042 chatbot registration (Optum 6302828) and a pending AI-chatbot application (UHG 50216542). Nearly all Avery domains are gone. If the owner still wants a soft, gender-neutral human name, none of the vetted figures gives that. Bede comes closest in feel.

### Cited Findings
- The supporting facts are cited in the sections above: USPTO results ([USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)), registry status ([RDAP/whois check](https://about.rdap.org/)), and UHC's Avery ([UHC newsroom](https://www.uhc.com/news-articles/newsroom/avery-announcement)).

### Inferences
- Ratings summary: Otlet clear/5, Bede clear/4, Jacobus clear (optics caution)/5, Panizzi clear/4, Bodley clear–caution/3, Seshat caution/4, Hypatia caution/2, Mnemosyne caution/3, Griot caution (cultural)/4, Pinakes caution–blocked/3, Avery blocked/3, Clio blocked/4, Ezra blocked/3, Nabu blocked/3.

### Gaps
- No EU/WIPO clearance; premium domain pricing unknown; no user testing of how people pronounce or perceive the names. Treat everything as a screening result, not a legal opinion.
