# New product-name candidates for the self-hosted genealogy archive (formerly "Rootline")

Checked 2026-12-31. Method:
- ~40 names brainstormed. The cheap screen was `dig +short NS` on .com/.org/.dev/.app, then page titles of the registered .com sites.
- 10 survivors. Their domains were checked through RDAP with the helper (`rdap.mjs`: 404 = AVAILABLE, 200 = registered). GitHub, npm and Docker Hub were checked through their public APIs (404 = free). Web searches looked for existing products.
- Names already vetted elsewhere were left out: Rootline, Plaintree, Treeledger, Lineagekit, Stirpes, Kinarchive, Kinledger.

**Important limitation:** I could not query the trademark registries.
- The USPTO tmsearch API refused scripted requests ("MethodNotAllowed").
- The Justia trademark index is behind a Cloudflare challenge (HTTP 403).
- EUIPO TMview and the WIPO Global Brand Database are JavaScript apps and were not reachable from here.

So every trademark statement below is **UNVERIFIED at the registries**. It rests only on web-index searches that returned no hits. Before adopting any name, search it by hand at USPTO tmsearch, TMview and WIPO GBD in classes 9, 42, 35, 41 and 45.

## Which candidates survive screening, and which were rejected?

### Takeaway
Of ~40 brainstormed names, 10 survive. The strongest are **Kinwright** (no product found; .org/.dev/.app/.family all available; every handle free) and **Kinvellum** (all five TLDs, including .com, available; every handle free). **Vellumtree** and **Rootdeed** also have all five TLDs free. Most short "kin-"/"root-" coinages have their .com registered, often parked for sale.

### Cited Findings
Survivor domain results (RDAP, 2026-12-31, run by me with `rdap.mjs`):

| Name | .com | .org | .dev | .app | .family |
|---|---|---|---|---|---|
| Kinwright | registered (parked) | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE |
| Kinvellum | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE |
| Vellumtree | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE |
| Rootdeed | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE |
| Kinscribe | registered (for sale, HugeDomains) | AVAILABLE | AVAILABLE | registered | AVAILABLE |
| Heirfile | registered (parked) | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE |
| Stemfile | registered (for sale, BrandBucket) | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE |
| Kinnote | registered (parked) | AVAILABLE | AVAILABLE | registered | AVAILABLE |
| Forebook | registered (placeholder page) | AVAILABLE | AVAILABLE | AVAILABLE | AVAILABLE |
| Rootward | registered (active business) | registered | AVAILABLE | AVAILABLE | registered |

Handles (public APIs, 2026-12-31; 404 = free):

| Name | GitHub user/org | npm package | Docker Hub namespace |
|---|---|---|---|
| Kinwright | free | free | free |
| Kinvellum | free | free | free |
| Vellumtree | free | free | free |
| Rootdeed | free | free | free |
| Kinscribe | free | free | free |
| Heirfile | free | free | free |
| Stemfile | free | free | free |
| Kinnote | free | free | free |
| Forebook | free | free | **taken** |
| Rootward | free | free | free |

What the registered .com sites serve (my own curl of each site on 2026-12-31):
- kinwright.com: a GoDaddy "/lander" parking redirect. whois shows it was created 2026-05-30 at GoDaddy. heirfile.com, kinnote.com, rootfile.com and lineleaf.com serve the same parking redirect.
- kinscribe.com redirects to a HugeDomains sale page. stemfile.com redirects to a BrandBucket sale page — [BrandBucket: StemFile.com is For Sale](https://www.brandbucket.com/names/stemfile).
- rootward.com belongs to an active Colorado company that sells regenerative grains, flours and beef — [Rootward](https://www.rootward.com/).

Rejected names, one line each:
- **Kinfile**: kinfile.com is a live product, "Your family's important information, organized and secure" (page title, own curl). A direct conflict in the family-records space.
- **Kinscroll**: kinscroll.com is live as "Kinscroll — a family register you keep yourself" (page title, own curl). A direct genealogy conflict.
- **Stemma**: an existing GPLv2 genealogy program called Stemma is listed on SourceForge — [SourceForge: Stemma](https://sourceforge.net/projects/stemma). .com/.org registered (DNS).
- **Rootscribe**: rootscribe.com is "RootScribe Developer Tools" (page title, own curl). A software brand in class 9/42.
- **Kinquire**: kinquire.com is a live book-summary service (page title, own curl).
- **Kintrail**: KinTrail is a hat and gear brand — [KinTrail](https://kintrail.com/). The GitHub user "kintrail" is taken.
- **Kinroll**: RDAP shows .com, .org, .dev and .app all registered; only .family is free.
- **Forebear / Forbear**: forebear .com/.org/.app registered (DNS). The GitHub user, npm package and Docker Hub namespace "forbear" are all taken (own API checks). Forebears is reportedly also an existing genealogy site (from memory, UNVERIFIED).
- **Lineal**: a generic dictionary word; .com/.org/.dev/.app all registered (DNS).
- **Tracery**: all four TLDs registered (DNS). It is also the name of a known generative-text library (from memory, UNVERIFIED).
- **Heirline, Kinpath, Kinwise, Kinvault, Kinloom, Rootbook, Kinmark, Kinfolio, Rootnote, Kinsfolk**: .com, .org and .app all registered (DNS). Crowded names.
- **Kinstack**: the GitHub user is taken and .com/.app are registered.
- **Lineleaf**: the GitHub user and Docker Hub namespace are taken and .com/.dev are registered.
- **Rootfile**: the GitHub user is taken. "Root file" is also a generic technical term, so search noise would be heavy.
- **Kinlog**: kinlog.com is a live site. A weak name anyway.
- **Rootledger**: too close to Treeledger, which is being vetted elsewhere.
- **Stirpline**: too close to Stirpes, which is being vetted elsewhere (all domains looked free on DNS).
- **Kinsmith, Branchbook, Kinwright-style variants such as Kinkeep/Kinkeeper**: kinkeep/kinkeeper .com are registered. KinKeeper is an existing family app — [Kith & Kin help: KinKeeper](https://intercom.help/kithandkin/en/articles/9027679-how-is-kinkeeper-different-from-kith-kin).
- **Heirloomer**: awkward to say. .com registered.
- **Kinprov, Kinannal, Rootannal, Kinparchment, Lineafile, Kinmarrow, Forebeary, Kinplain, Kinrune, Kinlinen, Kinfoliage, Kinbranch**: .com looked unregistered on DNS, but the names are too long, hard to spell or unpleasant. Not pursued.

### Inferences
- A short, evocative "kin-"/"root-" coinage with a clean .com is nearly gone. Kinvellum, Vellumtree and Rootdeed were the only reasonable survivors with .com free.
- If .com matters, choose from those three. If the docs site can live on .org or .dev, which suits an open-source project, Kinwright is the best name.

### Gaps
- The DNS screen only proves a domain is registered when it finds nameservers. It does not prove availability. Every AVAILABLE above comes from RDAP; the rejects that rely on DNS alone were not RDAP-checked.
- The GitHub repository-name search was rate-limited and gave partial results. "kinwright" returned 1 repository, which I did not inspect.

## What are the scorecards for the survivors (trademarks, existing products, domains, handles, noise, pronunciation, meaning)?

### Takeaway
Ranked: **1 Kinwright**, **2 Kinvellum**, **3 Vellumtree**, **4 Kinscribe**, **5 Heirfile**, **6 Stemfile**, **7 Kinnote**, **8 Rootdeed**, **9 Forebook**, **10 Rootward**. None showed an existing genealogy or knowledge-tool product in web search. Trademark status is unverified for all ten.

### Cited Findings
**1. Kinwright** (9 letters, 2 syllables, "KIN-rite")
- Meaning: "wright" means a maker or builder (as in wheelwright or playwright), so the name reads as "the one who builds the family record". It fits research rigor and a craft feel.
- Existing products: a web search for "Kinwright" app/software found nothing by that name. The nearest names are family-care apps (Kinwave, KinBridge, KinKeeper, KinPlanner) — [search results, e.g. Kinwave](https://apps.apple.com/us/app/kinwave/id6783972017), [KinBridge](https://apps.apple.com/app/id6790443566).
- Trademark: a web search for a "KINWRIGHT" trademark found no record. UNVERIFIED at USPTO, EUIPO and WIPO.
- Domains: .com is parked, registered 2026-05-30 at GoDaddy (whois, own check); it may be buyable. .org, .dev, .app and .family are AVAILABLE (RDAP).
- Handles: GitHub, npm and Docker Hub are all free.
- Risks: spelling. People may hear "Kinright" or "Kenwright", and Kenwright is a real surname.

**2. Kinvellum** (9 letters, 3 syllables, "kin-VEL-um")
- Meaning: vellum is calfskin parchment, the medium of durable historical records. The name says "family records built to last", which matches the plain-text and durability story.
- Existing products: web search found nothing named Kinvellum.
- Trademark: UNVERIFIED. The nearby mark "Vellum" belongs to a well-known Mac book-formatting app from 180g — [vellum.pub](https://vellum.pub/), [TechCrunch 2013](https://techcrunch.com/2013/12/11/pixar-veterans-launch-vellum-an-app-to-help-authors-craft-pixel-perfect-ebooks). With the "Kin" prefix and a genealogy use, confusion looks low to moderate (inference).
- Domains: .com, .org, .dev, .app and .family all AVAILABLE (RDAP).
- Handles: GitHub, npm and Docker Hub are all free.
- Risks: three syllables; some people may not know the word "vellum".

**3. Vellumtree** (10 letters, 3 syllables)
- Meaning: parchment plus family tree. Very clear to genealogists.
- Existing products: web search found no trademark or product named Vellumtree.
- Trademark: UNVERIFIED. "Vellum" comes first here, so it sits closer to the Vellum app (class 9 publishing software — [vellum.pub](https://vellum.pub/)) than Kinvellum does.
- Domains: all five TLDs AVAILABLE (RDAP).
- Handles: GitHub, npm and Docker Hub are all free.
- Risks: 10 letters is at the length limit. "-tree" is common in genealogy names (Family Tree Maker and others).

**4. Kinscribe** (9 letters, 2 syllables)
- Meaning: the family's scribe. It fits transcription, research and AI-assisted writing.
- Existing products: web search found nothing named Kinscribe.
- Trademark: UNVERIFIED.
- Domains: .com is for sale at HugeDomains (own curl of the redirect), so a premium price is likely. .app is registered. .org, .dev and .family are AVAILABLE (RDAP).
- Handles: GitHub, npm and Docker Hub are all free.
- Risks: "scribe" is used a lot in AI transcription products, so search noise is moderate (inference).

**5. Heirfile** (8 letters, 2 syllables, "AIR-file")
- Meaning: the file handed down, which fits "plain files that outlive apps".
- Existing products: web search found nothing named Heirfile. The nearest names are estate-planning apps such as HeirList and SmartHeritance — [HeirList](https://apps.apple.com/us/app/heirlist/id1517622593), [SmartHeritance](https://apps.apple.com/us/app/smartheritance/id6738647354).
- Trademark: UNVERIFIED.
- Domains: .com is parked. .org, .dev, .app and .family are AVAILABLE (RDAP).
- Handles: GitHub, npm and Docker Hub are all free.
- Risks: it reads as estate or inheritance planning more than genealogy. "Heir" and "air" sound the same.

**6. Stemfile** (8 letters, 2 syllables)
- Meaning: stemma (family tree) plus file, which says "plain-file family tree".
- Existing products: web search found no product. stemfile.com is listed for sale — [BrandBucket](https://www.brandbucket.com/names/stemfile).
- Trademark: UNVERIFIED.
- Domains: .com is for sale (BrandBucket). .org, .dev, .app and .family are AVAILABLE (RDAP).
- Handles: GitHub, npm and Docker Hub are all free.
- Risks: "stem" suggests STEM education or stem cells, and "stem files" means audio stems, so search noise is high (inference).

**7. Kinnote** (7 letters, 2 syllables)
- Meaning: notes about kin, which fits the Markdown-notes model.
- Existing products: web search found nothing named Kinnote. The nearest is Knote, a small startup of unclear status — [API Evangelist: Knote](https://providers.apievangelist.com/providers/knote/).
- Trademark: UNVERIFIED.
- Domains: .com is parked and .app is registered. .org, .dev and .family are AVAILABLE (RDAP).
- Handles: GitHub, npm and Docker Hub are all free.
- Risks: it sounds light and note-app-like, and undersells the archive and evidence side.

**8. Rootdeed** (8 letters, 2 syllables)
- Meaning: roots plus deed, as in a record or document (deeds are classic genealogy sources).
- Existing products: web search found nothing named Rootdeed.
- Trademark: UNVERIFIED.
- Domains: all five TLDs AVAILABLE (RDAP).
- Handles: GitHub, npm and Docker Hub are all free.
- Risks: it suggests property or land-title software. "Root deed" is not a natural phrase.

**9. Forebook** (8 letters, 2 syllables)
- Meaning: the book of forebears.
- Existing products: web search found no genealogy product named Forebook. forebook.com serves a placeholder page (own curl).
- Trademark: UNVERIFIED. It is one sound away from **Facebook**, a famous mark, so dilution or confusion objections are a real risk (inference).
- Domains: .org, .dev, .app and .family are AVAILABLE (RDAP). .com is registered.
- Handles: the Docker Hub namespace is taken; GitHub and npm are free.

**10. Rootward** (8 letters, 2 syllables)
- Meaning: toward one's roots. An evocative direction word.
- Existing products: an active Colorado food company already uses the name and holds the .com — [Rootward](https://www.rootward.com/).
- Trademark: UNVERIFIED. That company is in food classes (29/30/31), not 9 or 42, so direct conflict is low, but it owns the search results and the domain.
- Domains: .com, .org and .family are registered. .dev and .app are AVAILABLE (RDAP).
- Handles: GitHub, npm and Docker Hub are all free.

### Inferences
- **Top pick: Kinwright.** It has the best mix of meaning (builder of the family record), length, a clean namespace and no product found. Use kinwright.org or kinwright.dev for the docs site now and try to buy the parked .com.
- **Best if .com is required: Kinvellum.** Every checked domain and handle is free and it carries the durability message. Check the Vellum (180g) mark before committing.
- Heirfile and Stemfile both carry a "plain file" message but have meaning and noise problems. Forebook and Rootward are fallbacks only.

### Gaps
- No registry trademark data for any survivor (USPTO, EUIPO and WIPO were not reachable by script). This is the main open item before any decision.
- The App Store, Play Store and Product Hunt were not searched separately for each survivor. The general web searches returned App Store results but none matched the survivor names.
- I did not check the price or owner of the parked .com domains (kinwright, heirfile, kinnote) or the listed sale prices (kinscribe at HugeDomains, stemfile at BrandBucket).
- I did not check meanings or pronunciation in other languages (German, Dutch and Scandinavian users are likely for genealogy).
