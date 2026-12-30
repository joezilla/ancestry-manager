/**
 * Rootline 2.0, Story 32.6 — the server the Playwright checks run against: the
 * real app (built web + server) on an empty scratch data repo in a temp folder.
 * Never the owner's data. `global-setup.ts` fills it with invented records.
 *
 * Needs `pnpm build` first (the server serves packages/web/dist).
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = mkdtempSync(path.join(tmpdir(), 'rootline-e2e-'));
const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
git('init', '-q', '-b', 'main');
git('-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init');

const child = spawn('npx', ['tsx', 'src/index.ts'], {
  cwd: path.resolve(here, '../../server'),
  env: { ...process.env, ANCESTRY_DATA_REPO_ROOT: repo, PORT: process.env.E2E_PORT ?? '3997' },
  // Request logs stay quiet; errors still show.
  stdio: ['ignore', 'ignore', 'inherit'],
});

const stop = () => {
  child.kill('SIGTERM');
  rmSync(repo, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => {
  rmSync(repo, { recursive: true, force: true });
  process.exit(code ?? 0);
});
