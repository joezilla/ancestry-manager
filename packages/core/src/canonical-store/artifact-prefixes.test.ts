import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { countArtifactIdPrefixes } from './artifact-prefixes.js';

/** Story 35.5 — the read-only artifact prefix count. Invented records only. */
const AR1 = 'AR-01AAAAAAAAAAAAAAAAAAAAAA01';
const AR2 = 'AR-01AAAAAAAAAAAAAAAAAAAAAA02';
const A3 = 'A-01AAAAAAAAAAAAAAAAAAAAAA03';
const file = (id: string) => `---\nid: ${id}\ntype: artifact\ndisplay_name: Reppot pocket watch\n---\n`;

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'artifact-prefixes-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(rel: string, text: string) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
}

describe('countArtifactIdPrefixes', () => {
  it('no artifacts folder counts nothing', async () => {
    expect(await countArtifactIdPrefixes(root)).toEqual({ ar: 0, legacy_a: 0, other: 0 });
  });

  it('counts AR-, legacy A- and other names in both layouts; changes no file', async () => {
    await put(`artifacts/${AR1}.md`, file(AR1));
    await put(`artifacts/2/${AR2}.md`, file(AR2));
    await put(`artifacts/${A3}.md`, file(A3));
    await put('artifacts/AR-test.md', file('AR-test'));
    await put('artifacts/README.md', 'not a record\n');
    await put(`attachment-records/AT-01AAAAAAAAAAAAAAAAAAAAAA04.md`, '---\nid: AT-01AAAAAAAAAAAAAAAAAAAAAA04\n---\n');
    expect(await countArtifactIdPrefixes(root)).toEqual({ ar: 2, legacy_a: 1, other: 1 });
    expect(await readFile(path.join(root, 'artifacts', `${A3}.md`), 'utf8')).toBe(file(A3));
  });
});
