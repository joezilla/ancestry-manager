/** Story 27.7 — only same-origin app paths may be a post-login destination. */
export function safeNext(raw: string | null | undefined): string {
  if (!raw) return '/tree';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || /^\/[a-z][a-z0-9+.-]*:/i.test(raw)) return '/tree';
  if (raw.startsWith('/login') || raw.startsWith('/setup')) return '/tree';
  return raw;
}
