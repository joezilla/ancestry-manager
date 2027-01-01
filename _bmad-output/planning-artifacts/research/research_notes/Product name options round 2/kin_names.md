# Availability and conflicts: KinLog, KinRepo, KinVault, Kinsman, TrueRecord

Run on 2026-12-31. The method matches `Product name conflicts and options/new_names_trademarks.md`. USPTO: POST to `https://tmsearch.uspto.gov/prod-stage-v1-0-0/tmsearch` with an Elasticsearch `query_string` body and browser-style Origin/Referer headers (`tm.sh`/`run.sh` in the session scratchpad). Queries were scoped to the `wordmark:` field, because an unscoped `KINLOG*` matched 975 fuzzy, unrelated records. Sanity check: `wordmark:ROOTLIN*` returned 11 hits, including ROOTLINE reg. 7933282 (serial 79394833), so wildcards and the index work. Phonetic check used `wordmarkPseudoText:`. Domains: RDAP for the gTLDs (`rdap.mjs` with the IANA bootstrap) and `whois` for .ai, .io and .co. For every registered domain I fetched the page title and the whois creation date. Registries: GitHub users API, GitHub repo search, npm registry, PyPI JSON, and the Docker Hub v2 orgs/users endpoints.

Citation shorthand: "USPTO tmsearch" = https://tmsearch.uspto.gov/search/search-information (API query on 2026-12-31). Any serial can be opened at `https://tsdr.uspto.gov/#caseNumber=<serial>&caseType=SERIAL_NO&searchType=statusSearch`. "RDAP" and "whois" = my live lookups on 2026-12-31. They are reproducible, but there is no URL to cite.

**EUIPO and WIPO were not checked in this round.** In round 1, EUIPO TMview returned an F5 "Request Rejected" page and WIPO needed a JS session. **All EU and international trademark statements are UNVERIFIED.**

## Scorecard (summary)

### Takeaway
**KinRepo** is the only clear name: no US mark, no product, and .org, .dev, .app, .family, .ai, .io and .co are all free. Its weakness is fit ("repo" is developer jargon). **KinLog** is caution: no US mark, but two live consumer apps already use the name (a UK family-care organiser with AI and a US contacts journal), and .com and .app are taken. **KinVault** is blocked: a live UK family-legacy and estate vault called Kinvault (Kinvault Ltd / Kinherit, Bristol) does almost what the name says. **Kinsman** is blocked in practice: every TLD checked except .co is taken, it is heavily used in other fields, and it is a gendered word. **TrueRecord** is caution, close to blocked: two live or planned "True Record" products (Salesforce data quality, AI legal transcription, a disability-records product) and seven of the nine domains are taken.

| Name | US mark identical/spaced (live) | Nearest same-field conflict | Free domains (RDAP/whois verified) | GitHub / npm / PyPI / Docker Hub | Risk |
|---|---|---|---|---|---|
| KinLog | none (0 for KINLOG*, "KIN LOG", "KIN LOGS", KYNLOG*, pseudo-text) | Kinlog family care organiser with "Ask Kinlog" AI (UK, getkinlog.com, App Store and Play); Kinlog contacts journal (iOS); Kinlog Solana app (kinlog.app) | .org .dev .family .ai .io .co; kin-log.com | GitHub user `kinlog` taken; npm free; PyPI free; Docker Hub user `kinlog` exists | **caution** |
| KinRepo | none (only KINREPORT, dead, IC 16, animal genetics) | none found | .org .dev .app .family .ai .io .co | GitHub user `kinrepo` taken; npm, PyPI, Docker Hub free | **clear** |
| KinVault | KINVAULT reg. 8587629, live, **IC 7 only** (machines); no "KIN VAULT" | **Kinvault (Kinvault Ltd, Bristol UK)**: live family legacy/estate document vault, kinvault.com since 2020; Kinship Vault / KinVault Locklight apps; GitHub "KinVault: a family document vault for the Mac" | .family .dev .co only | GitHub user `kinvault` taken; npm, PyPI, Docker Hub free | **blocked** |
| Kinsman | KINSMAN live in IC 3, 5, 8, 33, 44 (none in 9/42); KINSMEN live IC 9 (music recordings), 16/41 | no genealogy software found; crowded general use | .co only | GitHub user `kinsman` taken; **npm `kinsman` taken**; PyPI free; Docker Hub user exists | **blocked (practical)** |
| TrueRecord | none live (TRUE RECORD, GeoTrust, IC 9/35/42, dead; TRURECORD, Truphone, IC 9/42, cancelled) | True Record, Salesforce duplicate detection with AI (Kanvas Systems, truerecord.app); TrueRecord AI legal transcription (AU); True Record disability-records product (truerecord.org, pre-launch) | .dev .family .net | GitHub user free; npm, PyPI, Docker Hub free | **caution, close to blocked** |

## US trademarks (USPTO tmsearch), per name

### Takeaway
None of the five has a live identical US mark in IC 9, 42, 35, 41 or 45. KINVAULT is registered live in IC 7 (machines), which is unrelated goods. KINSMAN and KINSMEN are crowded in consumer goods but absent from software. Dead TRUE RECORD and TRURECORD filings in IC 9/42 show that tech companies have wanted the name before.

### Cited Findings
- **KinLog**: 0 hits for `wordmark:KINLOG*`, `"KIN LOG"`, `"KIN LOGS"`, `KYNLOG*`, `*KINLOG*` (apart from SKINLOG- cosmetics) and `wordmarkPseudoText:KINLOG`. Nearest: KINLOK, serial 88956810, reg. 6238436, live, IC 28 toys (Shanghai Yecheng Printing). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- **KinRepo**: 0 hits for `"KIN REPO"` and `wordmarkPseudoText:KINREPO`. `KINREP*` and `KINREPO*` return only KINREPORT, serial 75789416, reg. 2413291, **dead** (cancelled, Sec. 8), IC 16, animal genetic-disease reports. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- **KinVault**: KINVAULT, serial 99851989, reg. 8587629, **live, registered, IC 7 only** (packaging machines, pumps, kitchen mixers), owner Chen Pei (China). 0 hits for `"KIN VAULT"`, `KINSVAULT*`, `"KINS VAULT"` and pseudo-text. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- KinVault field-of-use neighbours (`*VAULT*` with family/genealogy goods): KINHEALTHVAULT, serial 99896201, live, non-final action, IC 42 cloud storage (Ansky LLC); VAULT HEIRS family (serials 99406102, 99609000, 99609087; IC 9/42 software for recording "personal stories, memories, family ancestry"; Phamily Property LLC); LIFEVAULT, serial 99826534, notice of allowance, IC 9 personal/family records app; LOCALVAULT, serial 50036498, pending IC 9 photo organising; FAMILYVAULT, serial 78862845, reg. 3652703, **dead**, IC 42 family-history database. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- **Kinsman**: 19 KINSMAN* records, none in IC 9 or 42 live. Live ones: KINSMAN reg. 5576155 (IC 3), 5470198 (IC 8), 4840919 (IC 44 barbering), all owned by Nemanja Vukanovic; reg. 6606024 (IC 5, supplements); reg. 4506653 (IC 33, spirits, Dorcol Distilling); KINSMAN & COMPANY reg. 7732903 (IC 18). Dead: CASES KINSMAN, IC 9 amp cases; KINSMAN (Heineken, beer). KINSMEN: reg. 6995395 **live IC 9** (musical sound recordings, Rey D. Ybarra); KINSMEN reg. 8473023 and KINSMEN JOURNAL reg. 6816136 (IC 16/41/25, Kinsmen Initiative). 0 hits for `"KINS MAN"`. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- **TrueRecord**: 0 for `TRUERECORD*`, `"TRU RECORD"` and pseudo-text. TRUE RECORD, serial 76059016, **dead** (abandoned), IC 9/35/42, GeoTrust Inc. (data authentication). TRUE RECORDS, serial 78141622, dead, IC 41 music. TRURECORD, serial 87012805, reg. 5357557, **dead** (cancelled Sec. 8), IC 9/35/38/39/41/42, Truphone Ltd. TRURECORDER reg. 4984427, dead, IC 9 (Dynabook). Live near-neighbours in other classes: TRUEREC reg. 4621487 (IC 44 agriculture), TRUERECON reg. 7000572 (IC 35 asset tracking). In genealogy, `TRUE*` returns only MY TRUE ROOTS, reg. 7009174, IC 45 genealogical research. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- Other KIN- marks in family history, live, so the prefix is crowded but open: KINSCAPE (reg. 5125871, 5581241, 5821973; IC 9/41/42/45, family stories); KINNECTAI, reg. 8568169, IC 9/45, genealogy social networking (UnSpoken Memories Inc.). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- The USPTO picture does not block any of the five for software (IC 9/42). KinVault's IC 7 registration is unrelated goods. KinVault would still sit among several live "*VAULT" family-records filings (VAULT HEIRS, LIFEVAULT, KINHEALTHVAULT), which makes it a weak, crowded mark even before the UK company.
- TrueRecord has no live mark, but its descriptive character ("true record") could draw a descriptiveness objection in IC 9/42 if you ever filed. That is my inference, not an examiner finding.
- These ratings are a screening judgment, not a clearance opinion.

### Gaps
- EUIPO, UKIPO and WIPO were not checked. This matters most for KinVault (Kinvault Ltd is a UK company and may hold a UK mark) and KinLog (UK company LOUIS-OLIVE LTD). UNVERIFIED.
- Common-law use and US state registrations were not covered.

## Existing products, companies and open-source projects

### Takeaway
KinVault and KinLog already name live family-oriented products, in exactly the family-records and care space. TrueRecord names at least three unrelated records or data products, two of them using AI. KinRepo has no product use. Kinsman has no genealogy or software product, but the word has heavy general use.

### Cited Findings
- **Kinvault** (kinvault.com, registered 2020-02-07 per whois): "Leave more than money. Leave understanding." Run by Kinvault Ltd, Bristol, UK. It is a secure home for wills, deeds, powers of attorney, financial details, funeral wishes, contacts and personal messages, with a bereavement team that releases information on death. Access is by invitation through advisers, banks or employers, with partner Kinherit. — [kinvault.com](https://kinvault.com)
- Kinherit (UK wills and trusts firm, Bristol) includes "the Kinvault" with every will and offers it white-labelled to IFAs. One listing puts a Will plus Kinvault at £250 incl. VAT (possibly out of date). — [Recruit UK podcast](https://recruitukltd.co.uk/podcast/introducing-the-kinvault-from-kinherit-solving-wealth-transfer-for-ifas/); [SortRefer](https://sortrefer.co.uk/latest-news/article/216/Our-new-Wills-supplier-Kinherit-is-now-live-on-our-SortRefer-portal); [Legal & General](https://www.legalandgeneral.com/adviser/mortgage-club/referralpro/partners/kinherit/)
- **KinVault Locklight**: an iOS password/secure vault app (Productivity). — [App Store](https://apps.apple.com/app/id6743123622)
- GitHub repo M-Nabeegh/kinvault: "KinVault: a family document vault for the Mac". MizopaRalte/kinvault is described as "Family Tree". — [GitHub API search](https://api.github.com/search/repositories?q=kinvault+in:name)
- **Kinlog (getkinlog.com, registered 2026-02-14)**: "organise care for an elderly parent, together". Shared medications, appointments, hospital letters and documents for families. "Ask Kinlog" answers questions about the family's records, cites its sources and changes data only after the user confirms. Pro costs £5.99/month. Run by LOUIS-OLIVE LTD (UK), data stored in the EU, on the App Store and Google Play. — [getkinlog.com](https://getkinlog.com)
- **Kinlog: Contacts & Entry Log**: an iOS relationship journal (contacts, interaction logs, follow-ups) by developer Lian Shao. — [App Store](https://apps.apple.com/app/id6761654628)
- **kinlog.app**: "Kinlog — The Movement Layer for Solana" (crypto). — page title fetched 2026-12-31 from https://kinlog.app
- kinlogs.com ("KinLogs", registered 2026-10-18) serves a page titled KinLogs. Its content was not inspected. — page title fetched 2026-12-31
- GitHub: user/org `kinlog` exists; repo `kinlog/visualgo` has 75 stars; aniketvarma/KinLog is a health-monitoring web app; JWHorner/KinLog is a Kindroid.ai chat-log extension. — [GitHub API search](https://api.github.com/search/repositories?q=kinlog+in:name)
- **True Record (truerecord.app)**: Salesforce duplicate detection and data quality with "semantic AI" matching, by Kanvas Systems (Toronto). Launched on Product Hunt. — [truerecord.app](https://truerecord.app); [Product Hunt](https://www.producthunt.com/posts/true-record)
- **TrueRecord (truerecord.pages.dev)**: "fully automated legal transcription", evidence-grade, processed in Australia. — [truerecord.pages.dev](https://truerecord.pages.dev/)
- **True Record (truerecord.org, registered 2026-08-06)**: pre-launch product for a dated life record to support Social Security disability claims, with family contributions and scoped sharing to lawyers. The page title reads "working name — trademark screening pending". — [truerecord.org](https://truerecord.org)
- GitHub repo SamirSaad786/truerecord: "a self-contained, privacy-first workplace grievance" record tool. — [GitHub API search](https://api.github.com/search/repositories?q=truerecord+in:name)
- **KinRepo**: web search found no product. The only hits were xCAT "kitrepo" and unrelated Kin results. kinrepo.net is a Japanese Kindle-deals blog titled "きんレポ". GitHub repos are only a Linux repo list and a student project. — [web search results incl. xCAT docs](https://xcat-docs.readthedocs.io/en/2.18.1/_sources/guides/admin-guides/references/man7/kitrepo.7.rst.txt); page title fetched 2026-12-31 from https://kinrepo.net
- **Kinsman**: web searches for "Kinsman genealogy app AI" and "Kinsman app software startup" found no product with that name. Results were other Kin- apps (Kindred, Kinnect, Kindro). — [search result example: Kinnect, TechCrunch](https://techcrunch.com/2024/05/29/kinnects-new-app-aims-to-help-families-record-and-store-generational-memories); [Kindro, Technical.ly](https://technical.ly/entrepreneurship/fargo-sisters-turn-story-into-chosen-family-app-kindro/)
- kinsman.app belongs to a person ("Ross Kinsman — kinsman.app"), so Kinsman is also a surname. — page title fetched 2026-12-31 from https://kinsman.app
- Family-vault neighbours in app stores: Kinship Vault; SecureKeep: Family Vault. — [Product Hunt, Kinship Vault](https://www.producthunt.com/p/kinship-vault/kinship-vault); [Google Play, SecureKeep](https://play.google.com/store/apps/details?id=app.securekeep)

### Inferences
- KinVault would collide head-on with a live UK digital-legacy company whose product is a family document vault. A genealogy archive that stores family records is close enough in goods and audience to confuse people. Treat it as blocked.
- KinLog's UK namesake is a family records app with an AI assistant that cites sources and asks before writing. That is conceptually close to this project's AI-peer, staged-writes model, which makes the overlap worse than the name alone suggests.
- TrueRecord shows the same pattern that sank Kinwright: an existing AI product in a records/legal field, plus a third party already screening the name.

### Gaps
- App Store and Play coverage came from web search, not a full store query. Smaller same-name apps may exist.
- I did not check whether Kinvault Ltd or LOUIS-OLIVE LTD hold UK or EU marks.

## Domains

### Takeaway
KinRepo has the best spread (7 of 9 TLDs free; .com is taken, possibly parked). KinLog has .org, .dev, .family, .ai, .io and .co. KinVault, Kinsman and TrueRecord are largely gone.

### Cited Findings (RDAP for gTLDs, whois for .ai/.io/.co; live lookups 2026-12-31)
- **kinlog**: .com registered (2014-09-06, placeholder page "This is My Front Page"); .app registered (Solana product); .net registered 2026-10-09 (no response); kinlogs.com registered 2026-10-18; getkinlog.com registered 2026-02-14 (UK care app). **AVAILABLE: kinlog.org, kinlog.dev, kinlog.family, kinlog.ai, kinlog.io, kinlog.co, kin-log.com.** — RDAP/whois
- **kinrepo**: .com registered 2026-06-17 (no HTTP response, likely parked or unused); .net registered (Japanese blog). **AVAILABLE: kinrepo.org, kinrepo.dev, kinrepo.app, kinrepo.family, kinrepo.ai, kinrepo.io, kinrepo.co.** — RDAP/whois
- **kinvault**: .com registered 2020 (live UK company); .org registered 2026-05-01 and .net 2026-04-30 (no response); .ai and .io both registered 2025-11-27 at GoDaddy (parking "/lander" redirect); .app registered. **AVAILABLE: kinvault.family, kinvault.dev, kinvault.co.** — RDAP/whois
- **kinsman**: .com registered 1996 (no response), .org 2000 (403), .dev (parked), .app (personal site), .family registered, .net registered, .ai registered 2025-06-08 (GoDaddy parking), .io registered 2018. **AVAILABLE: kinsman.co only.** — RDAP/whois
- **truerecord**: .com registered 2000 (GoDaddy parking "/lander"); .org registered 2026-08-06 (disability-records product); .app registered (Salesforce product); .ai registered 2026-03-04, .co 2026-05-05 and .io **2026-12-24**, all at NameCheap (no response; registered within the last 10 months, a sign of active interest). **AVAILABLE: truerecord.dev, truerecord.family, truerecord.net.** — RDAP/whois

### Inferences
- The three 2026 NameCheap registrations for truerecord (.ai, .co, .io) match the pre-launch truerecord.org's "working name". It is likely, though not verified, that one party is buying up the name.
- Registrations of .app, .dev and .family show the TLD's launch date in whois rather than the domain's, so those domains' own registration dates are unknown.

### Gaps
- Aftermarket prices and whether the parked .com domains are for sale were not checked.

## GitHub, npm, PyPI, Docker Hub

### Takeaway
The GitHub user/org name is taken for four of the five (only `truerecord` is free). A GitHub org would need a suffix such as `kinrepo-app` or `kinlog-hq`. npm is free for all but `kinsman`. PyPI is free for all five.

### Cited Findings
- GitHub users API: `kinlog` 200, `kinrepo` 200, `kinvault` 200, `kinsman` 200 (all taken); `truerecord` 404 (free). — [GitHub API](https://api.github.com/users/kinrepo)
- npm registry: `kinsman` exists (200); `kinlog`, `kinrepo`, `kinvault`, `truerecord` return 404 (free). — [npm registry](https://registry.npmjs.org/kinsman)
- PyPI: all five return 404 (free). — [PyPI JSON API](https://pypi.org/pypi/kinlog/json)
- Docker Hub: user `kinlog` and user `kinsman` exist (200); `kinrepo`, `kinvault`, `truerecord` returned 404 on the orgs and users endpoints (probably free). — [Docker Hub API](https://hub.docker.com/v2/users/kinlog/)
- GitHub repo counts by name: kinlog 22, kinrepo 2, kinvault 15, kinsman 77, truerecord 3. — [GitHub search API](https://api.github.com/search/repositories?q=kinsman+in:name)

### Inferences
- The container image is published to GHCR under the owner's account (`ghcr.io/joezilla/...`), so Docker Hub names matter little.

### Gaps
- I did not check whether the GitHub accounts that hold these names are active; some may be dormant.

## Search noise, spelling, meaning and fit

### Takeaway
KinRepo is unique in search but jargony. KinLog reads well but has app namesakes. KinVault is evocative but taken. Kinsman is a real, gendered dictionary word and a surname, so it is unsearchable. TrueRecord is a generic phrase that is hard to own and crowded by unrelated "true record" uses.

### Cited Findings
- "KinRepo" returned no product in web search, only near-misses (xCAT `kitrepo`, the Kin cryptocurrency, the KIN gene). — [xCAT docs](https://xcat-docs.readthedocs.io/en/2.18.1/_sources/guides/admin-guides/references/man7/kitrepo.7.rst.txt)
- "KinLog genealogy" surfaced Kith and Kin (open-source Windows genealogy) and flexpa's Kinbook ("agent-first, headless genealogy system"), an adjacent agent-first genealogy project worth knowing about. — [Kith and Kin, SourceForge](https://sourceforge.net/projects/kithandkin/); [flexpa/kinbook](https://github.com/flexpa/kinbook)
- Kinsman is also a surname (kinsman.app, "Ross Kinsman") and is used by businesses in barbering, spirits, beer and apparel (see US marks above). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- **Kinsman** means "a male blood relative", with "kinswoman" as the female counterpart, so it is gendered. For a family archive that covers every relative, that is a fit problem as well as a search problem. (Dictionary meaning from general knowledge, no source fetched.)
- **KinRepo** fits the git-backed data model exactly (the archive *is* a repository). But "repo" signals developer tooling to non-technical family members. It also contains "repo", which in US slang means repossession. That is a minor connotation, my inference.
- **KinLog** suggests a research log or a journal, which fits genealogy ("research log" is a standard genealogy practice). It is also easy to say and spell.
- **TrueRecord** fits the evidence and provenance ethos but is generic. Its spaced and unspaced forms look alike, which splits search results.
- Given the lesson from the earlier round, the ".ai/.io/.co + <name> AI/app" checks turned up AI products for KinLog (Ask Kinlog) and TrueRecord (Salesforce semantic AI, AI legal transcription), but not for KinRepo.

### Gaps
- Pronunciation and non-English connotations (beyond the Japanese "きんレポ" blog for kinrepo) were not researched.
