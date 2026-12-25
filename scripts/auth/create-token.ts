import { pathToFileURL } from 'node:url';
import { cleanTokenName, effectiveScopes, issueToken, parseExpiryDays, parseScopes } from '@ancestry-manager/core';
import { UsageError, parseFlags } from '../backup/cli.js';
import { fail, openAuthStore, say } from './shared.js';

const USAGE =
  'usage: auth:create-token --repo <data repo> --username <name> --name <token name> [--scopes read,write,approve] [--expires-days 30|90|365|none]   (prints the token once on stdout)';

/** Story 27.4 — create a personal token from the shell (the headless way to make the first one). */
export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['repo', 'username', 'name', 'scopes', 'expires-days'] });
    if (!values.username) throw new UsageError('--username is required');
    const name = cleanTokenName(values.name ?? '');
    if (name instanceof Error) throw new UsageError(`--name: ${name.message}`);
    const scopes = parseScopes((values.scopes ?? 'read').split(',').map((s) => s.trim()).filter(Boolean));
    if (scopes instanceof Error) throw new UsageError(`--scopes: ${scopes.message}`);
    const rawDays = values['expires-days'];
    const days = parseExpiryDays(rawDays === undefined ? undefined : rawDays === 'none' ? 'none' : Number(rawDays));
    if (days instanceof Error) throw new UsageError(`--expires-days: ${days.message}`);
    const store = await openAuthStore(values.repo);
    try {
      const u = store.getUserByUsername(values.username);
      if (!u) throw new UsageError(`no user "${values.username.toLowerCase()}" (auth:list-users shows them)`);
      if (u.status !== 'active') throw new UsageError(`user "${u.username}" is disabled; a token for them would never work`);
      if (effectiveScopes(scopes, u.role).length !== scopes.length) throw new UsageError(`--scopes: a ${u.role} can be granted at most ${effectiveScopes(['read', 'write', 'approve'], u.role).join(',')}`);
      if (days === null && u.role !== 'owner') throw new UsageError('--expires-days none: only an owner can have a token without expiry');
      const { plain, row } = issueToken(store, { userId: u.id, name, scopes, expiresDays: days });
      store.audit({ action: 'token.created', actor: 'cli', target: row.id, detail: { name, scopes, hint: row.hint, expires_at: row.expires_at } });
      say(`created token "${name}" for ${u.username} (${scopes.join(', ')}${row.expires_at ? `, expires ${row.expires_at}` : ', no expiry'}); it is shown once, below`);
      process.stdout.write(`${plain}\n`);
    } finally {
      store.close();
    }
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
