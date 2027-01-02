import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from './prefix-check.js';

/** Story 35.5 — `artifacts:prefix-check` prints counts only and changes nothing. Invented records. */
describe('artifacts:prefix-check CLI', () => {
  let repo: string;
  const out: string[] = [];
  const AR1 = 'AR-01AAAAAAAAAAAAAAAAAAAAAA01';
  const A2 = 'A-01AAAAAAAAAAAAAAAAAAAAAA02';
  const file = (id: string) => `---\nid: ${id}\ntype: artifact\ndisplay_name: Reppot pocket watch\n---\n`;
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-artifact-prefix-cli-'));
    await mkdir(path.join(repo, 'artifacts', '2'), { recursive: true });
    await writeFile(path.join(repo, 'artifacts', `${AR1}.md`), file(AR1));
    await writeFile(path.join(repo, 'artifacts', '2', `${A2}.md`), file(A2));
    out.length = 0;
    vi.spyOn(process.stdout, 'write').mockImplementation((s) => (out.push(String(s)), true));
    vi.spyOn(process.stderr, 'write').mockImplementation((s) => (out.push(String(s)), true));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    await rm(repo, { recursive: true, force: true });
  });

  it('counts AR- and legacy A- artifacts; prints no ids or names; leaves files alone', async () => {
    await main(['--repo', repo]);
    const all = out.join('');
    const json = JSON.parse(all.slice(all.indexOf('{'), all.lastIndexOf('}') + 1));
    expect(json).toEqual({ ar: 1, legacy_a: 1, other: 0 });
    expect(all).not.toContain('01AAAAAAAAAAAAAAAAAAAAAA0');
    expect(all).not.toContain('Reppot');
    expect(await readFile(path.join(repo, 'artifacts', '2', `${A2}.md`), 'utf8')).toBe(file(A2));
  });

  it('Story 35.5 review: refuses a directory that is not a data repo instead of reporting zero', async () => {
    const empty = await mkdtemp(path.join(tmpdir(), 'ancestry-artifact-prefix-notrepo-'));
    try {
      await main(['--repo', empty]);
      const all = out.join('');
      expect(all).toContain('does not look like a data repo');
      expect(all).not.toContain('"ar"');
      expect(process.exitCode).not.toBe(0);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });

  it('refuses a missing --repo', async () => {
    await main([]);
    expect(out.join('')).toContain('--repo is required');
  });
});
