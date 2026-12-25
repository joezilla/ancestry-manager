import { pathToFileURL } from 'node:url';
import { parseFlags } from '../backup/cli.js';
import { fail, openAuthStore } from './shared.js';

const USAGE = 'usage: auth:list-users --repo <data repo>';

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['repo'] });
    const store = await openAuthStore(values.repo);
    try {
      const rows = store.listUsers().map((u) => store.publicUser(u));
      if (rows.length === 0) process.stdout.write('no users yet (auth mode prints a setup code at startup, or use auth:add-user)\n');
      for (const u of rows) {
        const flags = [u.status === 'disabled' ? 'disabled' : '', u.locked ? 'locked' : '', u.must_change_password ? 'must change password' : ''].filter(Boolean).join(', ');
        process.stdout.write(`${u.username.padEnd(20)} ${u.role.padEnd(7)} last login ${u.last_login_at ?? 'never'}${flags ? `  (${flags})` : ''}\n`);
      }
    } finally {
      store.close();
    }
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
