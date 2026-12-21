import type { FindPhotosFilter } from '@ancestry-manager/core';

const U = '[0-9A-HJKMNP-TV-Z]{26}';
const PERSON = new RegExp(`^P-${U}$`);
const PLACE = new RegExp(`^PL-${U}$`);
const ALBUM = new RegExp(`^AL-${U}$`);
const EVENT = new RegExp(`^(P-${U}(#CO-${U})?|E-${U})$`);
export const PHOTO_ID_RE = new RegExp(`^PH-${U}$`);
export const ALBUM_ID_RE = ALBUM;

/** Parse find_photos arguments (MCP args or an HTTP query string). Returns an error message on bad input. */
export function parsePhotoFilter(raw: Record<string, unknown>): FindPhotosFilter | string {
  const out: FindPhotosFilter = {};
  const str = (k: string, re: RegExp, what: string) => {
    const v = raw[k];
    if (v === undefined || v === '') return;
    if (typeof v !== 'string' || !re.test(v)) throw new Error(`${k} must be ${what}`);
    (out as Record<string, unknown>)[k] = v;
  };
  const bool = (k: 'untagged' | 'back_untranscribed') => {
    const v = raw[k];
    if (v === undefined || v === '') return;
    if (v === true || v === 'true' || v === '1') out[k] = true;
    else if (!(v === false || v === 'false' || v === '0')) throw new Error(`${k} must be true or false`);
  };
  const int = (k: 'limit' | 'offset', min: number, max: number) => {
    const v = raw[k];
    if (v === undefined || v === '') return;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${k} must be ${min}–${max}`);
    out[k] = n;
  };
  try {
    for (const k of Object.keys(raw)) {
      if (!['person_id', 'place_ref', 'event', 'album_id', 'untagged', 'back_untranscribed', 'limit', 'offset'].includes(k)) throw new Error(`unexpected property '${k}'`);
    }
    str('person_id', PERSON, 'a person id');
    str('place_ref', PLACE, 'a place id');
    str('event', EVENT, 'a fact (P-…#CO-…), person (P-…) or event (E-…) id');
    str('album_id', ALBUM, 'an album id');
    bool('untagged');
    bool('back_untranscribed');
    int('limit', 1, 500);
    int('offset', 0, 1_000_000);
  } catch (e) {
    return (e as Error).message;
  }
  return out;
}
