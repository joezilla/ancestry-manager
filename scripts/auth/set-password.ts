import { pathToFileURL } from 'node:url';
import { checkPasswordPolicy, hashPassword } from '@ancestry-manager/core';
import { UsageError, parseFlags } from '../backup/cli.js';
import { fail, openAuthStore, readNewPassword, readPassword, say, type PasswordReader } from './shared.js';

const USAGE = 'usage: auth:set-password --repo <data repo> --username <name>   (password: prompted, or one line on stdin)';

/** Recovery: set a user's password, clear any lock, and end their sessions. */
export async function main(argv: readonly string[], opts: { readPassword?: PasswordReader } = {}): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['repo', 'username'] });
    if (!values.username) throw new UsageError('--username is required');
    const store = await openAuthStore(values.repo);
    try {
      const u = store.getUserByUsername(values.username);
      if (!u) throw new UsageError(`no user "${values.username.toLowerCase()}" (auth:list-users shows them)`);
      const pw = await readNewPassword(opts.readPassword ?? readPassword);
      checkPasswordPolicy(pw, u.username);
      store.setPassword(u.id, await hashPassword(pw), false);
      const ended = store.deleteSessionsForUser(u.id);
      // 27.4 review (owner's decision): a reset ends the user's tokens too.
      const revoked = store.revokeAllTokens(u.id);
      store.audit({ action: 'password.reset', actor: 'cli', target: u.id, detail: { tokens_revoked: revoked } });
      say(`password set for "${u.username}"; lock cleared; ${ended} session(s) ended; ${revoked} token(s) revoked`);
    } finally {
      store.close();
    }
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
