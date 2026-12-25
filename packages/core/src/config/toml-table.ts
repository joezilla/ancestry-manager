/**
 * One table of a TOML text: `key = "string"`, `key = 'string'`, `key = 123`
 * or `key = true|false` lines until the next table header. The app's config
 * (`.ancestry-manager.toml`) is small and flat, so a full TOML parser isn't
 * needed. Arrays are not supported: list settings are comma-separated strings.
 *
 * Errors name the table, line number and key, never the line's content (it
 * may hold a secret). Story 26.2 wrote this for `[blob_store]`; Story 27.2
 * made it generic for `[auth]`.
 */

export type MakeConfigError = (message: string) => Error;

const SIMPLE_ESCAPES: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Decode a TOML basic string's escapes; an unknown escape is an error (never silently mangled). */
function decodeBasic(raw: string, table: string, key: string, makeError: MakeConfigError): string {
  return raw.replace(/\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)/g, (_m, esc: string) => {
    if (esc.length > 1) {
      const cp = Number.parseInt(esc.slice(1), 16);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw makeError(`[${table}] ${key}: invalid \\${esc[0]} escape`);
      return String.fromCodePoint(cp);
    }
    const out = SIMPLE_ESCAPES[esc];
    if (out === undefined) throw makeError(`[${table}] ${key}: unsupported escape in a "…" string (use '…' for literal backslashes)`);
    return out;
  });
}

export function parseTomlTable(text: string, table: string, makeError: MakeConfigError): Record<string, string> {
  const header = new RegExp(`^\\[\\s*${escapeRe(table)}\\s*\\]\\s*(?:#.*)?$`);
  const out: Record<string, string> = {};
  let inTable = false;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();
    if (line.startsWith('[')) {
      inTable = header.test(line);
      continue;
    }
    if (!inTable || line === '' || line.startsWith('#')) continue;
    const m = /^([A-Za-z0-9_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([0-9][0-9_]*)|(true|false))\s*(?:#.*)?$/.exec(line);
    if (!m) {
      const key = /^([A-Za-z0-9_]+)\s*=/.exec(line)?.[1];
      throw makeError(`[${table}] line ${i + 1}${key ? ` (${key})` : ''} cannot be read: use key = "text", key = 'text' or key = 123 on one line`);
    }
    const [, key, dq, sq, num, bool] = m as unknown as [string, string, string | undefined, string | undefined, string | undefined, string | undefined];
    out[key] = dq !== undefined ? decodeBasic(dq, table, key, makeError) : sq !== undefined ? sq : num !== undefined ? num.replace(/_/g, '') : (bool ?? '');
  }
  return out;
}
