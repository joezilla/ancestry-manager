/**
 * Story 35.6 (review) — the secret patterns of the redactor, in a module with
 * no imports so `git/exec.ts` can strip them from a `GitError`'s message
 * (which 4xx bodies and wrapper errors may quote) without an import cycle.
 *
 * Every pattern is linear: a match can only start at a boundary (the
 * lookbehinds), so a long run of letters or slashes is scanned once.
 */

/** `scheme://user:pass@` → `scheme://[redacted]@`. */
const URL_CREDENTIALS_RE = /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/@'"`]+@/gi;

/**
 * A `Bearer`/`Basic`/`token` value. After `Basic` and `token` it must look like
 * a secret (a digit, a symbol, mixed case or 20+ characters), so prose such as
 * "token verification failed" or "Basic authentication required" stays
 * readable; after `Bearer` any value is one.
 */
const AUTH_VALUE_RE = /\b(Bearer|Basic|token)(\s+)([A-Za-z0-9._~+/=-]{8,})/gi;
const looksSecret = (v: string): boolean => /[0-9._~+/=-]/.test(v) || /[a-z][A-Z]/.test(v) || v.length >= 20;

const TOKEN_RES: Array<[RegExp, string]> = [
  [/(?<![A-Za-z0-9_])amt_[A-Za-z0-9_-]{8,}/g, 'amt_[redacted]'],
  [/(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[redacted]'],
];

/** URL credentials, app tokens, GitHub tokens and auth header values → `[redacted]`. */
export function redactSecrets(text: string): string {
  if (!text) return text;
  let out = text.replace(URL_CREDENTIALS_RE, '$1[redacted]@');
  for (const [re, rep] of TOKEN_RES) out = out.replace(re, rep);
  out = out.replace(AUTH_VALUE_RE, (m, word: string, space: string, value: string) => (word.toLowerCase() === 'bearer' || looksSecret(value) ? `${word}${space}[redacted]` : m));
  return out;
}
