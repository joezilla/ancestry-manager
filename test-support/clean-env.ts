/**
 * Story 35.15 — every Node test file (schema, core, server, scripts, and the
 * web project's Node side) starts from a clean environment: no `OTLET_*`
 * (or old-name `ANCESTRY_*`, which `@otlet/core` would copy over) setting from the developer's shell or from run.sh's `.env` (a real blob
 * store, state folder, data repo, auth mode) and no git variables that point
 * git at another repository or change what it records (a test run from a git
 * hook inherits GIT_DIR, the author/committer identity and `-c` settings).
 * Tests that need a setting set it themselves.
 *
 * Kept: `OTLET_TEST_*`, the opt-in switches for the MinIO and similar
 * environment-gated suites (a new gated suite must use that prefix, or this
 * file silently turns it off), and `GIT_CONFIG_GLOBAL`/`GIT_CONFIG_SYSTEM`
 * (how CI or a developer supplies the git identity tests commit with).
 */
const GIT_REDIRECTS = new Set([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_CEILING_DIRECTORIES',
  'GIT_QUARANTINE_PATH',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
]);
/** Inherited identity and dates (git exports them to hooks) and `GIT_CONFIG_KEY_n`/`VALUE_n` pairs. */
const GIT_PATTERNS = [/^GIT_(AUTHOR|COMMITTER)_/, /^GIT_CONFIG_(KEY|VALUE)_\d+$/];

for (const key of Object.keys(process.env)) {
  const app = /^(OTLET|ANCESTRY)_/.test(key) && !/^(OTLET|ANCESTRY)_TEST_/.test(key);
  const git = GIT_REDIRECTS.has(key) || GIT_PATTERNS.some((re) => re.test(key));
  if (app || git) delete process.env[key];
}
