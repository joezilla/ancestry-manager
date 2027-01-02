/**
 * Story 2.7 — Recent-Edits dashboard relative-time helper.
 *
 * Returns a friendly string like "2 minutes ago" / "yesterday" / "3 weeks ago"
 * for an ISO timestamp relative to `now` (default: `new Date()`).
 *
 * Behavior:
 *   - < 60 seconds → "just now"
 *   - 60s–59m → "N minutes ago"
 *   - 1–23h → "N hours ago" (with `numeric: 'auto'` → "an hour ago" for 1)
 *   - 1–6 days → "yesterday" / "N days ago"
 *   - 7–29 days → "N weeks ago"
 *   - 30–364 days → "N months ago"
 *   - ≥ 365 days → "N years ago"
 *
 * Edge cases:
 *   - Future timestamps (clock skew / test data / manual edit) → "just now"
 *     (AC6 — avoid the confusing "in N minutes")
 *   - Invalid ISO input (parses to NaN) → empty string (defensive)
 */
export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const deltaMs = then - now.getTime(); // negative for past
  const deltaSecPast = Math.floor((now.getTime() - then) / 1000);

  // Future or near-now: "just now". (Future timestamps would otherwise format
  // as "in N minutes" — confusing for a "recent edits" surface.)
  if (deltaMs > 0 || deltaSecPast < 60) {
    return 'just now';
  }

  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

  const deltaMin = Math.floor(deltaSecPast / 60);
  if (deltaMin < 60) return rtf.format(-deltaMin, 'minute');

  const deltaHour = Math.floor(deltaMin / 60);
  if (deltaHour < 24) return rtf.format(-deltaHour, 'hour');

  const deltaDay = Math.floor(deltaHour / 24);
  if (deltaDay < 7) return rtf.format(-deltaDay, 'day');

  // 7-29 days = weeks; 30+ days flips to months. The clean 30-day boundary
  // prevents "4 weeks ago" sitting next to "1 month ago" for adjacent
  // timestamps.
  if (deltaDay < 30) {
    const deltaWeek = Math.floor(deltaDay / 7);
    return rtf.format(-deltaWeek, 'week');
  }

  if (deltaDay < 365) {
    const deltaMonth = Math.floor(deltaDay / 30);
    return rtf.format(-deltaMonth, 'month');
  }

  const deltaYear = Math.floor(deltaDay / 365);
  return rtf.format(-deltaYear, 'year');
}

/**
 * Story 35.13 — the short style the review queue uses ("12s ago", "5m ago",
 * "3h ago", "4d ago"). A future time (clock skew) reads "just now"; a value
 * that doesn't parse is returned as given.
 */
export function formatRelativeTimeShort(iso: string, now: Date = new Date()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const diffMs = now.getTime() - t;
  if (diffMs <= 0) return 'just now';
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}
