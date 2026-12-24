import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  IndexDatabase,
  getEntityRow,
  initializeDataRepo,
  newFrontmatterBase,
  newRequestId,
  readEntity,
  SchemaValidator,
  serializeFrontmatter,
  gitInit,
  writeRepoLayout,
} from '../index.js';
import { git } from '../git/exec.js';
import { withTransaction, type TransactionContext } from './index.js';

/** Story 26.6 — writers in both layouts: an entity is never left in two places. */

const NOW = '2026-05-10T14:30:00.000Z';
const ID = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const FLAT = `people/${ID}.md`;
const BUCKET = `people/X/${ID}.md`;

const person = (name: string) => ({
  frontmatter: { ...newFrontmatterBase({ id: ID, type: 'person', schemaVersion: 1, now: NOW, by: { kind: 'human' } }), display_name: name },
  body: `# ${name}\n`,
});

describe('withTransaction across layouts (Story 26.6)', () => {
  let root: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;
  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'tx-layout-'));
    await initializeDataRepo(root);
    await gitInit(root);
    idx = await IndexDatabase.openInMemory();
  });
  afterEach(async () => {
    idx.close();
    await rm(root, { recursive: true, force: true });
  });

  const run = (fn: (tx: TransactionContext) => void | Promise<void>) =>
    withTransaction(
      {
        dataRepoRoot: root,
        index: idx,
        validator,
        meta: { operation: 'update_person', scope: 'person', summary: 's', requestId: newRequestId(), provenance: { kind: 'human' } },
        identity: { name: 't', email: 't@example.com' },
        now: () => NOW,
      },
      fn,
    );
  const exists = async (rel: string) => stat(path.join(root, rel)).then(() => true, () => false);
  const tracked = async () => (await git(root, ['ls-files'])).split('\n').filter((l) => l.startsWith('people/'));
  const reshard = async () => {
    await writeRepoLayout(root, 'bucketed-v1');
    await git(root, ['add', '-A']);
    await git(root, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qm', 'marker']);
  };

  it('flat repo (no marker): writes stay flat, exactly as today', async () => {
    expect((await run((tx) => void tx.writeEntity('person', person('A')))).ok).toBe(true);
    expect(await exists(FLAT)).toBe(true);
    expect(await exists(BUCKET)).toBe(false);
    expect(getEntityRow(idx, ID)?.file_path).toBe(path.join('people', `${ID}.md`));
  });

  it('bucketed repo: a write of a still-flat entity moves it in one commit (both paths)', async () => {
    await run((tx) => void tx.writeEntity('person', person('A')));
    await reshard();
    expect((await readEntity(root, 'person', ID)).frontmatter.display_name).toBe('A'); // read finds the flat copy
    const r = await run((tx) => void tx.writeEntity('person', person('B')));
    expect(r.ok).toBe(true);
    expect(await exists(FLAT)).toBe(false);
    expect(await exists(BUCKET)).toBe(true);
    expect(await tracked()).toEqual([BUCKET]);
    const files = (await git(root, ['show', '--no-renames', '--name-status', '--format=', 'HEAD'])).trim().split('\n').sort();
    expect(files).toEqual([`A\t${BUCKET}`, `D\t${FLAT}`].sort());
    expect(getEntityRow(idx, ID)?.file_path).toBe(path.join('people', 'X', `${ID}.md`));
    expect((await readEntity(root, 'person', ID)).frontmatter.display_name).toBe('B');
  });

  it('bucketed repo: deleting a still-flat entity removes it', async () => {
    await run((tx) => void tx.writeEntity('person', person('A')));
    await reshard();
    expect((await run((tx) => void tx.deleteEntity('person', ID))).ok).toBe(true);
    expect(await tracked()).toEqual([]);
  });

  it('a duplicate left by mistake (both layouts) is removed by the next delete', async () => {
    await run((tx) => void tx.writeEntity('person', person('A')));
    await mkdir(path.join(root, 'people', 'X'), { recursive: true });
    await writeFile(path.join(root, BUCKET), serializeFrontmatter(person('dup')));
    await git(root, ['add', '-A']);
    await git(root, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qm', 'dup']);
    expect((await run((tx) => void tx.deleteEntity('person', ID))).ok).toBe(true);
    expect(await tracked()).toEqual([]);
  });

  it('a failed transaction restores the flat copy it would have removed', async () => {
    await run((tx) => void tx.writeEntity('person', person('A')));
    await reshard();
    await mkdir(path.join(root, 'reports', 'blocker.md'), { recursive: true }); // a directory where a file write goes
    const r = await run((tx) => {
      tx.writeEntity('person', person('B'));
      tx.writeFile('reports/blocker.md', 'x');
    });
    expect(r.ok).toBe(false);
    expect(await readFile(path.join(root, FLAT), 'utf8')).toContain('display_name: A');
    expect(await exists(BUCKET)).toBe(false);
  });

  it('a marker that arrives from outside (pull, reset) is honoured by the next write — no stale cache', async () => {
    await run((tx) => void tx.writeEntity('person', person('A')));
    expect((await readEntity(root, 'person', ID)).frontmatter.display_name).toBe('A'); // layout cached as flat
    // Another clone reshards; this clone pulls: files and marker change on disk, no refresh call.
    await mkdir(path.join(root, 'people', 'X'), { recursive: true });
    await git(root, ['mv', FLAT, BUCKET]);
    await writeFile(path.join(root, '.ancestry-layout.json'), JSON.stringify({ entity_layout: 'bucketed-v1' }));
    await git(root, ['add', '-A']);
    await git(root, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qm', 'pulled reshard']);
    expect((await run((tx) => void tx.writeEntity('person', person('B')))).ok).toBe(true);
    expect(await tracked()).toEqual([BUCKET]); // not moved back to flat
    expect(await readFile(path.join(root, BUCKET), 'utf8')).toContain('display_name: B');
  });

  it('a write of an id that cannot be bucketed, in a bucketed repo, is refused as {ok:false} (never a throw)', async () => {
    await reshard();
    const odd = { ...person('A'), frontmatter: { ...person('A').frontmatter, id: 'P-U' } };
    const r = await run((tx) => void tx.writeEntity('person', odd as never));
    expect(r.ok).toBe(false);
  });

  it('a delete of a flat file whose id cannot be bucketed works in a bucketed repo', async () => {
    await reshard();
    await writeFile(path.join(root, 'people', 'P-odd_U.md'), serializeFrontmatter({ ...person('Odd'), frontmatter: { ...person('Odd').frontmatter, id: 'P-odd_U' } } as never));
    await git(root, ['add', '-A']);
    await git(root, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qm', 'odd']);
    const r = await run((tx) => void tx.deleteEntity('person', 'P-odd_U'));
    expect(r.ok).toBe(true);
    expect(await exists('people/P-odd_U.md')).toBe(false);
  });
});

