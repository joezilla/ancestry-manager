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
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { GitError } from '../git/exec.js';
import { ARTIFACT_ID_PREFIXES, ID_PREFIXES } from '../ids/index.js';
import { redactSecrets } from './secrets.js';

const NOT_RECORD_PREFIXES = new Set(['request', 'batch']);
const RECORD_PREFIXES = [...new Set([...Object.values(ID_PREFIXES), ...ARTIFACT_ID_PREFIXES])]
  .filter((p) => !NOT_RECORD_PREFIXES.has(p))
  // Longest first, so `AR` wins over `A` and `PL` over `P`.
  .sort((a, b) => b.length - a.length);

/**
 * A record id (any entity prefix, any letter case: slugs lower-case them) with
 * its ULID. Not preceded by a letter or digit, unless that is the end of a
 * `%XX` escape (`P-…%23CO-…`, a percent-encoded fragment id).
 * Global: reset `lastIndex` or use `String.replace`.
 */
export const RECORD_ID_RE = new RegExp(`(?<!(?<!%[0-9A-Fa-f])[A-Za-z0-9])(${RECORD_PREFIXES.join('|')})-([0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26})(?![A-Za-z0-9])`, 'gi');

/**
 * Review 35.6 — the longest text redacted in full; longer text (an upload's
 * base64 in a debug line) is cut here first, so one log call stays cheap.
 */
export const MAX_REDACT_TEXT = 64 * 1024;

/** Where a registered root's paths print as: the data repo, or its state folder. */
export type RedactionRootLabel = '<data-repo>' | '<state>';

interface CompiledRoot {
  root: string;
  label: RedactionRootLabel;
  re: RegExp;
}

const roots = new Map<string, RedactionRootLabel>();
let compiled: CompiledRoot[] = [];

/** macOS and Windows file systems ignore letter case: so does the match there. */
const CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';

function normalRoot(root: string): string {
  return path.resolve(root).replace(/[/\\]+$/, '');
}

function compileRoot(root: string, label: RedactionRootLabel): CompiledRoot {
  // Not inside a longer name (`/mnt/backup/data` is not the root `/data`); then
  // optionally a separator and the rest of the line — cut at the closing quote
  // when the path was quoted (file names hold spaces and apostrophes).
  const re = new RegExp(`(?<![A-Za-z0-9._~-])${escapeRe(root)}(?![A-Za-z0-9._~-])(?:[/\\\\]([^\\r\\n]*))?`, CASE_INSENSITIVE_FS ? 'gi' : 'g');
  return { root, label, re };
}

const QUOTES = new Set(["'", '"', '`']);

/** Every path under one root in `text`, redacted (see {@link redactSegment}). */
function applyRoot(text: string, r: CompiledRoot, depth = 0): string {
  r.re.lastIndex = 0;
  return text.replace(r.re, (_m: string, tail: string | undefined, offset: number, whole: string) => {
    if (tail === undefined) return r.label;
    let pathPart = tail;
    let after = '';
    const opener = whole[offset - 1];
    if (opener !== undefined && QUOTES.has(opener)) {
      const close = tail.indexOf(opener);
      if (close >= 0) {
        pathPart = tail.slice(0, close);
        after = tail.slice(close);
      }
    }
    const sep = pathPart.search(/[/\\]/);
    const first = sep < 0 ? pathPart : pathPart.slice(0, sep);
    const rest = sep < 0 ? '' : pathPart.slice(sep);
    const seg = redactSegment(first, rest, r.label);
    let out: string;
    if (seg.first === '…') out = `${r.label}/…`;
    else if (seg.keep) {
      out = `${r.label}/${first}${seg.keep}`;
      after = rest.slice(seg.keep.length) + after;
    } else out = rest ? `${r.label}/${seg.first}/…` : `${r.label}/${seg.first}`;
    // The text after a closing quote (or a kept `.git` path) may hold this root again.
    return out + (after && depth < 8 ? applyRoot(after, r, depth + 1) : after);
  });
}

function recompile(): void {
  compiled = [...roots.entries()].sort((a, b) => b[0].length - a[0].length).map(([r, l]) => compileRoot(r, l));
}

function addRoot(root: string, label: RedactionRootLabel): boolean {
  if (root.length <= 1 || roots.get(root) === label) return false;
  roots.set(root, label);
  return true;
}

/**
 * Paths under `root` are printed as `<data-repo>/<first folder>/…` (or
 * `<state>/<file>` for the state folder). Its resolved real path (macOS
 * `/private/var`, a bind mount) is registered too when it exists; call again
 * once a root is created. Idempotent.
 */
export function registerRedactionRoot(root: string | null | undefined, label: RedactionRootLabel = '<data-repo>'): void {
  if (!root) return;
  const abs = normalRoot(root);
  let changed = addRoot(abs, label);
  try {
    changed = addRoot(normalRoot(realpathSync(abs)), label) || changed;
  } catch {
    // Not there (yet): the given path is registered.
  }
  if (changed) recompile();
}

/** Tests only: forget every registered root. */
export function clearRedactionRoots(): void {
  roots.clear();
  compiled = [];
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The stable short hash a redacted id is printed with (of the id in its canonical upper case). */
export function idHash(id: string): string {
  return createHash('sha256').update(id.toUpperCase()).digest('hex').slice(0, 8);
}

/**
 * A query string after a path or URL (`/api/search?q=…`, `https://host?t=…`)
 * is dropped: Fastify's own messages quote `request.url`. Token by token
 * (linear), never a regex that rescans a long run of slashes.
 */
const TOKEN_RE = /[^\s"'`]+/g;
function dropQueryStrings(text: string): string {
  if (!text.includes('?')) return text;
  return text.replace(TOKEN_RE, (tok) => {
    const q = tok.indexOf('?');
    if (q < 0) return tok;
    // A path or URL before the `?`, something after it.
    if (q <= 0 || q === tok.length - 1 || !tok.slice(0, q).includes('/')) return tok;
    return `${tok.slice(0, q)}?…`;
  });
}

/**
 * js-yaml quotes the offending lines of the file (`  2 | name: Anna …` and a
 * `----^` marker) in its message; a JSON.parse SyntaxError quotes the input
 * (`Unexpected token 'A', "Anna Reppot" is not valid JSON`). Both are family
 * data, whether the error is logged as an object or as a string.
 */
function dropQuotedFileContent(text: string): string {
  let out = text;
  if (out.includes(' | ')) out = out.replace(/^ *\d+ \| .*$/gm, '').replace(/^[ -]*\^$/gm, '').replace(/\n{3,}/g, '\n\n');
  if (out.includes('is not valid JSON')) out = out.replace(/"[\s\S]{0,400}?"(?:\.\.\.)? is not valid JSON/g, '"…" is not valid JSON');
  return out;
}

const GIT_FAILED_RE = /git [a-z][a-z0-9-]* failed \((?:exit|signal)[^)\n]*\)/;
const MAX_GIT_LINES = 20;
const MAX_GIT_LINE = 500;

/**
 * Review 35.6 — git's stderr names files relative to the repo
 * (`CONFLICT (content): Merge conflict in people/…`, `pathspec '…'`, indented
 * file lists), which no root matches. Each such path is cut after its first
 * folder, to the end of the line or the closing quote (file names hold
 * spaces); URLs, remotes (`host:owner/repo`) and `refs/…` stay. At most
 * {@link MAX_GIT_LINES} lines.
 */
export function redactGitStderr(stderr: string): string {
  const lines = stderr.split('\n');
  const out = lines.slice(0, MAX_GIT_LINES).map((full) => {
    // One line is bounded too (the path patterns below backtrack over a line).
    const line = full.length > MAX_GIT_LINE ? `${full.slice(0, MAX_GIT_LINE)}…` : full;
    if (/^\s+\S/.test(line)) return `${/^\s+/.exec(line)?.[0] ?? ''}…`;
    const conflict = /^(CONFLICT \([^)]*\)):/.exec(line);
    if (conflict) return `${conflict[1]}: …`;
    let l = line.replace(/'([^'\n]*)'/g, (m, inner: string) => (!inner.includes('/') || inner.includes(':') || inner.startsWith('<') || inner.startsWith('refs/') || inner.startsWith('.git/') ? m : `'${inner.split('/')[0] || ''}/…'`));
    // An unquoted relative path: its first folder, then nothing to the end of the line.
    l = l.replace(/(^|[\s(])([A-Za-z0-9_.-]+)\/(?!\/)[^'\n]*$/, (m, pre: string, first: string) => (first.includes(':') || first.startsWith('refs') ? m : `${pre}${first}/…`));
    return l;
  });
  if (lines.length > MAX_GIT_LINES) out.push(`… (${lines.length - MAX_GIT_LINES} more lines)`);
  return out.join('\n');
}

/** Redact record ids, data-repo paths, URL credentials, tokens, query strings and quoted file content in `text`. */
export function redactText(text: string, opts: { roots?: readonly string[] } = {}): string {
  if (!text) return text;
  let out = text.length > MAX_REDACT_TEXT ? `${text.slice(0, MAX_REDACT_TEXT)}…[+${text.length - MAX_REDACT_TEXT} chars]` : text;
  out = redactSecrets(out);
  out = dropQueryStrings(out);
  out = dropQuotedFileContent(out);
  const extra = (opts.roots ?? []).map((r) => compileRoot(normalRoot(r), '<data-repo>'));
  const all = extra.length ? [...compiled, ...extra].sort((a, b) => b.root.length - a.root.length) : compiled;
  for (const r of all) {
    if (!(CASE_INSENSITIVE_FS ? out.toLowerCase().includes(r.root.toLowerCase()) : out.includes(r.root))) continue;
    out = applyRoot(out, r);
  }
  // A git error's stderr: repo-relative paths too (the message may be logged as a string).
  const git = GIT_FAILED_RE.exec(out);
  if (git) {
    const cut = git.index + git[0].length;
    out = `${out.slice(0, cut)}${redactGitStderr(out.slice(cut))}`;
  }
  out = out.replace(RECORD_ID_RE, (m, prefix: string) => `${prefix.toUpperCase()}-#${idHash(m)}`);
  return out;
}

/**
 * A first folder is kept when it names a record type (`people`, `attachments`)
 * and ends there (`/people/…`, not `/anna reppot.md`); git's own folder
 * (`.git`) keeps the plain path after it (`index.lock`, `refs/heads/…`: what
 * an operator needs); a state-folder file name (`index.db`) is kept. Anything
 * else (an id, a name, a file name with spaces) is `…`.
 */
function redactSegment(first: string, rest: string, label: RedactionRootLabel): { first: string; keep?: string } {
  if (label === '<state>') return { first: /^[a-z][a-z0-9_.-]{0,40}$/.test(first) ? first : '…' };
  if (first === '.git') return { first, keep: /^\/[A-Za-z0-9._/-]{1,160}/.exec(rest)?.[0] ?? '' };
  return { first: /^[a-z][a-z0-9_-]{0,30}$/.test(first) ? first : '…' };
}

const MAX_STDERR = 300;

/** A plain, redacted object for an error: safe to log. Never the git argv or stdout. */
export function redactError(err: unknown, depth = 0): Record<string, unknown> {
  if (!(err instanceof Error)) return { type: typeof err, message: redactText(String(err)) };
  if (err instanceof GitError) {
    const stderr = redactGitStderr(redactText(err.stderr.trim())).slice(0, MAX_STDERR);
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

/**
 * One redacted line for a body or a CLI message (GitError: subcommand, exit
 * and the stderr line that says what failed: the first `fatal:`/`error:` line,
 * else the first line — ssh and git print warnings and hints before it).
 */
export function safeErrorSummary(err: unknown): string {
  if (err instanceof GitError) {
    const lines = err.stderr.split('\n').map((l) => l.trim()).filter((l) => l !== '');
    const first = lines.find((l) => /^(fatal|error):/i.test(l)) ?? lines[0];
    const how = `exit ${err.exitCode ?? '?'}${err.signal ? `, signal ${err.signal}` : ''}`;
    return `git ${err.subcommand} failed (${how})${first ? `: ${redactGitStderr(redactText(first)).slice(0, 200)}` : ''}`;
  }
  const message = err instanceof Error ? errorMessageWithoutContent(err) : String(err);
  return redactText(message.split('\n')[0] ?? '').slice(0, 300);
}

const MAX_DEPTH = 8;
/** Review 35.6 — items of one array, keys of one object, redacted in a log value; the rest are counted. */
const MAX_BREADTH = 100;

/**
 * Review 35.6 — keys whose value is a secret wherever they sit (pino's `redact`
 * paths stop at four levels): compared in lower case without `-`/`_`, so
 * `S3_SECRET_ACCESS_KEY`, `private_key` and `x-api-key` match too.
 */
const SECRET_KEY_RE = /(?:password|passwordhash|passphrase|secret|token|tokenhash|apikey|privatekey|accesskey|accesskeyid|authorization|cookie|setupcode|credentials?)$/;
export function isSecretKey(key: string): boolean {
  return SECRET_KEY_RE.test(key.toLowerCase().replace(/[-_]/g, ''));
}

/**
 * Deep copy of a log value with every string (and key) redacted, every error
 * through {@link redactError} and every secret-named key censored. Cycle-safe;
 * Buffers and typed arrays are summarised by length; Maps, Sets and objects
 * with `toJSON` (URL) by their contents; other class instances (a request, a
 * socket, an SDK client) by their class name only — never walked.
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
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_BREADTH).map((v) => redactLogValue(v, depth + 1, seen));
    if (value.length > MAX_BREADTH) items.push(`[+${value.length - MAX_BREADTH} more]`);
    return items;
  }
  if (value instanceof Map) return redactLogValue(Object.fromEntries(value), depth + 1, seen);
  if (value instanceof Set) return redactLogValue([...value], depth + 1, seen);
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    // Class instances with a JSON form (URL …): that form, redacted; anything else: its name.
    const json = (value as { toJSON?: () => unknown }).toJSON;
    if (typeof json === 'function') return redactLogValue(json.call(value), depth + 1, seen);
    return `[${(value as object).constructor?.name || 'object'}]`;
  }
  const out: Record<string, unknown> = {};
  const entries = Object.entries(value as Record<string, unknown>);
  for (const [k, v] of entries.slice(0, MAX_BREADTH)) {
    // A plain identifier can't hold an id or a path; anything else is redacted like a value.
    const key = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : redactText(k);
    out[key] = isSecretKey(k) && v !== null && v !== undefined && typeof v !== 'boolean' ? '[redacted]' : redactLogValue(v, depth + 1, seen);
  }
  if (entries.length > MAX_BREADTH) out['…'] = `+${entries.length - MAX_BREADTH} more keys`;
  return out;
}
