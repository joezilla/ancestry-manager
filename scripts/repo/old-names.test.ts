import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The app is called Otlet. Its earlier names (Rootline, ancestry-manager,
 * ancestry_manager, the `ANCESTRY_*` environment variables) may appear only
 * where they are history, a kept identifier, or the code that still reads
 * them for one release. Every tracked text file is checked (what CI sees;
 * a developer's untracked notes are not), and so is every file name,
 * binary files included.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const OLD_BRAND = /rootline|ancestry[-_ ]manager/i;
/** Upper case only: `ancestry_record_id` is an Ancestry.com field, not the app. */
const OLD_ENV = /\bANCESTRY_[A-Z0-9]/;
const hasOldName = (s: string) => OLD_BRAND.test(s) || OLD_ENV.test(s);

/** Whole files or folders where the old names are expected. */
const ALLOWED_PATHS: Array<{ prefix: string; why: string }> = [
  { prefix: 'CHANGELOG.md', why: 'release history' },
  { prefix: '_bmad-output/', why: 'planning history (PRD, epics, stories)' },
  { prefix: '_bmad/', why: 'BMad installer files; overrides are proposed separately' },
  { prefix: 'CLAUDE.md', why: 'edited only by the owner; names the old names on purpose (where they are still read)' },
  { prefix: 'design/design_handoff_rootline_person_profile/', why: 'design history, kept as handed over' },
  { prefix: 'docs/operating/moving-to-otlet.md', why: 'the page about moving from the old names' },
  { prefix: 'docker/unraid/ancestry-manager.xml', why: 'the old Unraid template, pointing to the new one' },
  // The old names are still read for one release:
  { prefix: 'packages/core/src/config/env-names.ts', why: 'ANCESTRY_* env fallback' },
  { prefix: 'packages/core/src/config/paths.ts', why: 'old settings file and state folder names' },
  { prefix: 'packages/core/src/config/rename-fallbacks.test.ts', why: 'tests of the fallbacks' },
  { prefix: 'packages/server/src/branch/acting-branch.ts', why: 'old branch header name' },
  { prefix: 'packages/server/src/branch/acting-branch.test.ts', why: 'test of the old header' },
  { prefix: 'packages/web/src/storage-rename.ts', why: 'old browser preference keys' },
  { prefix: 'packages/web/src/storage-rename.test.ts', why: 'test of the carry-over' },
  { prefix: 'test-support/clean-env.ts', why: 'clears old env names from test runs' },
  { prefix: 'docker/entrypoint.mjs', why: 'ANCESTRY_* env fallback in the container' },
  { prefix: 'docker/docker-compose.yml', why: 'env file fallback to the old names' },
  { prefix: 'docker/backup-appdata.sh', why: 'old env names and archive names' },
  { prefix: 'docker/smoke.sh', why: 'checks the old names carry over' },
  { prefix: 'scripts/docker/backup-appdata.test.ts', why: 'tests the old container and archive names' },
  { prefix: '.github/workflows/ci.yml', why: 'publishes the old image name too' },
  { prefix: '.gitignore', why: 'keeps ignoring the old settings file' },
  { prefix: '.dockerignore', why: 'keeps the old settings and state out of images' },
  { prefix: 'run.sh', why: 'old env-file variable name' },
  { prefix: 'packages/web/vite.config.ts', why: 'old source-map variable name' },
  { prefix: 'scripts/repo/old-names.test.ts', why: 'this test' },
];

/** Identifiers kept on purpose, allowed anywhere. */
const KEPT = [
  /ancestry-manager\.dev\/(schemas|errors)\//g, // schema $id and problem-type URIs: ids compared by code, not links
  /ghcr\.io\/joezilla\/ancestry-manager\b/g, // the old image name, still published for servers set up before the rename
  /ancestry-manager-export/g, // backup format id: older backups must still import
  /ancestry-manager-archive/g, // the old repo, renamed by hand, not ours to change
  /refs\/rootline-(gc|fetch)\//g, // git ref namespaces already in data repos
  /design_handoff_rootline_person_profile/g, // the history folder's name
  /src\/ancestry_manager/g, // the owner's local checkout folders keep their names
  /ANCESTRY_RECORD_ID_MAX/g, // an Ancestry.com record id, not the app
];

/** Tracked files; with `withNew`, also new files not yet added (and not ignored). */
function files(withNew = false): string[] {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', ...(withNew ? ['--others', '--exclude-standard'] : [])], { cwd: ROOT, encoding: 'utf8' });
  return [...new Set(out.split('\0').filter(Boolean))];
}

const allowed = (rel: string) => ALLOWED_PATHS.some((a) => (a.prefix.endsWith('/') ? rel.startsWith(a.prefix) : rel === a.prefix));

describe('old names', () => {
  it('appear only in history, kept identifiers and the fallback code', () => {
    const offenders: string[] = [];
    for (const rel of files()) {
      if (allowed(rel)) continue;
      if (hasOldName(rel.replace(/design_handoff_rootline_person_profile/, ''))) offenders.push(`${rel} (file name)`);
      let text: string;
      try {
        text = readFileSync(path.join(ROOT, rel), 'utf8');
      } catch {
        continue; // deleted in the working tree
      }
      if (text.includes('\0')) continue; // binary: its name is checked above
      text.split('\n').forEach((line, i) => {
        let rest = line;
        for (const k of KEPT) rest = rest.replace(k, '');
        if (hasOldName(rest)) offenders.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('the allowlist names only files that exist', () => {
    const all = files(true);
    const missing = ALLOWED_PATHS.filter((a) => !all.some((f) => (a.prefix.endsWith('/') ? f.startsWith(a.prefix) : f === a.prefix)));
    expect(missing).toEqual([]);
  });
});
