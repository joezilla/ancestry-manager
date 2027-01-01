# Naming risk framework: judging product-name conflict risk and the cost of a rename (Rootline)

Scope note: informational research notes, not legal advice. US law is primary; EU notes are secondary. Current as of 2026-12-31. Situation: solo-maintained open-source self-hosted genealogy app "Rootline" (US maintainer). Conflicts found: rootline.app (early-stage hosted collaborative family-tree app, domain registered mid-2026) and rootline.com (unrelated payments company). Neither side is known to hold a registered mark. Planned launches under the name: docs website, Claude plugin, container image (GHCR).

## 1. US trademark basics for this situation (common law vs registration, free OSS as "use in commerce", likelihood of confusion, classes 9/42)

### Takeaway
In the US, rights come from first *use*, not from registration, and giving software away free over the internet has been held to be use in commerce (Planetary Motion v. Techsplosion). So the question "who has priority in ROOTLINE for genealogy software" comes down to who first publicly offered a genealogy product under the name. If rootline.app was publicly offering its app before Rootline's public release, it probably has the better common-law claim. Identical name plus closely related goods (genealogy software vs genealogy web app) is the textbook high-risk case under the DuPont factors. The payments company is a different market and a much lower legal risk.

### Cited Findings
**Priority and common law**
- In the US, the first party to actually use a mark generally gets the rights; registering an unused mark gets you nothing. Rights arise from use in commerce. — [Google Open Source casebook: Trademarks](https://opensource.google.com/docs/casebook/trademarks)
- US and Canada are first-to-use systems, unlike the first-to-file systems elsewhere (EU and most of the world). — [Shane Curcuru, "Practical trademark law for FOSS projects" (slides)](https://de.slideshare.net/shanecurcuru/practical-trademark-law-for-foss-projects)
- Common-law trademark rights typically extend only to the geographic area where the mark is used. — [TermsFeed: Open source trademarks](https://www.termsfeed.com/blog/open-source-trademark/)
- Open source licenses grant copyright and some patent rights but never a trademark license. Trademark rights come from trademark law, through registration or common-law use. — [TermsFeed](https://www.termsfeed.com/blog/open-source-trademark/); [Linux Foundation: Open source communities and trademarks](https://www.linuxfoundation.org/blog/blog/open-source-communities-and-trademarks-a-reprise)

**Free / open source distribution counts as use in commerce**
- *Planetary Motion, Inc. v. Techsplosion, Inc.*, 261 F.3d 1188 (11th Cir. 2001): the developer's free internet distribution of the "Coolmail" software (under GNU GPL) counted as enough use in commerce to establish ownership of the unregistered mark. Distribution plus public promotion created a public association between the mark and the software's source. The court affirmed priority, likelihood of confusion and the injunction. — [11th Cir. opinion PDF](https://media.ca11.uscourts.gov/opinions/pub/files/200010872.OPN.pdf); [FindLaw](https://caselaw.findlaw.com/us-11th-circuit/1481575.html); [Casemine commentary](https://www.casemine.com/commentary/us/eleventh-circuit-reinforces-%27use-in-commerce%27-standard-for-unregistered-trademarks-in-internet-software-distribution/view)
- Practitioner view: "commerce does include products licensed for free, like open source software." — [Curcuru slides](https://de.slideshare.net/shanecurcuru/practical-trademark-law-for-foss-projects)
- The same case also shows confusion in the real world: users signed up for one party's service thinking it was the other's. — [FindLaw](https://caselaw.findlaw.com/us-11th-circuit/1481575.html)
- Risk for owners: letting others use a mark without adequate control can be "naked licensing" and lead to abandonment (*FreecycleSunnyvale v. The Freecycle Network*, 9th Cir.). — [Google Open Source casebook](https://opensource.google.com/docs/casebook/trademarks)

**Registration: what it adds**
- Filing any Principal Register application, including an intent-to-use (Section 1(b)) application, counts as constructive use and gives nationwide priority from the filing date, *if* the application matures into a registration. That priority is subject to the rights of prior users and earlier filers. — [TMEP 201.02 via BitLaw](https://www.bitlaw.com/source/tmep/201-02.html); [Aaron Hall: constructive use doctrine](https://aaronhall.com/trademark-constructive-use-doctrine/); [USPTO: intent-to-use applications](https://www.uspto.gov/trademarks/apply/intent-use-itu-applications)
- An ITU application that never registers never vests the constructive-use date. — [Aaron Hall](https://aaronhall.com/trademark-constructive-use-doctrine/)

**Likelihood of confusion (DuPont factors)**
- Section 2(d) refusals and disputes are decided under the *In re E.I. du Pont* factors. In every case the two key factors are (1) how similar the marks are and (2) how related the goods or services are. Only the factors with evidence in the record are weighed. — [Federal Circuit opinion via FindLaw](https://caselaw.findlaw.com/court/us-federal-circuit/2132714.html); [TTAB decision example](https://ttabvue.uspto.gov/ttabvue/ttabvue-98391360-EXA-10.pdf)
- The goods do not have to be identical or competitive. It is enough that they are "related in some manner" or marketed in ways that could make people think they come from the same source. Overlapping software identifications weigh toward confusion. — [FindLaw, Fed. Cir.](https://caselaw.findlaw.com/court/us-federal-circuit/2132714.html); [TTAB example](https://ttabvue.uspto.gov/ttabvue/ttabvue-88463841-EXA-12.pdf)
- The TTAB has found goods "intrinsically related" where one party's goods could contain the other's software for the same purpose. — [TTAB decision](https://ttabvue.uspto.gov/ttabvue/ttabvue-98290246-EXA-10.pdf)

**Classes 9 vs 42**
- Delivery method decides the class: downloadable or recorded software goes in Class 9 (goods). Providing online non-downloadable software (SaaS) is a Class 42 service. Many products that offer both need both classes, and each class is a separate fee. — [Fish & Richardson: "To download or not to download"](https://www.fr.com/news-insights/articles/to-download-or-not-to-download-that-is-the-question-when-registering-software-trademarks/); [Trademark Factory: SaaS classes 9 vs 42](https://trademarkfactory.com/blog/saas-trademark-classes-class-9-vs-class-42/)
- A Class 9 website specimen must link the mark to the software and give a way to download or buy it. — [Trademark Engine: How to trademark a SaaS product](https://www.trademarkengine.com/blog/how-to-trademark-a-saas-product/)

### Inferences
- **Rootline vs rootline.app is the high-risk pairing.** The marks are identical (factor 1 at its maximum), and the goods are both genealogy / family-tree software, one self-hosted and downloadable (Class 9, plus Class 42 if a hosted offering ever exists), the other hosted (Class 42). Courts and the TTAB treat software with overlapping functions as related even across the 9/42 line. The customers are also the same: hobby genealogists.
- **Priority is the decisive unknown.** This project's public repository went public around 2026-12-28 (per project memory). rootline.app's domain was registered mid-2026. If rootline.app publicly offered its app (a landing page with sign-up or beta access) before Rootline's first public release, rootline.app likely holds prior common-law rights in the name for genealogy software. Domain registration alone is not use in commerce; a live product offering is. Private development use and a private repo probably do not count for Rootline either. It is worth finding out when rootline.app first went live (Wayback Machine snapshots, product announcements, app store listings).
- **rootline.com (payments) is a low legal risk.** Payments and genealogy software are unrelated goods, so confusion is unlikely. The costs are practical instead: search results, the .com domain and email deliverability. It matters only if that company holds a registered mark with broad Class 9/42 software identifications. Check USPTO (and EUIPO, if it is European) for "ROOTLINE".
- **Either party can file an ITU application at any time.** If rootline.app files first and registers, it gets nationwide constructive priority from its filing date. Rootline would then keep rights only in whatever prior use it can prove, and a solo OSS project with a fresh public repo has very little of that. This asymmetry argues for deciding early.
- Enforcement realism: an early-stage startup is more likely to send a cease-and-desist or file an opposition than to sue. But a C&D after launch still forces the rename, at its most expensive moment.

### Gaps
- The USPTO and EUIPO databases were not checked for existing "ROOTLINE" filings (the companion "available names" research may cover this). This is the single most important missing fact.
- rootline.app's first date of public commercial use is unknown.
- The full 13-factor DuPont list (TMEP 1207.01) was not fetched verbatim; only the two core factors and the relatedness standard are sourced above.
- Whether the *Planetary Motion* reasoning is followed in every circuit was not verified; it is the leading appellate case cited for free-software use in commerce.

## 2. Cost and process of registering (USPTO 2025-2026, EUIPO) and whether OSS projects register marks

### Takeaway
A US filing for one class costs $350 in government fees (plus up to $200 for free-form IDs and $100 for missing information), $150 more per class to prove use if filed on intent-to-use, and $325 per class at each maintenance filing. An EU trade mark costs €850 online for one class. Well-known self-hosted projects (Nextcloud, Jellyfin, Home Assistant / ESPHome, Mozilla) do register their names, usually through a company or foundation, and publish a brand policy. Registration is common once a project has users, rarely before.

### Cited Findings
**USPTO fees (in effect since January 18, 2025)**
- Base application (Sections 1 and 44): **$350 per class**. This replaced the old TEAS Plus/Standard split. — [USPTO: Summary of 2025 trademark fee changes](https://www.uspto.gov/trademarks/fees-payment-information/summary-2025-trademark-fee-changes)
- Surcharges: insufficient information at filing $100/class; free-form goods/services text instead of the ID Manual $200/class; each extra 1,000 characters of free-form text $200/class. — [USPTO summary](https://www.uspto.gov/trademarks/fees-payment-information/summary-2025-trademark-fee-changes)
- Statement of Use / Amendment to Allege Use (needed for intent-to-use filings): $150/class. Section 8 declaration $325/class; Section 9 renewal $325/class. — [USPTO summary](https://www.uspto.gov/trademarks/fees-payment-information/summary-2025-trademark-fee-changes)
- Effective date conflict: the USPTO page gives January 18, 2025 for USPTO fees and February 18, 2025 for fees paid through WIPO. Some law-firm pages cite only one date. — [USPTO summary](https://www.uspto.gov/trademarks/fees-payment-information/summary-2025-trademark-fee-changes); [Fish & Richardson](https://www.fr.com/news-insights/articles/new-uspto-trademark-fees-go-into-effect-january-18-2025/)
- Madrid (Section 66(a)) designations rose from $500 to $600 per class. — [USPTO fee info](https://www.uspto.gov/trademarks/trademark-fee-information)

**EUIPO**
- EU trade mark, online, one class: €850; second class +€50; third and later classes +€150 each (e.g. 3 classes = €1,050). Paper filing €1,000. Sources are secondary (national offices, firms), not the EUIPO fee page itself. — [Austrian Patent Office: EU trademark](https://www.patentamt.at/en/trademarks/apply-for-trademarks/international-trademark/eu-trademark); [Finnish PRH](https://prh.fi/en/trademarks/How_to_apply/how_to_apply_for_a_trademark_abroad/eu_trademarks.html); [TramaTM](https://www.tramatm.com/en/trademark-questions-and-answers/cost-of-trademark-registration/i-want-to-register-an-eu-trademark-in-one-class-how-much-would-that-cost)
- The EU is first-to-file. An unregistered US common-law user has little protection there against someone who registers first. — [Curcuru slides](https://de.slideshare.net/shanecurcuru/practical-trademark-law-for-foss-projects)

**Professional fees**
- An attorney-run comprehensive clearance plus filing typically totals about $1,500 to $5,000. One firm quotes about $800 for an in-house comprehensive search with attorney review. Cheap knockout screens are available from services like Trademarkia and LegalZoom. These figures come from vendors and are rough. — [UpCounsel](https://upcounsel.com/trademark-clearance-search); [Gerben Law](https://www.gerbenlaw.com/?p=1450); [Nolo](https://www.nolo.com/legal-encyclopedia/should-i-hire-a-pro-to-do-my-trademark-search.html)

**Do OSS / self-hosted projects register?**
- **Nextcloud**: name and logo are registered trademarks of Nextcloud GmbH (Germany and/or other countries). Third-party apps may not use "Nextcloud" in their names. — [Nextcloud trademarks](https://nextcloud.com/trademarks/)
- **Jellyfin**: name and primary logo are trademarks in Canada, the US, the EU and China, held by Jellyfin, Inc. (Ontario non-profit). Third parties may only use the name as a compatibility affix ("Awesome Client for Jellyfin"). — [Jellyfin branding](https://jellyfin.org/docs/project/branding)
- **Home Assistant / Open Home Foundation**: the foundation owns Home Assistant, ESPHome and others. Aggregators report 11 US filings (4 registered, 6 pending, 1 abandoned), including ESPHOME (filed 2021) and a pending HOME ASSISTANT application (serial 79432098, filed 2025-06-02). Aggregator data may lag USPTO. — [Justia trademarks: Open Home Foundation](https://trademarks.justia.com/owners/open-home-foundation-6100974); [Gleanmark: HOME ASSISTANT](https://gleanmark.com/trademark/uspto-79432098); [Open Home Foundation](https://openhomefoundation.org/about)
- **Mozilla**: after two forced renames, Mozilla started registering "Firefox" with the USPTO in December 2003, before the February 2004 rename announcement, "to avoid further renames". — [Wikipedia: Firefox early version history](https://www.wikipedia.org/wiki/Firefox_1); [Mozilla Firefox Brand Name FAQ](https://www-archive.mozilla.org/projects/firefox/firefox-name-faq.html)
- Navidrome (self-hosted music server) publishes name and logo guidelines. — [Navidrome brand](https://www.navidrome.org/brand/)

### Inferences
- For Rootline, a US filing in Class 9 (downloadable genealogy software), plus Class 42 only if a hosted service is planned, would cost $350 to $700 in government fees, plus $150/class later if filed as intent-to-use. That is small next to a post-launch rename. But filing does **not** beat an earlier user: if rootline.app used the name first, it could oppose or cancel the registration.
- The pattern among the reference projects is that a legal entity (GmbH, non-profit, foundation) registers the mark after the project gains traction. A solo maintainer can file in their own name.
- Filing is most valuable when the name is clearly available. If clearance shows a conflict, the filing money is better spent on the new name.

### Gaps
- No sources found for Gramps, webtrees or Immich trademark status (searches returned nothing relevant). The companion research should check USPTO/EUIPO directly for GRAMPS and WEBTREES.
- The EUIPO's own fee page was not fetched (secondary sources agree on €850).
- No source found on the typical time to registration (commonly about 12 or more months at the USPTO; unverified).

## 3. Case studies: OSS and small projects renamed over name conflicts

### Takeaway
Renames usually come from a senior user in a related field (Phoenix Technologies, the Firebird database project, the UK government, Comodo vs Let's Encrypt) and tend to happen early. Mozilla's browser was renamed twice in a year before it settled on a name it checked and registered. Small projects choose to rename instead of fighting because a dispute is "expensive and painful in either direction". The lesson: clear the name before launch, then register it.

### Cited Findings
- **Phoenix → Firebird → Firefox (2003-2004)**: "Phoenix" was dropped over a trademark conflict with BIOS maker Phoenix Technologies (which also had a BIOS-based browser). "Firebird" collided with the open-source Firebird database. Mozilla said it did not believe this infringed but renamed to respond to developer concerns. Firefox was announced on February 9, 2004. Mozilla then found a UK company held rights to "Firefox", and it took months to reach an agreement to use the name in the UK. — [Mozilla press release 2004-02-09](https://www.mozilla.org/press/mozilla-2004-02-09.html); [Mozilla Firefox name FAQ](https://www-archive.mozilla.org/projects/firefox/firefox-name-faq.html); [Wikipedia: Firefox early history](https://www.wikipedia.org/wiki/Firefox_1); [Neowin: Mozilla holds fire in naming fight](https://www.neowin.net/news/mozilla-holds-fire-in-naming-fight/)
  - Lesson: a conflict with a *non-commercial OSS project in another software category* (a database) was still enough to force a rename under community pressure.
- **Firefox → Iceweasel in Debian (2006-2016)**: Mozilla's trademark policy required the official (then non-free) logo and limited patched builds. Mozilla revoked its earlier permission for Debian to use the name, so Debian shipped "Iceweasel" from 2006 (migrated January 2007). The rename was reversed in 2016 once the logo licensing, trademark terms and patch policies were resolved. — [Wikipedia: Debian–Mozilla trademark dispute](https://en.wikipedia.org/wiki/Debian%E2%80%93Mozilla_trademark_dispute); [LWN 2016](https://lwn.net/Articles/676234/); [PCWorld](https://www.pcworld.com/article/3036509/iceweasel-will-be-renamed-firefox-as-relations-between-debian-and-mozilla-thaw.html)
  - Lesson: the rename took ten years to undo. Downstream packagers and users carried two names the whole time.
- **Evolve OS (Linux distro, 2015)**: renamed over a possible conflict with a UK government trademark. The developers said: "Clearly this is going to be an expensive and painful road in either direction, so we shall go with a rename." — [Softpedia](https://news.softpedia.com/news/Evolve-OS-Forced-to-Change-Name-Because-of-Stupid-Trademark-Held-by-UK-Government-477382.shtml)
  - Lesson: a small project treats even a winnable dispute as unaffordable and renames.
- **letsencrypt.sh → Dehydrated (2016)**: after Let's Encrypt won its trademark fight with Comodo, the popular community client had to rename so it would not use the now-protected name. — [The Register](https://www.theregister.com/2016/09/18/letsencrypt_trademark_clash)
  - Lesson: using another project's name inside your own name is risky even for friendly tooling.
- **openSUSE**: SUSE asked the openSUSE community project to rebrand, and commentators noted the burden it would put on the project. — [Forrester](https://www.forrester.com/blogs/open-source-doesnt-mean-a-trademark-free-for-all)
- **NATS / CNCF vs Synadia (2025)**: the CNCF petitioned the USPTO over Synadia's claims to the NATS mark and domain. It shows that who owns the mark can be contested even inside foundations. — [The Register](https://www.theregister.com/2025/04/28/cncf_synadia_nats_dispute/); [The New Stack](https://thenewstack.io/synadia-attempts-to-reclaim-nats-back-from-cncf/)
- **GNOME vs Groupon (2014)**: Groupon filed for "GNOME" for a tablet POS product. The small non-profit raised money and prevailed. An OSS project with prior use *and* community support can win, but it had to crowdfund the legal fight. — [Nonprofit Quarterly](https://nonprofitquarterly.org/small-open-source-nonprofit-defeats-groupon-in-trademark-fight/); [Computerworld](https://www.computerworld.com/article/1613792/gnome-foundation-charges-groupon-with-trademark-hijacking-pleads-for-help.html)
- **ownCloud → Nextcloud (2016)**: a fork by the founder and core contributors. The new name was needed because ownCloud Inc. held the brand. No official statement says trademark was the *reason* for the fork, but the fork could not keep the name. — [Wikipedia: Nextcloud](https://en.wikipedia.org/wiki/Nextcloud); [Karlitschek blog](https://karlitschek.de/2016/06/nextcloud/)

### Inferences
- The closest analogy to Rootline is Firebird vs the Firebird database: two non-aggressive parties, one name. The project that arrived later and wanted community goodwill renamed. Here the hosted rootline.app is the same category (genealogy), which makes the overlap stronger than Mozilla's was.
- No case found involves a trademark *registration* that the renaming project could have used to win. In most cases the renaming side simply had not cleared the name. Mozilla's takeaway, clear and register, is the usual lesson.

### Gaps
- No genealogy-specific rename case found (searches did not target it deeply). Gramps and webtrees have kept their names; webtrees began as a fork of PhpGedView, but no source on naming disputes was found.
- Rename costs are almost never stated in money; the sources describe them qualitatively.
- Gitea/Forgejo, Bun and Ghost were not researched (Forgejo was a fork over governance after Gitea Ltd took control, not a trademark-forced rename; no source was fetched to confirm).

## 4. Practical costs of renaming a GitHub project after launch

### Takeaway
GitHub redirects web URLs and git operations after a repo rename, but **not** GitHub Pages project URLs, **not** `uses:` references to Actions, and (per Ente's first-hand report) **not** GHCR image paths. Every user's `docker-compose`/Unraid template pointing at `ghcr.io/<owner>/<old-name>` breaks or stops getting updates. Docs links, SEO, plugin marketplace listings and config keys are the other big costs. All of them grow with each launched surface: the docs site, the Claude plugin and the container image planned here.

### Cited Findings
- After a repository rename, "all existing information, with the exception of project site URLs, is automatically redirected": issues, wikis, stars, followers. `git clone`/`fetch`/`push` to the old URL keep working. — [GitHub Docs: Renaming a repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository)
- Not redirected: GitHub Pages project site URLs (GitHub recommends a custom domain so a rename does not change the URL). Actions: "GitHub will not redirect calls to an action hosted by a renamed repository", so workflows fail with "repository not found". — [GitHub Docs](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository)
- Creating a new repo with the old name breaks the redirects. — [GitHub Docs](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository)
- **GHCR does not redirect**: after Ente renamed its GitHub org from `ente-io` to `ente`, web links redirected but "the GitHub Container Registry (GHCR) … does not redirect renamed paths, so our prebuilt images have moved". Users had to change `ghcr.io/ente-io/server` to `ghcr.io/ente/server`. — [Ente self-hosting troubleshooting](https://ente.com/help/self-hosting/troubleshooting/ghcr)
- GitHub's own docs do not describe GHCR behavior after a rename; the evidence is one project's report. — [GitHub Docs: Working with the Container registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-docker-registry)
- Registry moves generally need a published migration guide and a period of dual publishing (e.g. NVIDIA OpenShell, Tekton). — [NVIDIA OpenShell registry move](https://docs.nvidia.com/openshell/upgrade/registry-move); [Tekton: migration to GHCR](https://tekton.dev/blog/2025/04/03/migration-to-github-container-registry/)

### Inferences (specific to this project)
- **Current state is cheap to change.** The repo is `joezilla/ancestry-manager` and the image is `ghcr.io/joezilla/ancestry-manager`. "Rootline" is only the UI name so far (story 33.0 plans to rename the public surface to Rootline). **Before** 33.0, the Docs site (Epic 34), the Claude plugin (Epic 33) and any new image name ship, a rename costs strings, a logo and a domain. After they ship, it adds: every Unraid/compose user's image path (no GHCR redirect, so publish to both names for a transition period), plugin marketplace identity, docs domain and backlinks, search ranking, and config/env names.
- Mitigations that keep a future rename cheap, whatever the decision: (a) put the docs on a custom domain (Pages project URLs are not redirected); (b) keep the image/repo name generic or separate from the brand for now; (c) avoid baking the brand into config keys, env vars (`ANCESTRY_*` is already brand-neutral), MCP server IDs or file formats; (d) keep the ability to dual-publish the image under two names.
- SEO: launching a docs site under a name a same-category competitor also uses means competing with it in search from day one ("rootline genealogy"). The payments company will likely dominate plain "rootline" queries.

### Gaps
- No quantitative data found on SEO traffic loss after OSS renames.
- GHCR redirect behavior is sourced from one project's report, not GitHub docs. A quick test (rename a scratch repo and pull the old path) would confirm it.
- The Claude plugin marketplace's rename/redirect behavior was not researched.

## 5. Lightweight clearance checklist for a solo maintainer; when a lawyer is worth it

### Takeaway
Do a free knockout search yourself (USPTO, EUIPO/TMview, web, GitHub, package registries, app stores, domains). Drop any name with an identical or near-identical mark in software or genealogy. Pay for an attorney search (about $800 to $5,000) only for the finalist, or if you receive a demand letter.

### Cited Findings
- A knockout search surveys trademark registrations and public records for identical marks. A comprehensive search adds federal and state records, common-law marketplace research and legal evaluation. — [UpCounsel](https://upcounsel.com/trademark-clearance-search); [Mekip Law](https://www.mekiplaw.com/trademark-clearance-search/)
- USPTO minimum advice: check its database and the Trademark Official Gazette for federal applications and registrations, and search the internet for common-law use. — [USPTO: Comprehensive clearance search](https://www.uspto.gov/trademarks/search/comprehensive-clearance-search-similar-trademarks)
- Recommended order: knockout early in naming, full clearance once the list is narrowed. Agencies often do knockouts; IP attorneys usually do comprehensive searches. — [Nolo](https://www.nolo.com/legal-encyclopedia/should-i-hire-a-pro-to-do-my-trademark-search.html); [Buzzsprout, "Naming in an AI Age"](https://www.buzzsprout.com/2197629/episodes/17823098-trademark-what-s-the-difference-between-a-knockout-search-and-a-clearance-search)
- A cheap search, or none, "can literally cost a business hundreds of thousands of dollars down the line" (vendor claim). A name available for state registration can still conflict with a federal mark. — [Harris Sliwoski](https://harris-sliwoski.com/?p=140537); [FindLaw](https://www.findlaw.com/legalblogs/small-business/small-businesses-should-be-proactive-on-trademarks/)
- Providers use "knockout" and "comprehensive" inconsistently, so compare the deliverables. — [Nolo](https://www.nolo.com/legal-encyclopedia/should-i-hire-a-pro-to-do-my-trademark-search.html)

### Inferences: suggested checklist and decision rule
1. **USPTO Trademark Search** (tmsearch.uspto.gov): exact name and phonetic variants in Classes 9, 42, 45 and 41; read the goods identifications.
2. **EUIPO eSearch / TMview** (covers EU and many national offices) for the same.
3. **Web and app stores**: "<name> genealogy", "<name> family tree", "<name> app"; Apple App Store and Google Play.
4. **Developer namespaces**: GitHub orgs/repos, npm, Docker Hub/GHCR, PyPI, the Claude plugin marketplace, and the domains you want (.com/.app/.org/.dev).
5. **Genealogy ecosystem**: the large tree sites' product names (Ancestry, MyHeritage, FamilySearch, Geni, WikiTree, Gramps, webtrees, RootsMagic, Legacy) and their feature names. "Root-" names are crowded in this field (RootsMagic, RootsWeb, Rootsweb-derived), so similarity to "Roots" marks is a factor.
6. **Priority evidence**: if you keep a name, archive proof of first public use (release date, repo-public date, tags).
7. **Decision rule** (inference, not legal advice):
   - Identical name + same category (genealogy software) + the other party has earlier or similar public use → **rename before launch**. This is Rootline vs rootline.app.
   - Identical name + unrelated category, no broad software registration → acceptable legal risk, weigh only SEO/domain cost. This is Rootline vs rootline.com on its own.
   - Clear knockout → optionally pay for a comprehensive search ($800 to $1,500 range) and file a US ITU application in Class 9 ($350) before the public launch.
   - Lawyer worth it: on the finalist name before filing; on receipt of any C&D; if you plan to sell a hosted service (Class 42 overlap increases).
- Applied here: the rootline.app conflict meets the "same name, same goods, possibly earlier use" condition that drove the Firebird and Evolve OS renames. The cheapest time to rename is now, before Epics 33/34 and story 33.0 put the name on the plugin, docs domain and image.

### Gaps
- Pricing for specific search services (Corsearch, CompuMark) was not verified.
- No source specifically covering Claude plugin or MCP registry naming policies.
