import { isIPv6 } from 'node:net';

/**
 * Story 27.2 — in-memory sliding-window counters (spec §5): login attempts per
 * IP and setup-code attempts per IP. Per-username failures and locks live in
 * auth.db (they must survive restarts). One process, so memory is enough.
 */
export class SlidingWindow {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  /** Record an attempt. Returns 0 when allowed, else the seconds until one is allowed again. */
  hit(key: string): number {
    const t = this.now();
    const arr = (this.hits.get(key) ?? []).filter((x) => x > t - this.windowMs);
    if (arr.length >= this.limit) {
      this.hits.set(key, arr);
      return Math.max(1, Math.ceil((arr[0]! + this.windowMs - t) / 1000));
    }
    arr.push(t);
    this.hits.set(key, arr);
    if (this.hits.size > 10_000) this.sweep(t);
    return 0;
  }

  private sweep(t: number): void {
    for (const [k, arr] of this.hits) if (!arr.some((x) => x > t - this.windowMs)) this.hits.delete(k);
    // Still too many live keys (a flood from many addresses): drop the oldest
    // keys so memory stays bounded. Map iteration is insertion order.
    for (const k of this.hits.keys()) {
      if (this.hits.size <= MAX_KEYS) break;
      this.hits.delete(k);
    }
  }
}

const MAX_KEYS = 10_000;

/**
 * The client key for per-address limits and locks: an IPv4 address as is
 * (IPv4-mapped IPv6 unwrapped), an IPv6 address by its /64 prefix, since one
 * host can rotate through a whole /64.
 */
export function clientKey(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const v = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped) return mapped[1]!;
  if (!isIPv6(v)) return v;
  // Expand :: to get the first four groups.
  const [head = '', tail = ''] = v.split('::');
  const h = head ? head.split(':') : [];
  const tl = v.includes('::') ? (tail ? tail.split(':') : []) : [];
  const groups = v.includes('::') ? [...h, ...Array(8 - h.length - tl.length).fill('0'), ...tl] : v.split(':');
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

export const LOGIN_FAILURES_PER_USER = 5;
export const LOGIN_LOCK_MS = 15 * 60_000;
/** Failures older than this no longer count toward a lock. */
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60_000;
export const LOGIN_ATTEMPTS_PER_IP = 20;
export const LOGIN_IP_WINDOW_MS = 15 * 60_000;
export const SETUP_ATTEMPTS_PER_IP = 10;
export const SETUP_WINDOW_MS = 60 * 60_000;
