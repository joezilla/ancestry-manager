/**
 * Story 8.1 AC3 — sanitize an FTS5 snippet for `dangerouslySetInnerHTML`.
 *
 * FTS5's `snippet()` SQL function inserts literal `<mark>` / `</mark>` tags
 * around matches. The body text fed to FTS5, however, comes from user-
 * authored markdown — which may contain `<script>` tags or other HTML.
 * Defense in depth: HTML-encode everything, then selectively decode just
 * the `<mark>` pair the FTS5 engine generated.
 *
 * This matches the GitHub markdown-renderer idiom: never trust a snippet,
 * even when its immediate source is your own SQLite engine.
 */
export function sanitizeSnippet(html: string): string {
  const escaped = html
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
  // Re-introduce ONLY the FTS5-generated `<mark>` / `</mark>` markers.
  return escaped.replace(/&lt;mark&gt;/g, '<mark>').replace(/&lt;\/mark&gt;/g, '</mark>');
}
