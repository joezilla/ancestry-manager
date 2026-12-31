/**
 * A person's short name for running text: "Brandt, KARL Otto Friedrich
 * Wilhelm" → "Karl Brandt". The given name written in capitals is the one
 * the person went by; with none in capitals, the first given name. Nicknames
 * in parentheses or quotes are left out. A name without a comma is kept whole
 * (all-capital words softened). Only for generated descriptions: full names
 * stay everywhere else.
 */
const soften = (w: string) => w.replace(/\p{L}+/gu, (p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase());
const shouty = (w: string) => /\p{L}{2,}/u.test(w) && w === w.toUpperCase() && w !== w.toLowerCase();

export function shortName(name: string): string {
  const clean = name
    .replace(/\([^)]*\)/g, ' ')
    .replace(/["“„”][^"“„”]*["“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return name.trim();
  const comma = clean.indexOf(',');
  if (comma < 0) return clean.split(' ').map((w) => (shouty(w) ? soften(w) : w)).join(' ');
  const surname = clean.slice(0, comma).trim();
  const given = clean.slice(comma + 1).trim().split(' ').filter(Boolean);
  const used = given.find(shouty) ?? given[0];
  const out = [used ? (shouty(used) ? soften(used) : used) : '', shouty(surname) ? soften(surname) : surname].filter(Boolean).join(' ');
  return out || clean;
}
