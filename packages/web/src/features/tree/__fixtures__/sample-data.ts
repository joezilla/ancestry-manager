/**
 * Sample data from the reference implementation
 * (docs/design/rootline-app/TreeExplorer-v4.jsx, V4_PEOPLE / V4_UNIONS / V4_LINKS),
 * copied verbatim. Used by the layout tests to check the spec's rules
 * against the same cases the design was tuned on.
 */
import type { TreeLink, TreePerson, TreeUnion } from '../model';

export const SAMPLE_PEOPLE: TreePerson[] = [
  { id: "cw-dw",  given: "Denis",     surname: "Walsh",      birth: "c. 1800", death: 1861, sex: "m", surety: "low", sources: 1, birthPlace: "Kilmurry, Cork" },
  { id: "cw-hl",  given: "Honora",    surname: "Lynch",      birth: "c. 1805", death: null, sex: "f", surety: "low", sources: 0 },
  { id: "cw-mw",  given: "Michael",   surname: "Walsh",      birth: "c. 1796", death: 1870, sex: "m", surety: "low", sources: 1, birthPlace: "Macroom, Cork" },
  { id: "cw-eb",  given: "Ellen",     surname: "Barry",      birth: "c. 1801", death: 1866, sex: "f", surety: "negligible", sources: 0 },
  { id: "ggm-pw", given: "Patrick",   surname: "Walsh",      birth: 1832, death: 1908, sex: "m", surety: "medium", hints: 1, sources: 1, birthPlace: "Kilmurry, Cork", deathPlace: "Cork city" },
  { id: "ggf-mq", given: "Mary",      surname: "Quirke",     birth: 1836, death: 1898, sex: "f", surety: "low", sources: 0, birthPlace: "Macroom, Cork" },
  { id: "ggm-jd", given: "John",      surname: "O'Donovan",  birth: 1840, death: 1912, sex: "m", surety: "medium", hints: 2, sources: 1, birthPlace: "Skibbereen, Cork" },
  { id: "ggm-cf", given: "Catherine", surname: "Fitzgerald", birth: 1844, death: 1903, sex: "f", surety: "medium", sources: 1 },
  { id: "ggm-tm", given: "Thomas",    surname: "Murphy",     birth: 1836, death: 1899, sex: "m", surety: "medium", sources: 1 },
  { id: "ggm-em", given: "Ellen",     surname: "McCarthy",   birth: 1840, death: 1905, sex: "f", surety: "low", sources: 0 },
  { id: "ggm-mk", given: "Michael",   surname: "Kelleher",   birth: 1828, death: 1894, sex: "m", surety: "low", sources: 0, birthPlace: "Bandon, Cork" },
  { id: "ggm-ah", given: "Anne",      surname: "Hurley",     birth: 1832, death: 1910, sex: "f", surety: "medium", hints: 1, sources: 1 },
  { id: "gp-dw",  given: "Daniel",    surname: "Walsh",      birth: 1862, death: 1939, sex: "m", surety: "high", hints: 3, sources: 4, birthPlace: "Cork city", deathPlace: "Cork city" },
  { id: "gp-bo",  given: "Brigid",    surname: "O'Donovan",  birth: 1868, death: 1941, sex: "f", surety: "high", sources: 3, birthPlace: "Skibbereen, Cork" },
  { id: "gp-jk",  given: "John",      surname: "Kelleher",   birth: 1859, death: 1928, sex: "m", surety: "high", hints: 1, sources: 3, birthPlace: "Bandon, Cork", deathPlace: "Boston, MA" },
  { id: "gp-mm",  given: "Margaret",  surname: "Murphy",     birth: 1864, death: 1933, sex: "f", surety: "high", sources: 2 },
  { id: "gp-sw",  given: "SeondWife", surname: "Jones",      birth: 1871, death: 1945, sex: "f", surety: "low", sources: 0 },
  { id: "s-tw",   given: "Thomas",    surname: "Walsh",      birth: 1896, death: 1962, sex: "m", surety: "high", sources: 2 },
  { id: "s-mw",   given: "Mary",      surname: "Walsh",      birth: 1898, death: 1979, sex: "f", surety: "high", sources: 2 },
  { id: "p-mo",   given: "Margaret",  surname: "O'Sullivan", maiden: "Walsh", birth: 1894, death: 1972, sex: "f", surety: "certain", hints: 2, sources: 9, birthPlace: "Cork city", deathPlace: "Boston, MA" },
  { id: "p-jk",   given: "James",     surname: "Kelleher",   birth: 1889, death: 1956, sex: "m", surety: "high", hints: 1, sources: 7, birthPlace: "Bandon, Cork", deathPlace: "Boston, MA" },
  { id: "s-pk",   given: "Patrick",   surname: "Kelleher",   birth: 1891, death: 1957, sex: "m", surety: "medium", sources: 1 },
  { id: "s-ek",   given: "Eileen",    surname: "Kelleher",   birth: 1893, death: 1980, sex: "f", surety: "medium", sources: 1 },
  { id: "s-bk",   given: "Bartholomew", surname: "Kelleher", birth: 1903, death: 1971, sex: "m", surety: "low", sources: 0, birthPlace: "Boston, MA" },
  { id: "x-bkw",  given: "Unknown",   surname: "", unknown: true, sex: "f", surety: "negligible", sources: 0 },
  { id: "c-ck",   given: "Catherine", surname: "Kelleher",   birth: 1918, death: 2001, sex: "f", surety: "certain", sources: 3, birthPlace: "Boston, MA" },
  { id: "c-pk",   given: "Patrick",   surname: "Kelleher",   birth: 1921, death: 1995, sex: "m", surety: "high", hints: 1, sources: 2 },
  { id: "c-eik",  given: "Eileen",    surname: "Kelleher",   birth: 1924, death: 2010, sex: "f", surety: "medium", sources: 1 },
  { id: "c-bk2",  given: "Nora",      surname: "Kelleher",   birth: 1931, death: 2004, sex: "f", surety: "low", sources: 0, added: "2026-12-15T10:00:00Z" },
];

export const SAMPLE_UNIONS: TreeUnion[] = [
  { id: "u-c1",  a: "cw-dw",  b: "cw-hl" },
  { id: "u-c2",  a: "cw-mw",  b: "cw-eb" },
  { id: "u-wq",  a: "ggm-pw", b: "ggf-mq" },
  { id: "u-of",  a: "ggm-jd", b: "ggm-cf" },
  { id: "u-kh",  a: "ggm-mk", b: "ggm-ah" },
  { id: "u-mm",  a: "ggm-tm", b: "ggm-em" },
  { id: "u-wd",  a: "gp-dw",  b: "gp-bo" },
  { id: "u-km",  a: "gp-jk",  b: "gp-mm" },
  { id: "u-kj",  a: "gp-jk",  b: "gp-sw" },
  { id: "u-mjk", a: "p-jk",   b: "p-mo" },
  { id: "u-bku", a: "s-bk",   b: "x-bkw" },
];

export const SAMPLE_LINKS: TreeLink[] = [
  { id: "l-pw-c1", child: "ggm-pw", union: "u-c1", kind: "candidate", note: "Kilmurry baptism, 1832: son Patrick of Denis Walsh and Honora Lynch" },
  { id: "l-pw-c2", child: "ggm-pw", union: "u-c2", kind: "candidate", note: "Griffith's Valuation: a Patrick in Michael Walsh's household, same townland" },
  { id: "l-dw",  child: "gp-dw",  union: "u-wq",  kind: "birth" },
  { id: "l-bo",  child: "gp-bo",  union: "u-of",  kind: "birth" },
  { id: "l-jk",  child: "gp-jk",  union: "u-kh",  kind: "birth" },
  { id: "l-mm",  child: "gp-mm",  union: "u-mm",  kind: "birth" },
  { id: "l-tw",  child: "s-tw",   union: "u-wd",  kind: "birth" },
  { id: "l-mw",  child: "s-mw",   union: "u-wd",  kind: "birth" },
  { id: "l-mo",  child: "p-mo",   union: "u-wd",  kind: "birth" },
  { id: "l-pjk", child: "p-jk",   union: "u-km",  kind: "birth" },
  { id: "l-spk", child: "s-pk",   union: "u-km",  kind: "birth" },
  { id: "l-sek", child: "s-ek",   union: "u-km",  kind: "birth" },
  { id: "l-sbk", child: "s-bk",   union: "u-kj",  kind: "birth" },
  { id: "l-ck",  child: "c-ck",   union: "u-mjk", kind: "birth" },
  { id: "l-cpk", child: "c-pk",   union: "u-mjk", kind: "birth" },
  { id: "l-cek", child: "c-eik",  union: "u-mjk", kind: "birth" },
  { id: "l-nk",  child: "c-bk2",  union: "u-bku", kind: "adoptive", note: "Adopted 1933, St. Mary's register" },
];
