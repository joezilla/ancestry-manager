// Build information stamped into the web bundle and the server at build time:
// version (git describe), commit and the build time. Used by
// packages/web/vite.config.ts and packages/server/scripts/write-build-info.mjs.
//
// In Docker and CI there is no .git in the build context, so the values come
// from APP_VERSION, APP_REVISION and APP_BUILD_TIME (docker/Dockerfile build
// args). Outside git, the package version stands in.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function git(args) {
  try {
    return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null;
  } catch {
    return null;
  }
}

/** @returns {{ version: string, revision: string | null, built_at: string }} */
export function computeBuildInfo(env = process.env) {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const fromEnv = (k) => (env[k] && env[k].trim() && env[k].trim() !== 'local' ? env[k].trim() : null);
  return {
    version: fromEnv('APP_VERSION') ?? git(['describe', '--tags', '--always', '--dirty']) ?? pkg.version,
    revision: fromEnv('APP_REVISION') ?? git(['rev-parse', '--short', 'HEAD']),
    built_at: fromEnv('APP_BUILD_TIME') ?? new Date().toISOString(),
  };
}
