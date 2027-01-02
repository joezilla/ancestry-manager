/**
 * Environment variables before the rename to Otlet were called `ANCESTRY_*`;
 * they are `OTLET_*` now. For one release the old names still work: at start,
 * every `ANCESTRY_<X>` is copied to `OTLET_<X>` when that is not set, and each
 * old name gets one warning (the name only, never the value). When both are
 * set, the new name wins and the old one is reported as ignored. An empty or
 * blank value counts as unset on either side, as everywhere else in the app:
 * an empty new name does not block the old one, and an empty old name is
 * neither copied nor warned about.
 *
 * Runs once per process, first thing when `@otlet/core` loads (see
 * `index.ts`), so every reader below sees only the new names. The container
 * entrypoint calls this same function before it applies the image's defaults,
 * so an old name still overrides them.
 */

export const PRE_OTLET_ENV_PREFIX = 'ANCESTRY_';
export const ENV_PREFIX = 'OTLET_';

export interface EnvRenameReport {
  /** Old names whose value was taken over by the new name. */
  copied: Array<{ from: string; to: string }>;
  /** Old names that were ignored because the new name is set too. */
  ignored: Array<{ from: string; to: string }>;
}

type Env = Record<string, string | undefined>;

const warned = new Set<string>();

/** The new name for an old `ANCESTRY_*` name. */
export function otletEnvName(oldName: string): string {
  return `${ENV_PREFIX}${oldName.slice(PRE_OTLET_ENV_PREFIX.length)}`;
}

/**
 * Copy old `ANCESTRY_*` values to their `OTLET_*` names in `env` (in place)
 * and warn once per old name through `warn`.
 */
export function applyPreOtletEnvNames(env: Env = process.env, warn: (message: string) => void = defaultWarn): EnvRenameReport {
  const report: EnvRenameReport = { copied: [], ignored: [] };
  for (const from of Object.keys(env).sort()) {
    if (!from.startsWith(PRE_OTLET_ENV_PREFIX) || from.length === PRE_OTLET_ENV_PREFIX.length) continue;
    const value = env[from];
    if (isUnset(value)) continue;
    const to = otletEnvName(from);
    // Equal values: an earlier copy (the container entrypoint) already took it over.
    if (isUnset(env[to]) || env[to] === value) {
      env[to] = value;
      report.copied.push({ from, to });
      if (!warned.has(from)) warn(`warning: ${from} is an old name; rename it to ${to} (the old name is read for one more release)`);
    } else {
      report.ignored.push({ from, to });
      if (!warned.has(from)) warn(`warning: ${from} is an old name and is ignored because ${to} is set; remove ${from}`);
    }
    warned.add(from);
  }
  return report;
}

function isUnset(v: string | undefined): boolean {
  return v === undefined || v.trim() === '';
}

function defaultWarn(message: string): void {
  process.stderr.write(`${message}\n`);
}

/** Test hook: warn again for names already reported. */
export function resetEnvNameWarningsForTests(): void {
  warned.clear();
}
