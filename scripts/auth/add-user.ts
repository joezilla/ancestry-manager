import { pathToFileURL } from 'node:url';
import { checkPasswordPolicy, hashPassword, ROLES, type Role } from '@ancestry-manager/core';
import { UsageError, parseFlags } from '../backup/cli.js';
import { fail, openAuthStore, readNewPassword, readPassword, say, type PasswordReader } from './shared.js';

const USAGE = 'usage: auth:add-user --repo <data repo> --username <name> --role owner|editor|viewer [--display-name <name>]   (password: prompted, or one line on stdin)';

export async function main(argv: readonly string[], opts: { readPassword?: PasswordReader } = {}): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['repo', 'username', 'role', 'display-name'] });
    if (!values.username) throw new UsageError('--username is required');
    if (!values.role || !ROLES.includes(values.role as Role)) throw new UsageError('--role must be owner, editor or viewer');
    const store = await openAuthStore(values.repo);
    try {
      if (values.role !== 'owner' && store.countActiveOwners() === 0) throw new UsageError('there is no owner yet: create an owner first (--role owner)');
      if (store.getUserByUsername(values.username)) throw new UsageError(`user "${values.username.toLowerCase()}" already exists (use auth:set-password to reset a password)`);
      const pw = await readNewPassword(opts.readPassword ?? readPassword);
      checkPasswordPolicy(pw, values.username);
      const u = store.createUser({ username: values.username, display_name: values['display-name'] ?? values.username, role: values.role as Role, password_hash: await hashPassword(pw) });
      store.audit({ action: 'user.created', actor: 'cli', target: u.id, detail: { role: u.role } });
      say(`created ${u.role} "${u.username}"`);
    } finally {
      store.close();
    }
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
