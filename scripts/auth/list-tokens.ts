import { pathToFileURL } from 'node:url';
import { tokenRecord } from '@ancestry-manager/core';
import { parseFlags } from '../backup/cli.js';
import { fail, openAuthStore } from './shared.js';

const USAGE = 'usage: auth:list-tokens --repo <data repo> [--username <name>]';

/** Story 27.4 — list personal tokens (hints only, never values). */
export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['repo', 'username'] });
    const store = await openAuthStore(values.repo);
    try {
      const users = new Map(store.listUsers().map((u) => [u.id, u]));
      const rows = values.username ? store.listTokens(store.getUserByUsername(values.username)?.id ?? '-') : store.listAllTokens();
      if (rows.length === 0) process.stdout.write('no tokens\n');
      for (const r of rows) {
        const u = users.get(r.user_id);
        const rec = tokenRecord(r, u?.role, u?.username);
        const state = rec.revoked_at ? 'revoked' : rec.expires_at && rec.expires_at <= new Date().toISOString() ? 'expired' : 'active';
        process.stdout.write(
          `${rec.id}  ${(u?.username ?? '?').padEnd(16)} ${rec.name.padEnd(24)} …${rec.hint}  ${rec.effective_scopes.join(',').padEnd(18)} ${state}  last used ${rec.last_used_at ?? 'never'}\n`,
        );
      }
    } finally {
      store.close();
    }
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
