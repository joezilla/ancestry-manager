import path from 'node:path';
import { parseTomlTable } from '@ancestry-manager/core';

/**
 * Story 28.3 — server mode (ADR-P5 decision 2, server-deployment-spec §1).
 *
 * `ANCESTRY_SERVER_MODE=on` (set by the Docker image) marks the always-on
 * instance: auth is required (on unless set; an explicit off refuses to
 * start), the state folder must be given (`ANCESTRY_STATE_DIR`), and later
 * stories add the push scheduler and the first-run setup. Without the
 * variable nothing changes (local mode).
 */

export class ServerModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServerModeError';
  }
}

export interface ServerMode {
  enabled: boolean;
  /** The environment to resolve auth from: in server mode ANCESTRY_AUTH defaults to on. */
  authEnv: Record<string, string | undefined>;
}

const ON = new Set(['on', 'true', '1', 'yes']);
const OFF = new Set(['off', 'false', '0', 'no']);

export function resolveServerMode(env: Record<string, string | undefined>, tomlText?: string): ServerMode {
  const raw = (env.ANCESTRY_SERVER_MODE ?? '').trim().toLowerCase();
  if (raw !== '' && !ON.has(raw) && !OFF.has(raw)) throw new ServerModeError(`ANCESTRY_SERVER_MODE must be on or off (got "${raw}")`);
  if (!ON.has(raw)) return { enabled: false, authEnv: env };

  const stateDir = (env.ANCESTRY_STATE_DIR ?? '').trim();
  if (stateDir === '') throw new ServerModeError('server mode needs ANCESTRY_STATE_DIR (the /state volume); the Docker image sets it');
  if (!path.isAbsolute(stateDir)) throw new ServerModeError('ANCESTRY_STATE_DIR must be an absolute path');

  const envAuth = (env.ANCESTRY_AUTH ?? '').trim().toLowerCase();
  let tomlAuth = '';
  if (tomlText) {
    try {
      tomlAuth = (parseTomlTable(tomlText, 'auth', (m) => new ServerModeError(m)).enabled ?? '').trim().toLowerCase();
    } catch {
      tomlAuth = ''; // resolveAuthMode reports a broken [auth] table with its own message
    }
  }
  const explicit = envAuth !== '' ? envAuth : tomlAuth;
  // 28.3 review: anything but an explicit "on" is refused (no spelling of "off" slips through).
  if (explicit !== '' && explicit !== 'on' && explicit !== 'true') {
    throw new ServerModeError('server mode requires auth: remove ANCESTRY_AUTH=off (or [auth] enabled = false); the server is reachable on the network');
  }
  return { enabled: true, authEnv: explicit === '' ? { ...env, ANCESTRY_AUTH: 'on' } : env };
}

/** Story 28.3 review: after auth is resolved, server mode must have it on, whatever the inputs were. */
export function assertServerModeAuth(serverMode: ServerMode, authMode: { enabled: boolean }): void {
  if (serverMode.enabled && !authMode.enabled) throw new ServerModeError('server mode requires auth, but auth resolved to off; check ANCESTRY_AUTH and [auth] enabled');
}
