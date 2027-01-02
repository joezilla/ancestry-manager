# US trademark screen: Kinwright, Kinvellum, Vellumtree, Kinscribe, Heirfile, Stemfile, Kinnote, Rootdeed (plus VELLUM and KENWRIGHT)

Method (run 2026-12-31): the same approach as `candidates_initial.md`. I sent POST requests to the USPTO tmsearch backend (`https://tmsearch.uspto.gov/prod-stage-v1-0-0/tmsearch`, the index behind the tmsearch.uspto.gov UI). Each request carried an Elasticsearch `query_string` body and browser-like `Origin`/`Referer` headers. The requests went through: an earlier "MethodNotAllowed" refusal was probably a GET or a wrong path. Fields read: `wordmark`, `id` (serial), `registrationId`, `alive`, `statusDescription`, `internationalClass`, `ownerName`, `goodsAndServices`. Queries covered the exact form, the spaced form, wildcard stems (`KIN*WRIGHT`, `*VELLUM*`, `KINSCRI*`, `HEIRFIL*`, `STEMFIL*`, `KINNOT*`, `ROOTDE*` and so on), the phonetic pseudo-text field (`wordmarkPseudoText`), and field-of-use cross-checks (`wordmark:KIN* AND goodsAndServices:genealog*`, and the same for HEIR*, ROOT*, STEM*, *FILE, *DEED*, *NOTE, *SCRIBE, *WRIGHT and *VELLUM*). A wildcard sanity check (`ROOTLIN*`, 11 hits including the known ROOTLINE registration 79394833) confirmed the index and wildcards worked. **EUIPO TMview refused the request** (F5 "Request Rejected" page). WIPO Global Brand Database was not tried again, because an earlier researcher found it needs a JS session. **All EU and international statements are UNVERIFIED.**

Citation convention: "USPTO tmsearch" = https://tmsearch.uspto.gov/search/search-information (API query 2026-12-31). Each serial number can be opened at `https://tsdr.uspto.gov/#caseNumber=<serial>&caseType=SERIAL_NO&searchType=statusSearch`.

## Risk summary per name

### Takeaway
None of the eight names has an identical or spaced-form US mark, live or dead. The risk comes from neighbors. **Kinvellum** sits next to a pending **KINVELLA** application for family-tree SaaS (IC 42), which makes it the only candidate near "blocked". **Vellumtree** and **Kinvellum** also carry the VELLUM registration for authoring software (IC 9, 180G LLC, the Vellum book app). **Kinwright, Heirfile, Stemfile and Rootdeed** are clear in the USPTO index. **Kinscribe** and **Kinnote** are clear on the exact form but sit in crowded SCRIBE and KEYNOTE/KINOTE sound spaces.

| Name | Identical / spaced US mark | Closest neighbors in IC 9/42/45 | Risk (inference) |
|---|---|---|---|
| Kinwright | none (KINWRIGHT, KIN WRIGHT, KIN*WRIGHT, KINWR*, KINRIGHT, KINWRITE, pseudo-text: 0) | KINWARD (pending IC 9, Kinote Technology); KINWELL (pending IC 42, document vault); KEN WRIGHT CELLARS (wine) | **clear** |
| Kinvellum | none | **KINVELLA (pending IC 42, family-tree / genealogy SaaS)**; KINVELLE (pending IC 42); VELLUM (180G LLC, IC 9 authoring software) | **caution, close to blocked** |
| Vellumtree | none (VELLUMTREE, VELLUM TREE, VELLUM*TREE*: 0) | VELLUM (180G LLC, IC 9); VELLUM (Vellum Wellness, IC 9/42); VELLUM (Vandatum, pending IC 42) | **caution** |
| Kinscribe | none (KINSCRIB*, KIN SCRIBE, KINSCRIPT*, KIN SCRIPT, KIND*SCRIB*: 0) | 42 live SCRIBE marks in IC 9/42 (none in genealogy); LEGACY SCRIBE (dead, genealogy writing) | **clear to caution** |
| Heirfile | none (HEIRFILE, HEIR FILE, HEIRFIL*, HEIR*FILE*, AIRFILE*, HAIRFILE*: 0) | HEIRLOOMST (live IC 9/42, family heritage); HEIRSEARCH (IC 45); LEGACYFILE (dead, IC 42 family history) | **clear** |
| Stemfile | none (STEMFILE, STEM FILE, STEM FILES: 0) | STEMFILL (two dead apps, IC 44 cosmetic); STEMMA (live IC 45 genealogy research) | **clear** |
| Kinnote | none (KINNOTE*, KIN NOTE, KIN NOTES: 0) | KEYNOTE (Apple, IC 9/42); KINOTEK (IC 9/42, motion software); company name "Kinote Technology Inc." (no KINOTE mark filed) | **caution (sound-alike)** |
| Rootdeed | none (ROOTDEED, ROOT DEED, ROOT DEEDS, ROOT*DEED*: 0) | ROOTDEEP (IC 5); ROOTSTEAD and ROOTMERGE (pending genealogy software, IC 9/42) | **clear** |

### Cited Findings
- Zero USPTO records for KINWRIGHT, "KIN WRIGHT", KIN*WRIGHT, KINWR* (apart from KINWRDSN, IC 12 car accessories), KINWRI*, KINRIGHT, KINWRITE, KENWRIGHT, KENWR* (apart from KENWRAP, dead 1950s medical bags), KINVELLUM, "KIN VELLUM", VELLUMTREE, "VELLUM TREE", KINSCRIB*, "KIN SCRIBE", KINSCRIPT*, HEIRFILE, "HEIR FILE", HEIRFIL*, STEMFILE, "STEM FILE", KINNOTE*, "KIN NOTE", "KIN NOTES", ROOTDEED, "ROOT DEED", ROOTDEED*. The phonetic field `wordmarkPseudoText` also returned 0 for KINWRIGHT, KINNOTE, KINSCRIBE and HEIRFILE. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- Field-of-use cross-checks returned 0 for `*WRIGHT`, `*VELLUM*`, `*DEED*` and `*NOTE` combined with "genealog*" goods. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- Only Kinvellum has a same-field neighbor with a shared distinctive prefix (KINVELL-). The others are clear in the same field, or face only generic-word crowding.
- The ratings assume US use in IC 9/42 (with 35/41/45). They are a screening judgment, not a clearance opinion.

### Gaps
- Common-law (unregistered) use, state registrations and EU/WIPO marks were not covered by these queries.

## Kinwright and KENWRIGHT sound-alikes

### Takeaway
There is no KINWRIGHT or KENWRIGHT word mark in the US index. The only "Ken Wright" mark is a wine registration. The KINW- space is crowded, but entirely with unrelated goods. The nearest software marks are KINWARD (pending) and KINWELL (pending).

### Cited Findings
- KEN WRIGHT CELLARS, serial 90858938, reg. 6820531, LIVE/REGISTERED, IC 33 wine, Ken Wright Cellars Co (Oregon). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- KINW* returns 71 records, mostly furniture, clothing and appliances. The ones in or near software and family fields: KINWARD, 50196791, pending (new application), IC 9, Kinote Technology Inc. (Delaware), apps for blocking scam calls and family alerts about elderly relatives. KINWELL, 50150713, pending, IC 42, BestFarewell Inc, PaaS for secure storage and sharing of legal and financial documents. KINWOOD, 90015682, reg. 7219139, live, IC 41/45, custom biographical documentaries and bereavement services (Kinwood Project, Canada). KINWA, 86119618, dead (cancelled Sec. 8), IC 42 web design. KINWEALTH, 85533431, dead, IC 35/36/42. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- KINWOVEN, 90573457, reg. 6650832, live, IC 24/35/41 (home décor and online courses). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- KINWARD and KINWELL share only "KIN-W". The second element (-ARD, -ELL vs -RIGHT) differs in sound and meaning, so confusion with KINWRIGHT is unlikely. KINWELL's document-vault goods are the closest in function. **Rating: clear.**

### Gaps
- No check of unregistered "Kinwright" use (business names, surnames). "Kenwright" is a surname, and a UK "Kenwright" theatre-production company may hold UK/EU marks (unverified).

## Kinvellum and Vellumtree vs VELLUM (incl. the Vellum book app)

### Takeaway
The Vellum book-formatting app's mark is registered and renewed in IC 9 for authoring and publishing software. Several other VELLUM marks are live in IC 9/42/45. Most important for Kinvellum: **KINVELLA**, a pending application for SaaS to create and share family trees and genealogical records, covers nearly the same services. It was filed 2026-08-31 and has reached "publication/issue review complete". On registration it would have priority over a later Kinvellum.

### Cited Findings
- VELLUM, serial 85884407, reg. 4516158, LIVE "REGISTERED AND RENEWED" (registered 2014-04-15, first use 2013-12-12), IC 9: "Software to author, edit, style, share, present, display, deliver, distribute and/or publish works of authorship for electronic or print media", owner **180G LLC** (Washington). 180G LLC also holds design-only mark 98011390 (reg. 7446526, IC 9, same goods, presumably the app logo). This is the Vellum (vellum.pub) owner. The vellum.pub link is an inference from the goods and owner; I did not fetch the site. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information); [TSDR 85884407](https://tsdr.uspto.gov/#caseNumber=85884407&caseType=SERIAL_NO&searchType=statusSearch)
- KINVELLA, serial 50081535, LIVE, "PUBLICATION/ISSUE REVIEW COMPLETE", filed 2026-08-31, IC 42: "Software as a service (SAAS) services featuring software for creating, managing, storing, displaying, and sharing family trees, genealogical records, ancestry information, family histories, and related multimedia content". Applicants Frank Peter Runfola and Rohini Runfola (individuals, Charlotte, NC). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information); [TSDR 50081535](https://tsdr.uspto.gov/#caseNumber=50081535&caseType=SERIAL_NO&searchType=statusSearch)
- KINVELLE VENTURES LIFE, BEAUTIFULLY ORGANIZED. (50143217) and K KINVELLE TECHNOLOGIES LIFE, BEAUTIFULLY ORGANIZED. (50143221): both pending, IC 42, SaaS for application and database integration, owner Michele Rhodes, filed 2026-10-03. KINVELLE (50153524): pending, IC 28 mahjong sets. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- Other live VELLUM marks in relevant classes: VELLUM, 97379255 (reg. 7109496) and 97414166 (reg. 7381734), IC 9/42, Vellum Wellness, Inc., mental-health apps. VELLUM, 50193959, pending, IC 42, Vandatum LLC, SaaS for software bills of materials. VELLUM, 88278680 (reg. 5998264), IC 9, Promethean Ltd, interactive touch displays. VELLUM, 97773122 (reg. 7787879), IC 35, Vellum Insurance. VELLUM AI, 50195667, pending, IC 35. VELLUM, 99642843, pending (SOU to examiner), IC 45 legal services, Vellum Law PLLC. VELLUM, 99136327, suspended, IC 41 music video. MICROVELLUM, 78750767 (reg. 3196265), IC 9 CAD/CAM software. VELLUME, 99814139, notice of allowance, IC 9 OS software. COVELLUM, 99914112, published, IC 42. NOVELLUM, 99191442/99191460, IC 9/42 AI software. TERRAVELLUM (IC 16 paper). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- `*VELLUM*` matches 96 records in total (66 start with VELLUM). None of the *VELLUM* marks lists genealogy goods. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- **Kinvellum**: KINVELLUM vs KINVELLA shares "KINVELL-". The two differ only in the ending (-UM vs -A), and the services are identical (family-tree SaaS). An examiner could cite KINVELLA under Sec. 2(d) against a Kinvellum application in IC 42, and the KINVELLA owners could oppose it. **Rating: caution, close to blocked.** If the owner still wants it, a knockout opinion is needed, and the KINVELLA file should be watched to see whether it registers or lapses.
- **Vellumtree**: VELLUM is a real word (parchment). The field is crowded (many coexisting VELLUM marks in IC 9/42), which weakens any one owner's scope. But 180G's VELLUM covers software to "author, edit… publish works of authorship". Adding generic "TREE" to it for software that writes family histories could be argued as related. **Rating: caution.** The lower risk is that 180G objects; the higher risk is a 2(d) citation of VELLUM in IC 9. Both are moderate. "Vellum" as the lead element makes it worse than "Kinvellum" would be without KINVELLA.

### Gaps
- 180G LLC's enforcement history is unknown. The EU/UK status of VELLUM and KINVELLA is unverified. Whether KINVELLA is in use (a live product or site) was not checked.

## Kinscribe

### Takeaway
There is no KINSCRIBE, KIN SCRIBE or KINSCRIPT mark, live or dead. SCRIBE is heavily used in IC 9/42: 42 live marks, mostly AI transcription, medical and enterprise software, none in genealogy. The one genealogy SCRIBE mark is dead.

### Cited Findings
- 42 live marks with the word SCRIBE in IC 9 or 42. Examples: SCRIBE (87181239, reg. 5212734, Cloud Software Group, IC 9/42), SCRIBE. (97395968, Scribe SAS), SCRIBE (90551851, Colony Labs, IC 42 screen-capture SaaS), SCRIBE (90582120, Logitech, IC 9), AVA SCRIBE, POCKET SCRIBE, FIELD SCRIBE, AI SCRIBE and others. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- LEGACY SCRIBE, 78222212, reg. 2810678, DEAD (cancelled Sec. 8), IC 41, custom writing services "in the fields of history and genealogy". — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- KINSCR* returns only KINSCREEN (78130912, dead, IC 42 pharma research). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- Because SCRIBE is so diluted, "KIN" carries the distinctiveness, and no KIN+SCRIBE mark exists. **Rating: clear to caution.** The main cost is that the mark is weak and hard to enforce, not that it infringes. Candidates_new.md already notes that kinscribe.app is registered.

### Gaps
- EU/WIPO unverified.

## Heirfile

### Takeaway
There is nothing identical, spaced, pluralized or sound-alike (AIRFILE, HAIRFILE). Nearby heritage marks use HEIRLOOM/HEIR- with different second elements.

### Cited Findings
- HEIRLOOMST, 90188180 (reg. 6885442, IC 42, ASP software for sharing data in the family-heritage field) and 90188183 (reg. 6885443, IC 9), Family Heritage LLC (Virginia), both LIVE. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- HEIRSEARCH, 97277348, reg. 7016662, live, IC 45 genealogy research (International Genealogical Search Inc., Canada). HEIRLOOM HUNTER, 97490833, reg. 7137556, live, IC 39/45. HEIR HUNTERS INTERNATIONAL, 99573368, published, IC 45. HEIRLINES, 78500967, dead, IC 42 genealogy. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- LEGACYFILE, 90375895, DEAD (abandoned, express), IC 42, software for family history preservation and personal genealogy. ANCESTRAL FILE and PERSONAL ANCESTRAL FILE (LDS Church / Intellectual Reserve, IC 9/16): all cancelled. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- The shared HEIR- prefix is common in the genealogy field. HEIRFILE's commercial impression ("heir" + "file") differs from HEIRLOOMST and HEIRSEARCH. **Rating: clear.** "FILE" is descriptive for record software, so the mark would be thin.

### Gaps
- EU/WIPO unverified.

## Stemfile

### Takeaway
There is no STEMFILE or STEM FILE mark. The only near forms are two dead STEMFILL applications for cosmetic services.

### Cited Findings
- STEMFILL, 98369232 and 85144197: both DEAD (abandoned, no statement of use), IC 44, cosmetic and stem-cell skin services. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- STEMMA, 99857899, reg. 8596352, live, IC 45 genealogical research, Double Helix Software LLC (Texas). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- STEMMA (Latin "pedigree") shares only "STEM-", and it covers research services rather than software. **Rating: clear.** Search noise from the "STEM education" meaning is a branding issue, not a trademark one.

### Gaps
- EU/WIPO unverified.

## Kinnote

### Takeaway
There is no KINNOTE or KIN NOTE mark. The name sounds close to Apple's KEYNOTE (IC 9/42) and to the trading name of "Kinote Technology Inc.", which filed KINWARD (IC 9 family-safety apps) but has filed no KINOTE mark in the US.

### Cited Findings
- KEYNOTE, 78162482 (reg. 3173024, IC 9) and 90691926 (reg. 6750837, IC 42), Apple Inc., presentation software, both live. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- KINOT* returns 24 records. The ones in software: KINOTEK, 90596667 (reg. 6868797, live, IC 9/42, human-movement analysis software). KINOTA, 87497383 (dead, IC 9/42, CGI Federal). KINOTONE (IC 9 audio hardware). There is no KINOTE mark. KINNOT* matches only two Mizkan natto design marks (IC 29). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- KINWARD, 50196791, pending, IC 9, owner Kinote Technology Inc. (Delaware): family-safety and elder-alert apps. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- KIN-NOTE vs KEY-NOTE: the first syllables differ (kin/key). The goods (genealogy vs presentations) differ, so a 2(d) refusal is unlikely. But Apple enforces its marks aggressively, and "-note" names near KEYNOTE can draw letters. A company called Kinote already works on family apps (the name is a homophone of "Kinnote"), and it could file KINOTE at any time. **Rating: caution.**

### Gaps
- No search of Kinote Technology's product or branding beyond the USPTO record. EU/WIPO unverified.

## Rootdeed

### Takeaway
There is no ROOTDEED or ROOT DEED mark. ROOTDE* matches only unrelated goods. The ROOT* field in genealogy is busy, and it includes two fresh pending genealogy-software filings (ROOTSTEAD, ROOTMERGE), but neither shares "DEED".

### Cited Findings
- ROOTDE* returns 4 records: ROOTDEFENSE (IC 3), ROOTDEEP (99863804, reg. 8604960, IC 5 supplements), ROOTDESIGN (IC 44), ROOTDEI BIOCONTROL (IC 1). — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)
- ROOTSTEAD, 50100656, pending, IC 9/42, Rootstead LLC (Virginia): website technology for uploading and processing genealogy data and building heritage travel routes. ROOTMERGE, 50283004, pending, IC 9, MFD Consulting LLC (Washington): software for managing genealogy records and merging family trees. ROOTSWEB, 77235205 and 86531152, live, Ancestry.com Operations. ROOTSTECH, 86532587, live, IC 41, Intellectual Reserve. ROOTSTRUST, 85931182, dead, IC 9 genealogy software. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information)

### Inferences
- ROOT- is weak and shared in genealogy, so marks coexist on their second element. ROOTDEED differs from ROOTSTEAD and ROOTMERGE in sound and meaning. **Rating: clear.** Note that "rootdeed" can be misread as "rooted".

### Gaps
- EU/WIPO unverified.

## Rootline (reference, rechecked with the same query)

### Takeaway
The `ROOTLIN*` query returned 11 records, which confirms the earlier findings. ROOTLINE is registered in IC 9/35/36/42 by Rootline B.V. (reg. 7933282, serial 79394833). Two pending ROOTLINE applications exist: 50247926 (API Innovation Center, IC 42) and 50137454 (Rootline Press LLC, IC 16/41). Also live: ROOTLINE COFFEE (97095532, reg. 7020490, IC 30) and ROOTLINGUA (50218465, pending, IC 9/41). The US status of 79394833, which an earlier note marked unverified, is now confirmed as LIVE/REGISTERED from the USPTO index.

### Cited Findings
- As listed above. — [USPTO tmsearch](https://tmsearch.uspto.gov/search/search-information); [TSDR 79394833](https://tsdr.uspto.gov/#caseNumber=79394833&caseType=SERIAL_NO&searchType=statusSearch)

### Inferences
- The USPTO data supports the earlier view that Rootline is blocked in IC 9/42.

### Gaps
- None new.

## EU / international (EUIPO TMview, WIPO GBD)

### Takeaway
Not verified. The TMview API (`tmdn.org/tmview/api/search/results`) returned an F5 "Request Rejected" page. WIPO GBD needs an interactive JS session.

### Cited Findings
- None. I found no EU or international data.

### Inferences
- Madrid filings that designate the US show up in the USPTO index (79xxxxxx serials, e.g. the Rootline B.V. registration). No such IR filing appeared for any of the eight names, which is weak evidence against large foreign owners of these exact marks.

### Gaps
- Before adoption, run manual TMview and WIPO GBD searches for the final 1 or 2 names (exact form plus KINVELL*, *VELLUM* and KINW* variants), especially if EU or UK distribution matters. A UK "Kenwright" entertainment mark is plausible but unchecked.
