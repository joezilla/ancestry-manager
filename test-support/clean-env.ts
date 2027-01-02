/**
 * Story 35.15 — every Node test file (core, server, scripts) starts from a
 * clean environment: no `ANCESTRY_*` setting from the developer's shell or
 * from run.sh's `.env` (a real blob store, state folder, data repo, auth mode)
 * and no git variables that point git at another repository (a test run from
 * a git hook inherits GIT_DIR and friends). Tests that need a setting set it
 * themselves. Kept: `ANCESTRY_TEST_*`, the opt-in switches for the MinIO and
 * similar environment-gated suites.
 */
const GIT_REDIRECTS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE'];

for (const key of Object.keys(process.env)) {
  if ((key.startsWith('ANCESTRY_') && !key.startsWith('ANCESTRY_TEST_')) || GIT_REDIRECTS.includes(key)) delete process.env[key];
}
