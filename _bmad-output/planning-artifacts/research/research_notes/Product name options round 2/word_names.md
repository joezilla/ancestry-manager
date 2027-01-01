# Word-name candidates: Legible, Cairn, Mimir, OpenLineage, LineageOS (round 2)

Method (run 2026-12-31): the same as `Product name conflicts and options/new_names_trademarks.md`. I sent POST requests with Elasticsearch `query_string` bodies to the USPTO tmsearch backend (`https://tmsearch.uspto.gov/prod-stage-v1-0-0/tmsearch`). Queries: exact word, spaced forms, wildcards (`LEGIBL*`, `CAIRN*`, `MIMIR*`, `OPENLINEAG*`), phonetic `wordmarkPseudoText:MIMIR`, sound-alikes (MIMER) and the cross-check `(CAIRN*|MIMIR*|LEGIBL*) AND goodsAndServices:genealog*`. I checked domains with RDAP (IANA bootstrap). RDAP 404 = available, 200 = registered. For .io/.co I used `whois` (timeout 15) and fetched page titles with curl. GitHub accounts: api.github.com/users. I also checked npm, PyPI and Docker Hub (v2 users/orgs) and ran web searches. **EUIPO/WIPO were not queried this round (EUIPO TMview refused automated requests last round). All EU/international statements are UNVERIFIED.** This is a screening, not a legal clearance opinion.

Citation convention: "USPTO tmsearch" = https://tmsearch.uspto.gov/search/search-information (API query 2026-12-31). Open any serial at `https://tsdr.uspto.gov/#caseNumber=<serial>&caseType=SERIAL_NO&searchType=statusSearch`. "RDAP/whois 2026-12-31" = my own lookups.

## Scorecard

### Takeaway
All five bare names are **blocked**. LineageOS and OpenLineage belong to well-known open-source projects, LineageOS with a registered US mark. MIMIR has two live registrations in IC 9/42 for software, one held by Grafana Labs. CAIRN has a live IC 9 app registration, several pending IC 42 SaaS filings, and an MIT-licensed **"Cairn" family-story and family-tree app (NovaNoir/cairn)** in the same niche. LEGIBLE has four live pending applications in IC 9/42. No variant gets any of them to "clear". "Legible Family" and "Mimir Family" have free domains and package names, but they keep the contested core word.

| Name | US TM (IC 9/42 and related) | Same-field / open-source conflict | Domains (.com .org .dev .app .family .ai .io .co) | GitHub / npm / PyPI / Docker Hub | Rating |
|---|---|---|---|---|---|
| **LineageOS** | LINEAGEOS reg. 6197805, LIVE, IC 9 mobile OS, **LineageOS LLC** | The best-known Android custom ROM (LineageOS/android repo, 4.8k stars) | .com/.org registered; .dev .app .family .ai .io .co free | all four taken except npm and PyPI | **blocked** |
| **OpenLineage** | no US mark (0 hits) | LF AI & Data graduated project; LF Projects holds the marks under its charter; OpenLineage/OpenLineage 2.8k stars; openlineage.io | .com .org .ai .io registered; .dev .app .family .co free | GitHub, npm and Docker Hub taken; PyPI bare name free (the project publishes `openlineage-python`, inference) | **blocked** |
| **Mimir** | MIMIR reg. 8263820 IC 9/42 **Grafana Labs**; MIMIR reg. 6410019 IC 9 **Anduril**; MIMIR reg. 7963229 IC 9/42 Mimir Media Tech AS; MIMER reg. 1606151 IC 9 database software | grafana/mimir 5.3k stars; several "Mimir" AI-agent memory projects, MCP servers among them | all 8 registered | all taken | **blocked** |
| **Cairn** | CAIRN reg. 4896200 IC 9 apps (FitClimb); CAIRN pending IC 42 ×3 (Forest Lane, Maver, Canyon Carvings: AI oversight); CAIRN USA pending IC 42 (families SaaS); CAIRN MEDITATION pending IC 9 | **NovaNoir/cairn: MIT "local-first" family-stories app with people, relationships and a family tree**; cairnfamily.com = a family-care coordination product; many AI-agent "Cairn" repos (7.9k-star oritera/Cairn; an MCP knowledge-graph Cairn) | all 8 registered | GitHub, npm and PyPI taken; Docker Hub `cairn` free | **blocked** |
| **Legible** | LEGIBLE pending IC 9/41 (Legible Media LLC, NY); LEGIBLE PLATFORM NOA IC 42; LEGIBLE HEALTH pending IC 42; LEGIBLE SYSTEMS pending IC 42 (source-code management) | legible.com ebook/audiobook company (Legible Media); Legible AI (policy SaaS, Des Moines) | all registered except **legible.family (free)** | all taken | **blocked (caution at best for a variant)** |

Best variants:

| Variant | Evidence | Reduces risk? | Rating |
|---|---|---|---|
| Legible Family (legiblefamily.com/.org/.app, legible.family) | "LEGIBLE FAMILY" 0 US hits; legiblefamily.com/.org/.app and legible.family all AVAILABLE; legible-family free on GitHub, npm, PyPI, Docker Hub | Partly. "Family" is descriptive, so the dominant word is still LEGIBLE, with four live pending software filings. None of them covers genealogy, and "legible" is close to descriptive (weak mark), which cuts both ways. | **caution** |
| Mimir Family (mimirfamily.com/.org/.app) | all three domains AVAILABLE; mimir-family free everywhere | No. MIMIR is a registered IC 9/42 software mark of Grafana Labs (with an active trademark policy) and of Anduril. Adding "Family" doesn't separate it. | **blocked** |
| Cairn Archive (cairnarchive.org/.dev/.app) | "CAIRN ARCHIVE" 0 US hits; cairnarchive.org/.dev/.app AVAILABLE, **cairnarchive.com registered ("Cairn Software")**; cairn-archive free everywhere | No. An open-source family-history app already uses "Cairn", and "Archive" is descriptive. | **blocked** |
| cairn.family / Cairn Family | cairn.family **registered** (blank page); cairnfamily.com registered (family-care app); cairnfamily.org/.app free | No. It is the same family space as cairnfamily.com and NovaNoir Cairn. | **blocked** |

### Cited Findings
- All trademark rows above: owner, serial, reg. no. and status as returned. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- Domain status as listed (RDAP 200/404; whois for .io/.co: legible.io NameCheap, legible.co GoDaddy, cairn.io GoDaddy, cairn.co Tucows, mimir.io GoDaddy, mimir.co Dynadot, openlineage.io 1API; openlineage.co, lineageos.io and lineageos.co not found). — RDAP/whois 2026-12-31
- Package and account status (HTTP 200 = taken): legible (GitHub, npm, PyPI, Docker org); cairn (GitHub, npm, PyPI; Docker 404); mimir (all); openlineage (GitHub, npm, Docker; PyPI 404); lineageos (GitHub, Docker; npm and PyPI 404); cairn-archive, mimir-family, legible-family (all 404). — api.github.com, registry.npmjs.org, pypi.org, hub.docker.com (2026-12-31)

### Inferences
- Nothing here beats the names already in play. The only one with a plausible path is "Legible Family", and it carries a weak, contested core word.

### Gaps
- EUIPO, WIPO and UK IPO not checked. Common-law use not checked beyond web search.

## LineageOS

### Takeaway
Blocked. There is a registered US mark for the same broad class (IC 9 software), and the project is famous.

### Cited Findings
- LINEAGEOS, serial 87714781, reg. 6197805, LIVE/REGISTERED, IC 9 "Mobile operating systems", owner LineageOS LLC (Washington). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- The project renamed from CyanogenMod because Cyanogen Inc. kept the Cyanogen name. — [Wikipedia: LineageOS](https://www.wikipedia.org/wiki/LineageOS); [Liliputing](https://liliputing.com/2017/02/cyanogen-inc-seems-rebranding-andrasta.html)
- LineageOS/android repo: 4,836 stars. — [GitHub API](https://api.github.com/repos/LineageOS/android)

### Inferences
- The project fought a trademark dispute to get its name and then registered it, so it will defend it. "Lineage" is also crowded in the US (307 LINEAGE hits: NC Corp games, Lineage Logistics, LINEAGE in IC 42 for Azimuth GRC compliance SaaS).

### Gaps
- I did not find a published LineageOS trademark-use policy. lineageos.org/legal appears to hold only a privacy policy.

## OpenLineage

### Takeaway
Blocked. There is no US registration, but it is an LF AI & Data graduated open standard, its marks are held by LF Projects, and its GitHub, npm, Docker and .io names are taken. It also means "data lineage" to every data engineer, which would poison search.

### Cited Findings
- 0 USPTO hits for OPENLINEAGE / "OPEN LINEAGE". — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- LF AI & Data lists OpenLineage as a graduated project (contributed by Datakin in 2021, graduated July 2023). — [LF AI & Data](https://lfai.foundation/projects/openlineage); [OpenLineage blog](https://openlineage.io/blog/joining-lfai)
- A charter copy says "LF Projects will hold title to all trade or service marks used by the Project". This is an unofficial export, not confirmed against the LF site. — [Charter (Google Doc export)](https://docs.google.com/document/d/11xo2cPtuYHmqRLnR-vt9ln4GToe0y60H/export?format=pdf)
- OpenLineage/OpenLineage: 2,844 stars, "An Open Standard for lineage metadata collection"; openlineage.io title "Home | OpenLineage". — [GitHub API](https://api.github.com/repos/OpenLineage/OpenLineage); curl 2026-12-31

### Inferences
- The Linux Foundation enforces project marks and may file at any time. Confusion is certain because both products are software about "lineage".

### Gaps
- No LF trademark-list entry was confirmed for OpenLineage.

## Mimir

### Takeaway
Blocked. It is registered in IC 9/42 by Grafana Labs and by Anduril, and also by Mimir Media Tech AS. The name is crowded among AI-agent memory tools.

### Cited Findings
- MIMIR, 97338417, reg. 8263820, LIVE, IC 9/42, Raintank, Inc. DBA Grafana Labs (time-series database software). MIMIR, 90256530, reg. 6410019, LIVE, IC 9, Anduril Industries. MIMIR, 79412773, reg. 7963229, LIVE, IC 9/42, Mimir Media Tech AS (Norway). MIMER, reg. 1606151, LIVE, IC 9 database software, Mimer Information Technology AB. ODIN MIMIR (IC 35) and THE MIMIR (IC 41) are also live. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- Grafana Labs' trademark policy lists Mimir among its marks and forbids registering them as trademarks, trade names or domain names without a license. Its list shows Mimir as ™, which is now outdated given reg. 8263820. — [Grafana trademark policy](https://grafana.com/trademark-policy/); [Trademark list](https://grafana.com/trademark-policy/trademark-list)
- grafana/mimir: 5,322 stars. The AI-agent memory projects orneryd/Mimir ("Memory bank… shared across sessions") and RyanWillie/mimir exist, plus a Mimir MCP server on glama.ai. mimir.app = "Mimir | Cloud media production and collaboration"; mimir.com = a Nordic menswear brand. — [GitHub API](https://api.github.com/repos/grafana/mimir); [orneryd Mimir](https://orneryd.github.io/Mimir); [RyanWillie/mimir](https://github.com/RyanWillie/mimir); [glama.ai](https://glama.ai/mcp/servers/ogfwq155lz)
- No "Mimir" genealogy product found. — web search "Mimir genealogy software"

### Inferences
- The AI-peer angle makes this worse. "Mimir" already means AI-agent memory in the MCP ecosystem. The archivist-bot idea (the user's "Avery"-style assistant name) would also collide.

### Gaps
- None material.

## Cairn

### Takeaway
Blocked, mainly by a **same-niche open-source product**: NovaNoir's "Cairn", an MIT, local-first app for family stories with people, relationships and a family-tree view. Crowded US filings and taken domains add to that.

### Cited Findings
- NovaNoir Cairn: local-first, open-source (MIT), v0.3.0, "preserving family stories, personal history, and cultural knowledge". It records people and relationships, has an interactive family tree, timeline, Markdown stories, and desktop/PWA/CLI versions. Repo github.com/NovaNoir/cairn. — [novanoir.github.io/cairn](https://novanoir.github.io/cairn/)
- CAIRN, 86312021, reg. 4896200, LIVE, IC 9 apps, FitClimb LLC (cairn.app = "Cairn Hiking and Safety Tracking"). CAIRN, 99945512, published, IC 42, Forest Lane Ventures. CAIRN, 50088704, publication review complete, IC 42, Maver Holdings. CAIRN, 50151323, non-final action, IC 42 AI model oversight, Canyon Carvings. CAIRN USA, 50060415, IC 42 SaaS for families with special-needs children. CAIRN MEDITATION, 50154556, approved, IC 9. CAIRN, 79380586, reg. 7504823, IC 9/41 video game, The Game Bakers. CAIRN, reg. 5720731, IC 35 marketing for the death-care industry. 87 CAIRN hits and 149 CAIRN* hits in total. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- cairnfamily.com title: "Cairn — everyone looking after them, on the same page". cairn.dev: "cairn | The easiest way to deploy your project". cairnarchive.com: "Cairn Software". cairn.family is registered with a blank page. — curl 2026-12-31
- GitHub: 3,095 repos named cairn, including oritera/Cairn (7,925 stars, AI search engine), cairn-dev/cairn (AI agent system), xcosmosbox/Cairn ("served to AI agents over MCP") and iBlinkQ/project-cairn (a Claude Code skill). — [GitHub search API](https://api.github.com/search/repositories?q=cairn+in:name&sort=stars)

### Inferences
- The brand would be shared with a same-purpose open-source app and with Claude and MCP tools, so the Claude plugin would be hard to find. A variant such as "Cairn Archive" does not fix this.

### Gaps
- Activity and traction of NovaNoir Cairn (stars, commits) not measured.

## Legible

### Takeaway
The bare name is blocked. Four live pending US applications cover IC 9/42, and established "Legible" brands hold every main domain. "Legible Family" is the only variant here rated **caution** rather than blocked: its domains and package names are free and no filing covers genealogy. "Legible" is also near-descriptive (weak, hard to own).

### Cited Findings
- LEGIBLE, 50252485, LIVE new application, IC 9/41, Legible Media LLC (NY). LEGIBLE PLATFORM, 99627721, notice of allowance, IC 42 ML SaaS. LEGIBLE HEALTH, 50296484, pending IC 42. LEGIBLE SYSTEMS, 99906450, non-final action, IC 42 source-code management and workflow governance. Dead: LEGIBLE (Audible, IC 9/41/42, abandoned), LEGIBLE (Haworth, cancelled), three Legible Media Inc. (Canada) filings abandoned. "LEGIBLE FAMILY": 0. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- Legible Media's iOS app "Legible" offers ebooks, audiobooks and a "LibrarianAi" feature. Legible AI (formerly UpVote, Des Moines, founded 2023) sells policy-tracking SaaS. — [App Store](https://apps.apple.com/vg/app/legible/id6459793921); [Dealroom](https://app.dealroom.co/companies/legible_ai)
- legible.com title "Legible.com". legible.org: "legible | Clarity for brands making a difference". legible.family and legiblefamily.com/.org/.app: AVAILABLE. — RDAP/curl 2026-12-31
- GitHub: 302 "legible" repos, top mxcl/LegibleError (187 stars). No dominant project. — [GitHub search API](https://api.github.com/search/repositories?q=legible+in:name&sort=stars)

### Inferences
- The closest conflicts are Legible Media, a reading and content brand near "archive" and "stories", and LEGIBLE SYSTEMS (software about source code and workflow, near git-based records). An examiner could cite them against "LEGIBLE FAMILY" in IC 9/42. The search noise is high because "legible" is an ordinary adjective.

### Gaps
- No search for "Legible genealogy" specifically; the USPTO genealogy cross-check was 0. EU marks for Legible Media unverified.
