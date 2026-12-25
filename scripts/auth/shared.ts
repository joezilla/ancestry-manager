import path from 'node:path';
import { AuthStore, AuthStoreError, PasswordPolicyError } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { UsageError, fail as failBase, say as sayBase } from '../backup/cli.js';
import { assertDataRepo } from '../blobs/store-cli.js';

/**
 * Story 27.2 — shared bits of the `auth:*` commands. They open auth.db directly
 * (WAL: safe while the server runs) and write audit rows with actor `cli`.
 * Passwords are never taken as arguments: a prompt without echo on a terminal,
 * else one line from stdin.
 */

export const say = (m: string): void => sayBase(m, 'auth');
export function fail(err: unknown, usage: string): void {
  if (err instanceof AuthStoreError || err instanceof PasswordPolicyError) {
    process.stderr.write(`[auth] ${err.message}\n`);
    process.exitCode = 1;
    return;
  }
  failBase(err, usage, 'auth');
}

export async function openAuthStore(repoFlag: string | undefined): Promise<AuthStore> {
  if (!repoFlag) throw new UsageError('--repo <data repo> is required');
  const repo = path.resolve(expandHome(repoFlag));
  await assertDataRepo(repo);
  return AuthStore.open(repo);
}

export type PasswordReader = (prompt: string) => Promise<string>;

/** Read a password: no echo on a TTY, else one line from stdin. */
export const readPassword: PasswordReader = async (prompt) => {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    let data = '';
    for await (const chunk of stdin) {
      data += String(chunk);
      if (data.includes('\n')) break;
    }
    return data.split(/\r?\n/)[0] ?? '';
  }
  process.stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let pw = '';
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stderr.write('\n');
          resolve(pw);
          return;
        }
        if (c === '\u0003' || c === '\u0004') {
          // Ctrl-C / Ctrl-D: stop reading so the process can exit.
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stderr.write('\n');
          reject(new UsageError('cancelled'));
          return;
        }
        if (c === '\u001b') break; // an escape sequence (arrow keys): ignore the rest of this chunk
        if (c === '\u007f' || c === '\b') pw = pw.slice(0, -1);
        else if (c >= ' ') pw += c; // other control characters are never part of a password
      }
    };
    stdin.on('data', onData);
  });
};

/** Ask twice on a terminal (they must match); once when piped. */
export async function readNewPassword(read: PasswordReader): Promise<string> {
  const pw = await read('New password: ');
  if (process.stdin.isTTY) {
    const again = await read('Repeat it: ');
    if (again !== pw) throw new UsageError('the two passwords differ');
  }
  return pw;
}
