import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Story 35.19 (+ code review) — the dependency-hygiene settings stay as
 * decided: Dependabot groups only minor/patch updates and never proposes a
 * Node major for the image; third-party actions are SHA-pinned; the audit
 * gate is `--prod --audit-level high` with retries; fluent-ffmpeg stays gone.
 * Plain text checks (no YAML parser dependency).
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string): string => readFileSync(path.join(ROOT, p), 'utf8');

/** The block of one `- package-ecosystem: <name>` entry in dependabot.yml. */
function ecosystem(yml: string, name: string): string {
  const start = yml.indexOf(`- package-ecosystem: ${name}`);
  expect(start, `dependabot entry ${name}`).toBeGreaterThanOrEqual(0);
  const next = yml.indexOf('- package-ecosystem:', start + 1);
  return yml.slice(start, next === -1 ? undefined : next);
}

describe('dependency hygiene (Story 35.19)', () => {
  const dependabot = read('.github/dependabot.yml');
  const ci = read('.github/workflows/ci.yml');

  it('Dependabot: every entry targets dev; npm and actions group only minor and patch updates', () => {
    for (const name of ['npm', 'docker', 'github-actions']) {
      expect(ecosystem(dependabot, name)).toMatch(/target-branch: dev/);
    }
    expect(ecosystem(dependabot, 'npm')).toMatch(/update-types: \[minor, patch\]/);
    expect(ecosystem(dependabot, 'github-actions')).toMatch(/update-types: \[minor, patch\]/);
  });

  it('Dependabot: the docker entry never proposes a Node major', () => {
    const docker = ecosystem(dependabot, 'docker');
    expect(docker).toMatch(/dependency-name: node\s+update-types: \['version-update:semver-major'\]/);
  });

  it('CI: third-party actions are pinned to a full commit SHA with the version in a comment', () => {
    const uses = [...ci.matchAll(/uses:\s*(\S+)(.*)$/gm)].map((m) => ({ ref: m[1]!, rest: m[2]! }));
    const thirdParty = uses.filter((u) => !u.ref.startsWith('actions/'));
    expect(thirdParty.length).toBeGreaterThan(0);
    for (const u of thirdParty) {
      expect(u.ref, u.ref).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
      expect(u.rest, u.ref).toMatch(/#\s*v\d+\.\d+\.\d+/);
    }
  });

  it('CI: the audit gate checks runtime dependencies at high, with retries and a time limit', () => {
    const step = ci.slice(ci.indexOf('- name: Audit runtime dependencies'));
    const block = step.slice(0, step.indexOf('\n      - ', 1));
    expect(block).toMatch(/pnpm audit --prod --audit-level high/);
    expect(block).toMatch(/timeout-minutes: \d+/);
    expect(block).toMatch(/for attempt in 1 2 3/);
    expect(block).toMatch(/exit 1/);
  });

  it('fluent-ffmpeg stays gone from manifests and current docs', () => {
    for (const p of [
      'package.json',
      'packages/server/package.json',
      'docs/operating/running-natively.md',
      'docs/operating/running-with-docker.md',
      'packages/schema/spec/json-schema/attachment.schema.json',
    ]) {
      expect(read(p), p).not.toContain('fluent-ffmpeg');
    }
    // pnpm-workspace.yaml may name it only as history (why the @types/node override was added).
    for (const line of read('pnpm-workspace.yaml').split('\n').filter((l) => l.includes('fluent-ffmpeg'))) {
      expect(line).toMatch(/removed in Story 35\.19/);
    }
  });
});
