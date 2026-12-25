import { pathToFileURL } from 'node:url';
import { UsageError, parseFlags } from '../backup/cli.js';
import { fail, openAuthStore, say } from './shared.js';

const USAGE = 'usage: auth:revoke-token --repo <data repo> --id TK-…';

/** Story 27.4 — revoke a personal token now. */
export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['repo', 'id'] });
    if (!values.id || !/^TK-[0-9A-HJKMNP-TV-Z]{26}$/.test(values.id)) throw new UsageError('--id must be a token id (TK-…; auth:list-tokens shows them)');
    const store = await openAuthStore(values.repo);
    try {
      const row = store.getToken(values.id);
      if (!row) throw new UsageError(`no token ${values.id}`);
      if (store.revokeToken(row.id)) {
        store.audit({ action: 'token.revoked', actor: 'cli', target: row.id, detail: { hint: row.hint, owner_id: row.user_id } });
        say(`revoked ${row.id} ("${row.name}")`);
      } else say(`${row.id} was already revoked`);
    } finally {
      store.close();
    }
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
