/**
 * Story 27.7 — only same-origin app paths may be a post-login destination.
 * Review patch 5: control characters (which URL parsers strip, turning
 * "/\t/evil" into "//evil") are refused, and the result must resolve to
 * this origin.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw) return '/tree';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return '/tree';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || /^\/[a-z][a-z0-9+.-]*:/i.test(raw)) return '/tree';
  let url: URL;
  try {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://app.invalid';
    url = new URL(raw, origin);
    if (url.origin !== origin) return '/tree';
  } catch {
    return '/tree';
  }
  if (url.pathname.startsWith('/login') || url.pathname.startsWith('/setup')) return '/tree';
  return url.pathname + url.search + url.hash;
}
