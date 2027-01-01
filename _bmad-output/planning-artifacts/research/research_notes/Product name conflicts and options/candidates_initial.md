# Candidate names: Plaintree, Treeledger, Lineagekit, Stirpes, Kinarchive, Kinledger (checked 2026-12-31)

Method note: domain status comes from the RDAP helper (`rdap.mjs`), run 2026-12-31. GitHub, npm, PyPI and Docker Hub status come from their public APIs (HTTP 200 = taken, 404 = free). US trademark data comes from the USPTO tmsearch backend API (the same index the tmsearch.uspto.gov UI uses), searching exact, spaced and wildcard forms. **EUIPO TMview and WIPO Global Brand Database could not be queried** (TMview API returned non-JSON, WIPO needs a JS session), so everything said about EU and international marks is unverified. App Store data comes from the iTunes Search API. Google Play was not checked directly.

## Side-by-side scorecard

| | Plaintree | Treeledger | Lineagekit | Stirpes | Kinarchive | Kinledger |
|---|---|---|---|---|---|---|
| USPTO exact/near mark | PLAINTREE, cancelled (Sec. 8), Plaintree Systems, IC 9 | none | none | PER STIRPES, **live application, IC 42 SaaS** (estate-planning law) | none | none |
| Nearby marks (inference) | PLANETREE (live, IC 42, nonprofit) | many live LEDGER marks in IC 9/42 (Ledger SAS) | 119 live LINEAGE marks, several in IC 9/42 | see left | many KIN* marks | LEDGER (Ledger SAS), KIN crypto |
| EUIPO / WIPO | unverified | unverified | unverified | unverified | unverified | unverified |
| Same-name product | Plaintree Systems Inc. (Canadian listed company, owns plaintree.com) | Tree-Nation "Tree Ledger" registry (tree planting) | `lineagekit` Python genealogy library (PyPI + GitHub org) | none found as a product | **KinArchive: family document app for iPhone/iPad/Mac (live)** | **KinLedger web vault (kinledger.app) + 2 iOS apps named KinLedger** |
| .com | registered (Plaintree Systems) | registered (no site responded) | registered, **for sale** (parked lander) | registered (parked "/lander") | registered (KinArchive app) | registered (parked "/lander") |
| .org | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE | registered | registered |
| .dev | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE |
| .app | AVAILABLE | AVAILABLE | AVAILABLE | registered | AVAILABLE | registered (KinLedger in use) |
| .family | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE |
| github.com/name | taken (personal user) | free | taken (org: genealogy lib) | free | free | taken (empty user, created 2026-08) |
| npm | taken (tree utility) | free | free | free | free | free |
| PyPI | free | free | **taken (genealogy lib)** | free | free | free |
| Docker Hub | taken (user since 2022) | free | free | free | free | free |
| Search noise | Plaintree Systems; "Plant an App" | Tree-Nation ledger; tree-planting apps | DNA `lineage` lib | "per stirpes" legal pages (total) | Kin* family apps | Kin crypto; KinLocker |
| Spelling/say | easy; misheard "plane tree" | easy; long compound | easy; "kit" reads as SDK | hard: STUR-peez, unfamiliar | easy | easy |
| Overall (inference) | Medium risk, namespaces messy | **Cleanest** | Direct genealogy collision | Clean namespaces, legal/estate collision | **Blocked: direct conflict** | **Blocked: direct conflict** |

## Trademarks (USPTO; EUIPO and WIPO unverified)

### Takeaway
No live US mark is identical to Plaintree, Treeledger, Lineagekit, Kinarchive or Kinledger. The only live hit is a pending PER STIRPES application for IC 42 SaaS. The old PLAINTREE registration was cancelled. Rootline, the current name, has a live US registration in IC 9/42 owned by a Dutch company.

### Cited Findings
- PLAINTREE (serial 74236451): owner Plaintree Systems Inc. (Canada), IC 9 data transmission hardware and software, status "CANCELLED - SECTION 8" (dead). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information) (API query 2026-12-31); [Justia: Plaintree Systems trademarks](https://trademarks.justia.com/owners/plaintree-systems-inc-3136244)
- No USPTO records for TREELEDGER, "TREE LEDGER", LINEAGEKIT, "LINEAGE KIT", KINARCHIVE, "KIN ARCHIVE", KINARCHIV*, KINLEDGER or "KIN LEDGER". — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information) (API query 2026-12-31)
- PER STIRPES (serial 99942667): live, "NEW APPLICATION - RECORD INITIALIZED NOT ASSIGNED TO EXAMINER", owner American Brokerage Group, Inc. (Arizona), IC 42: SaaS for law-practice management in estate-planning law (client intake, document assembly, billing, and so on). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- PER STIRPES PASS IT ON (85060794): cancelled, IC 36, American Pension Services. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- PLANETREE (74626066): live, registered and renewed, IC 42, Program Planetree (California nonprofit). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- LEDGER: 177 live marks containing the word. Ledger SAS (France, crypto hardware wallets) holds many in IC 9/35/36/42 (LEDGER, LEDGER OS, LEDGER WALLET, LEDGER RECOVER, LEDGER MARKET). Others include LIVING LEDGER (IC 42) and FARMER'S LEDGER (IC 9/42). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- LINEAGE: 119 live marks containing the word. In IC 9/42 they include LINEAGE (Azimuth GRC, IC 42), LINEAGE (NCsoft game, IC 9/41), LINEAGE (Lineage Partners, IC 36/42), LINEAGE LINK (Lineage Logistics, IC 35/42) and MY LINEAGE (My Lineage, Inc., IC 42). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- KINSHIP: 53 live marks, mostly IC 41/45 (social services), plus KINSHIP CREATIVE and WE ARE KINSHIP in IC 42. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- Rootline, for reference: ROOTLINE (79394833) REGISTERED, Rootline B.V. (Netherlands), IC 9/35/36/42. ROOTLINE (50247926) pending, API Innovation Center (Missouri nonprofit), IC 42. ROOTLINE (50137454) pending, Rootline Press LLC (Texas), IC 16/41. Also ROOTLINE COFFEE (IC 30/35) and ROOTLINE BOTANICAL (IC 3). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- PER STIRPES in IC 42 sits in estate-planning SaaS, a field next to family records. Because it is pending and the goods differ, the risk is moderate rather than blocking, but it gives Stirpes a real overlap.
- A compound with LEDGER in IC 9/42 may draw attention from Ledger SAS, which enforces its brand actively (inference, not verified). The risk is higher for Kinledger, where "kin" also echoes the KIN crypto token.
- "Lineage" is crowded but weak as a mark, and LINEAGEKIT as a whole has no US conflict.
- The live Rootline B.V. registration in IC 9/42 is a stronger trademark obstacle for "Rootline" than anything found for Treeledger, Kinarchive or Kinledger.

### Gaps
- EUIPO (TMview) and WIPO Global Brand Database were not queried successfully. EU, UK and Madrid coverage of all six names is unverified. Check by hand at tmdn.org/tmview and branddb.wipo.int.
- The USPTO search covered word marks only (wordmark and pseudo-text fields). It was not a phonetic or design-code search and no attorney clearance was done.

## Existing products, companies and projects

### Takeaway
Kinarchive and Kinledger are taken by live family-record products, which is a direct conflict. Lineagekit is an existing Python genealogy library. Plaintree is a listed Canadian company name (hardware, not software). Treeledger and Stirpes have no same-name product in software or genealogy.

### Cited Findings
- KinArchive: "Secure family document management for Apple users". iPhone/iPad (iOS 17+) and Mac Catalyst, developer BE EASY ENTERPRISES LLC, tiers from Free to Professional ($19.99/mo), App Store id6756090229. Stores passports, insurance and birth certificates, with family sharing and emergency access. No genealogy features. — [kinarchive.com](https://www.kinarchive.com)
- KinLedger (kinledger.app): live web app, "Sign in to open your KinLedger vault. Your family operating record, handoff packet, crisis checklist, and trusted access settings", with sections for Assets, Bills, Documents, People and Emergency Packet. — [kinledger.app](https://kinledger.app) (fetched 2026-12-31)
- App Store: "KinLedger" (seller 小迪 彭, Finance, released 2026-04-27) and "Kinledger: Caregiver Log" (Igor Baturin, Lifestyle, released 2026-11-29). — [iTunes Search API](https://itunes.apple.com/search?term=kinledger&entity=software)
- Near name: KinLocker, a personal-finance app from FinLocker LLC. — [App Store](https://apps.apple.com/tn/app/kinlocker/id1627398239?l=ar)
- lineagekit: PyPI package "A python library with genealogy methods", v1.0.19. The GitHub org `lineagekit` (created 2024-02) has one repo with the same description, last pushed 2025-08-10. — [PyPI](https://pypi.org/project/lineagekit/); [GitHub](https://github.com/lineagekit)
- Also in this space: the `lineage` Python package for genetic genealogy and DNA file analysis. — [PyPI lineage](https://pypi.python.org/pypi/lineage); [GitHub apriha/lineage](https://GitHub.com/apriha/lineage)
- Plaintree Systems Inc.: Arnprior, Ontario; founded 1988; trades on CSE as NPT; electronics and specialty structures divisions; announced a wind-down of its Summit Aerospace USA subsidiary in July 2025; website plaintree.com. — [CSE listing](https://issuers.thecse.com/en/listings/technology/plaintree-systems-inc); [AccessNewswire](https://www.accessnewswire.com/newsroom/en/computers-technology-and-internet/plaintree-systems-inc.-announces-strategic-wind-down-of-u.s.-subs-1051990); [StockAnalysis](https://stockanalysis.com/quote/cse/NPT/company)
- No software or app called "Plaintree" was found. The nearest names are "Plant an App" and "Plainswork". — [Capterra: Plant an App](https://www.capterra.com/p/207065/Plant-an-App/); [Atlassian Marketplace: Plainswork](https://marketplace.atlassian.com/vendors/634689626/plainswork)
- "Tree Ledger" is Tree-Nation's registry that gives each planted tree a unique ID. "Leafledger" is a Shopify tree-planting app. No genealogy product uses the name. — [Tree-Nation KB](https://kb.tree-nation.com/knowledge/tree-ledger); [Shopify Leafledger](https://apps.shopify.com/leaf-ledger-tree-planting)
- No App Store apps match Plaintree, Treeledger, Lineagekit or Stirpes (results were unrelated). — [iTunes Search API](https://itunes.apple.com/search?term=stirpes&entity=software)
- No genealogy app or software called "Stirpes" was found. — web search 2026-12-31 (general genealogy app listings only, e.g. [Wikipedia: Genealogy software](https://wikipedia.com/wiki/Genealogy_program))
- Nearby "kin" family apps: KinPatch, Kinnect (2024 family memory app), Kin (UK private family network, $3.2M raised), and Kith + Kin's KinKeeper (discontinued May 2026). — [TechCrunch: Kinnect](https://techcrunch.com/2024/05/29/kinnects-new-app-aims-to-help-families-record-and-store-generational-memories); [KinKeeper discontinued](https://intercom.help/kithandkin/en/articles/13624059-kinkeeper-being-discontinued-effective-may-1-2026); [KinPatch](https://apps.apple.com/app/id938039548)

### Inferences
- KinArchive and KinLedger both serve families storing important records. They are close enough in function and audience to cause confusion and to bring a cease-and-desist if either files a mark. Drop both names.
- Lineagekit would collide with an active genealogy library on PyPI and GitHub. It is also hard to own, since the GitHub org name is taken.
- Plaintree conflicts with a corporate name in an unrelated field. The company is shrinking, but it still owns .com.

### Gaps
- Google Play was not searched directly. Product Hunt and Crunchbase were not checked, and no books were searched.
- Whether KinArchive or KinLedger has filed marks outside the US is unknown, because EUIPO and WIPO were unverified.

## Domains (RDAP, 2026-12-31)

### Takeaway
Every .com is registered. .dev and .family are free for all six names. Treeledger, Plaintree and Lineagekit have .org, .dev, .app and .family all free. LineageKit.com is openly for sale. Stirpes.com and kinledger.com redirect to a parking "/lander".

### Cited Findings
- RDAP results: plaintree .com registered, .org/.dev/.app/.family AVAILABLE. treeledger .com registered, rest AVAILABLE. lineagekit .com registered, rest AVAILABLE. stirpes .com and .app registered, .org/.dev/.family AVAILABLE. kinarchive .com and .org registered, .dev/.app/.family AVAILABLE. kinledger .com/.org/.app registered, .dev/.family AVAILABLE. — RDAP helper run 2026-12-31 (`rdap.mjs`, registry RDAP)
- lineagekit.com serves a page titled "LineageKit.com for sale" (aftermarket redirect). — [lineagekit.com](https://lineagekit.com) (fetched 2026-12-31)
- stirpes.com and kinledger.com serve only a JS redirect to "/lander", which is typical of parking pages. plaintree.com is the Plaintree Systems corporate site. kinarchive.com is the KinArchive app site. treeledger.com did not respond over HTTP. — direct HTTP fetch 2026-12-31

### Inferences
- For Treeledger, treeledger.dev or treeledger.org works as the docs domain, and .family fits the product. The .com would need a purchase or a look at its current owner (not checked).
- For Stirpes, the .com may be buyable from a parker (price not seen).

### Gaps
- No asking prices were visible for the parked .com names. Whois owners were not looked up.

## GitHub, npm, PyPI and Docker Hub

### Takeaway
Treeledger, Stirpes and Kinarchive are free on GitHub, npm, PyPI and Docker Hub. Plaintree is taken on GitHub, npm and Docker Hub. Lineagekit is taken on GitHub and PyPI. Kinledger is taken on GitHub by an empty account.

### Cited Findings
- github.com/plaintree: personal user account (created 2022-03, 13 repos, web-dev portfolio). — [GitHub API](https://api.github.com/users/plaintree)
- github.com/lineagekit: organization with the genealogy Python library. — [GitHub](https://github.com/lineagekit)
- github.com/kinledger: user created 2026-08-26 with 0 public repos. — [GitHub API](https://api.github.com/users/kinledger)
- github.com/treeledger, /stirpes and /kinarchive return 404 (free). — GitHub check 2026-12-31
- npm `plaintree`: "small class for work with trees", last modified 2022-05. The other five names are free on npm. — [npm registry](https://registry.npmjs.org/plaintree)
- Docker Hub `plaintree`: user since 2022-10-31. The other five are free as user and org. — [Docker Hub API](https://hub.docker.com/v2/users/plaintree/)
- PyPI: `lineagekit` is taken. The other five are free. — [PyPI](https://pypi.org/pypi/lineagekit/json)

### Inferences
- Treeledger, Stirpes and Kinarchive can all be claimed across GitHub, npm and Docker Hub today. Container images would live on GHCR under the repo owner anyway, so Docker Hub matters less.

### Gaps
- Whether GitHub would release the dormant `kinledger` or `plaintree` accounts was not explored.

## Search noise, pronunciation and fit

### Takeaway
"Stirpes" results are all "per stirpes" inheritance law. Treeledger results are tree-planting registries. Plaintree results mix a Canadian company with "plane tree". The Kin* names land among many family apps. For meaning, Stirpes fits best, but it is the hardest to spell and say.

### Cited Findings
- "Stirpes" in search returns only legal and dictionary pages: Merriam-Webster, Wikipedia, Cornell LII, Nolo and LegalZoom, all on "per stirpes". — [Wikipedia: Per stirpes](https://Www.Wikipedia.org/wiki/Per_stirpes); [Cornell LII](https://www.law.cornell.edu/wex/per_stirpes)
- Per stirpes means "by roots" or "by stock", pronounced /pɜːr ˈstɜːrpiːz/. It is an inheritance term in which a deceased beneficiary's share passes to that person's descendants. The first known English use is 1682. — [Wikipedia](https://Www.Wikipedia.org/wiki/Per_stirpes); [Merriam-Webster](https://www.merriam-webster.com/dictionary/per%20stirpes)
- Searching "Plaintree" as software brings up Plant an App, Plainswork and PlanStreet. Searching the company brings up Plaintree Systems. — [Capterra: Plant an App](https://www.capterra.com/p/207065/Plant-an-App/); [CSE](https://issuers.thecse.com/en/listings/technology/plaintree-systems-inc)
- "KinLedger" search noise: Kin cryptocurrency (Kin Foundation, Solana) and KinLocker. — [Solana: Kin](https://solana.com/ecosystem/kin); [KinLocker](https://apps.apple.com/tn/app/kinlocker/id1627398239?l=ar)

### Inferences
- Stirpes: the meaning ("by roots", descent) fits Rootline closely and sounds scholarly. But people will misspell it (stirps, stripes) and mispronounce it, and it carries estate-law associations and the PER STIRPES IC 42 filing.
- Treeledger: easy to say. "Ledger" suits an evidence log that tracks changes in git, but it also suggests finance or crypto and Ledger SAS.
- Plaintree: echoes "plain text" plus "family tree", which fits Markdown-first storage well. It is easily heard as "plane tree", and "plain" can read as basic or dull.
- Lineagekit: "kit" makes it sound like a developer SDK rather than a personal archive.
- Kinarchive and Kinledger describe the product well, but conflicts rule them out.
- Suggested ranking: 1) Treeledger (cleanest everywhere), 2) Stirpes (clean namespaces, but the .app and PER STIRPES filing need weighing), 3) Plaintree (good meaning, messy namespaces), then Lineagekit, with Kinarchive and Kinledger excluded.

### Gaps
- No native-speaker or user testing of pronunciation. No check of meanings in other languages.
