import { randomBytes } from 'node:crypto';
import { AuthStore, warmDummyHash } from '@ancestry-manager/core';
import { LOGIN_FAILURE_WINDOW_MS } from './throttle.js';
import { createAuthRuntime, type AuthLogger, type AuthRuntime } from './plugin.js';
import type { AuthMode } from './mode.js';

/**
 * Story 27.2 — open auth.db and build the auth runtime at startup (auth mode
 * only). With no users, a one-time setup code is made and printed ONCE to
 * stderr as plain text (stdout is reserved for MCP stdio frames; the code is
 * never a structured log field). It lives only in memory: a restart makes a
 * new one, and it stops working as soon as an owner exists.
 */

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 8 Crockford base32 characters, shown as XXXX-XXXX. */
export function generateSetupCode(): string {
  const bytes = randomBytes(8);
  let s = '';
  for (const b of bytes) s += CROCKFORD[b & 31];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export interface AuthStartup {
  runtime: AuthRuntime;
  close(): void;
}

export function startAuth(args: {
  dataRepoRoot: string;
  mode: AuthMode;
  logger: AuthLogger;
  ownerCommitEmail?: string;
  /** See AuthRuntime.mcpLoopbackOnly. */
  mcpLoopbackOnly?: () => boolean;
  /** Where the setup code line goes (default process.stderr). */
  print?: (line: string) => void;
}): AuthStartup {
  const store = AuthStore.open(args.dataRepoRoot);
  store.pruneExpiredSessions();
  store.pruneAudit();
  store.pruneLoginFailures(LOGIN_FAILURE_WINDOW_MS);
  void warmDummyHash();
  let code: string | null = store.countActiveOwners() === 0 ? generateSetupCode() : null;
  const runtime = createAuthRuntime({
    store,
    mode: args.mode,
    logger: args.logger,
    setupCode: () => {
      if (code !== null && store.countActiveOwners() > 0) code = null;
      return code;
    },
    ...(args.ownerCommitEmail ? { ownerCommitEmail: args.ownerCommitEmail } : {}),
    ...(args.mcpLoopbackOnly ? { mcpLoopbackOnly: args.mcpLoopbackOnly } : {}),
  });
  const users = store.countUsers();
  args.logger.info(
    { auth: 'on', users, setup_required: code !== null, trust_proxy: args.mode.trustProxy, public_origin: args.mode.publicOrigin },
    'auth mode',
  );
  args.logger.warn({}, 'auth mode: the web app login screens arrive with Story 27.7; until then use the API and the auth:* commands');
  if (code !== null) {
    (args.print ?? ((l: string) => process.stderr.write(l)))(`\nAuth setup: open /setup and enter code ${code} (valid until an owner exists)\n\n`);
  }
  const timer = setInterval(() => {
    try {
      store.pruneExpiredSessions();
      store.pruneAudit();
      store.pruneLoginFailures(LOGIN_FAILURE_WINDOW_MS);
    } catch {
      // best effort
    }
  }, 60 * 60_000);
  timer.unref();
  return {
    runtime,
    close: () => {
      clearInterval(timer);
      store.close();
    },
  };
}
