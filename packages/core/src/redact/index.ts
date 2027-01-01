/**
 * Story 35.6 — one redactor for everything that leaves the data repo as text
 * an operator or a support paste may see: log lines, 5xx bodies, git error
 * summaries, CLI failure output.
 *
 * It replaces, in free text:
 *  - record ids (`P-<ULID>`, `AR-…`, `A-…`, fragment ids `…#CO-…`) with the
 *    type prefix and a stable short hash (`P-#3f9a1c2b`: the first 8 hex of
 *    sha256 of the id), so lines still correlate and someone with the repo can
 *    find the record, but the id itself is not printed;
 *  - paths under a registered root (the data repo, its state folder) with
 *    `<data-repo>/<first folder>/…`;
 *  - credentials in URLs (`https://user:pass@host` → `https://[redacted]@host`);
 *  - app tokens (`amt_…`), GitHub tokens and `Bearer`/`Basic` values;
 *  - query strings after a path or URL (`/api/search?q=…` → `/api/search?…`).
 *
 * Names cannot be recognised in free text, so the sources that carry them
 * (query strings, git argv with commit messages and identities, raw 500
 * details) are removed where they start; this module is the safety net.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { GitError } from '../git/exec.js';
import { ARTIFACT_ID_PREFIXES, ID_PREFIXES } from '../ids/index.js';

const NOT_RECORD_PREFIXES = new Set(['request', 'batch']);
const RECORD_PREFIXES = [...new Set([...Object.values(ID_PREFIXES), ...ARTIFACT_ID_PREFIXES])]
  .filter((p) => !NOT_RECORD_PREFIXES.has(p))
  // Longest first, so `AR` wins over `A` and `PL` over `P`.
  .sort((a, b) => b.length - a.length);

/** A record id (any entity prefix) with its ULID. Global: reset `lastIndex` or use `String.replace`. */
export const RECORD_ID_RE = new RegExp(`(?<![A-Za-z0-9])(${RECORD_PREFIXES.join('|')})-([0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26})(?![A-Za-z0-9])`, 'g');

const URL_CREDENTIALS_RE = /([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi;
/** `/path?query` or `https://host/path?query`: the query is dropped. */
const QUERY_STRING_RE = /((?:[a-z][a-z0-9+.-]*:\/\/[^\s/?#"'`]+)?\/[^\s?#"'`]*)\?[^\s#"'`]+/gi;
const TOKEN_RES: Array<[RegExp, string]> = [
  [/\bamt_[A-Za-z0-9_-]{8,}/g, 'amt_[redacted]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[redacted]'],
  [/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
];

const roots = new Set<string>();

/** Paths under `root` are printed as `<data-repo>/<first folder>/…`. Idempotent. */
export function registerRedactionRoot(root: string | null | undefined): void {
  if (!root) return;
  const abs = path.resolve(root).replace(/[/\\]+$/, '');
  if (abs.length > 1) roots.add(abs);
}

/** Tests only: forget every registered root. */
export function clearRedactionRoots(): void {
  roots.clear();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The stable short hash a redacted id is printed with. */
export function idHash(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 8);
}

/** Redact record ids, data-repo paths, URL credentials and tokens in `text`. */
export function redactText(text: string, opts: { roots?: readonly string[] } = {}): string {
  if (!text) return text;
  let out = text;
  out = out.replace(URL_CREDENTIALS_RE, '$1[redacted]@');
  // A query string after a path or URL (search terms, branch names): Fastify's own messages quote `request.url`.
  out = out.replace(QUERY_STRING_RE, '$1?…');
  for (const [re, rep] of TOKEN_RES) out = out.replace(re, rep);
  const all = [...roots, ...(opts.roots ?? []).map((r) => path.resolve(r).replace(/[/\\]+$/, ''))].sort((a, b) => b.length - a.length);
  for (const root of all) {
    if (!out.includes(root)) continue;
    // The root, then optionally a first folder and the rest of the path (up to whitespace or a quote).
    out = out.replace(new RegExp(`${escapeRe(root)}(?![A-Za-z0-9._-])(?:[/\\\\]([^\\s'"\`/\\\\]*)([^\\s'"\`]*))?`, 'g'), (_m, first: string | undefined, rest: string | undefined) => {
      if (!first) return '<data-repo>';
      return rest ? `<data-repo>/${redactSegment(first)}/…` : `<data-repo>/${redactSegment(first)}`;
    });
  }
  out = out.replace(RECORD_ID_RE, (m, prefix: string) => `${prefix}-#${idHash(m)}`);
  return out;
}

/** A top-level folder name is kept (it says the record type) unless it is an id. */
function redactSegment(seg: string): string {
  return /^[a-z][a-z0-9_-]{0,30}$/.test(seg) ? seg : '…';
}

const MAX_STDERR = 300;

/** A plain, redacted object for an error: safe to log. Never the git argv or stdout. */
export function redactError(err: unknown, depth = 0): Record<string, unknown> {
  if (!(err instanceof Error)) return { type: typeof err, message: redactText(String(err)) };
  if (err instanceof GitError) {
    const stderr = redactText(err.stderr.trim()).slice(0, MAX_STDERR);
    return {
      type: 'GitError',
      code: 'git_failed',
      subcommand: err.subcommand,
      exit_code: err.exitCode,
      ...(err.signal ? { signal: err.signal } : {}),
      ...(stderr ? { stderr } : {}),
      message: `git ${err.subcommand} failed`,
    };
  }
  const out: Record<string, unknown> = { type: err.name || err.constructor?.name || 'Error', message: redactText(errorMessageWithoutContent(err)) };
  const e = err as Error & { code?: unknown; status?: unknown; statusCode?: unknown; label?: unknown };
  if (typeof e.code === 'string' || typeof e.code === 'number') out.code = typeof e.code === 'string' ? redactText(e.code) : e.code;
  if (typeof e.status === 'number') out.status = e.status;
  if (typeof e.statusCode === 'number') out.statusCode = e.statusCode;
  if (err.stack) {
    // The stack repeats the message first; keep only the frames, redacted (paths of the app are fine).
    const frames = err.stack.split('\n').filter((l) => /^\s+at /.test(l));
    out.stack = redactText([`${out.type}: ${out.message as string}`, ...frames].join('\n'));
  }
  if (depth < 2 && err.cause !== undefined) out.cause = redactError(err.cause, depth + 1);
  return out;
}

/**
 * js-yaml (via gray-matter) puts a snippet of the file — family data — into a
 * YAMLException's message; keep only its reason and position.
 */
function errorMessageWithoutContent(err: Error): string {
  const y = err as Error & { reason?: unknown; mark?: { line?: unknown; column?: unknown } };
  if (err.name === 'YAMLException' && typeof y.reason === 'string') {
    const at = y.mark && typeof y.mark.line === 'number' ? ` (line ${y.mark.line + 1}, column ${typeof y.mark.column === 'number' ? y.mark.column + 1 : '?'})` : '';
    return `YAML: ${y.reason}${at}`;
  }
  return err.message;
}

/** One redacted line for a body or a CLI message (GitError: subcommand, exit and the first stderr line). */
export function safeErrorSummary(err: unknown): string {
  if (err instanceof GitError) {
    const first = err.stderr.split('\n').map((l) => l.trim()).find((l) => l !== '');
    const how = `exit ${err.exitCode ?? '?'}${err.signal ? `, signal ${err.signal}` : ''}`;
    return `git ${err.subcommand} failed (${how})${first ? `: ${redactText(first).slice(0, 200)}` : ''}`;
  }
  const message = err instanceof Error ? errorMessageWithoutContent(err) : String(err);
  return redactText(message.split('\n')[0] ?? '').slice(0, 300);
}

const MAX_DEPTH = 8;

/**
 * Deep copy of a log value with every string redacted and every error through
 * {@link redactError}. Cycle-safe; Buffers and typed arrays are summarised by
 * length; other non-plain objects (Date, URL) go through their string form.
 */
export function redactLogValue(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === 'string') return redactText(value);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Error) return redactError(value);
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[depth]';
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return `[${(value as ArrayBufferView).byteLength} bytes]`;
  if (value instanceof Date) return value;
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => redactLogValue(v, depth + 1, seen));
  if (value instanceof Map) return redactLogValue(Object.fromEntries(value), depth + 1, seen);
  if (value instanceof Set) return redactLogValue([...value], depth + 1, seen);
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    // Class instances (URL, request objects …): their JSON or string form, redacted.
    const json = (value as { toJSON?: () => unknown }).toJSON;
    if (typeof json === 'function') return redactLogValue(json.call(value), depth + 1, seen);
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = redactLogValue(v, depth + 1, seen);
  return out;
}
