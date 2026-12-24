import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newFrontmatterBase, initializeDataRepo, writeEntityFile } from './write.js';
import { readEntity } from './read.js';
import { git } from '../git/exec.js';
import { gitInit } from '../git/commit.js';
import { newPersonId, newRequestId, newSourceId } from '../ids/index.js';
import { IndexDatabase } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { countAtRev } from '../backup/repo-facts.js';
import { exportArchive, importArchive } from '../backup/index.js';
import { emitGedcom7 } from '../gedcom/emitter-7.js';
import { SchemaValidator } from '../schema-validation/validator.js';
import { reshardForTests } from './reshard-for-tests.js';
import { serializeFrontmatter } from './parse-frontmatter.js';

/**
 * Story 26.6 — every folder reader in both layouts: the same repo, flat and
 * then moved into buckets, gives the same counts, index and exports.
 */

const NOW = '2026-05-10T14:30:00.000Z';
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
const person = (id: string, name: string) => ({
  frontmatter: { ...newFrontmatterBase({ id, type: 'person', schemaVersion: 1, now: NOW, by: { kind: 'human' } }), display_name: name, name: { given: name, surname: 'Test' } },
  body: '',
});

describe('folder readers in both layouts (Story 26.6)', () => {
  let root: string;
  let repo: string;
  let validator: SchemaValidator;
  const people = [newPersonId(), newPersonId(), newPersonId()];
  const source = newSourceId();

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'layout-readers-'));
    repo = path.join(root, 'repo');
    await mkdir(repo);
    await gitInit(repo);
    await initializeDataRepo(repo);
    for (const [n, id] of people.entries()) await writeEntityFile(repo, 'person', id, person(id, `P${n}`));
    await writeEntityFile(repo, 'source', source, {
      frontmatter: { ...newFrontmatterBase({ id: source, type: 'source', schemaVersion: 1, now: NOW, by: { kind: 'human' } }), title: 'S' },
      body: '',
    });
    await mkdir(path.join(repo, 'people', 'notes'), { recursive: true });
    await writeFile(path.join(repo, 'people', 'notes', 'README.md'), '# not an entity\n');
    await commit('flat');
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function commit(msg: string) {
    await git(repo, ['add', '-A']);
    await git(repo, [...ID, 'commit', '-q', '-m', msg]);
  }
  async function facts() {
    const idx = await IndexDatabase.openInMemory();
    try {
      const built = await rebuildIndex(idx, repo);
      const counted = await countAtRev(repo, 'HEAD');
      return { built, counted };
    } finally {
      idx.close();
    }
  }

  it('rebuildIndex and countAtRev agree, flat and bucketed', async () => {
    const flat = await facts();
    expect(flat.built).toEqual({ indexed: 4, errors: [] });
    expect(flat.counted.entity_counts).toMatchObject({ person: 3, source: 1 });

    expect(await reshardForTests(repo)).toBe(4);
    await commit('reshard');
    expect(await git(repo, ['ls-files', 'people'])).toMatch(/people\/[0-9A-Z]\/P-/);
    const bucketed = await facts();
    expect(bucketed.built).toEqual({ indexed: 4, errors: [] });
    expect(bucketed.counted.entity_counts).toEqual(flat.counted.entity_counts);
    for (const id of people) expect((await readEntity(repo, 'person', id)).frontmatter.id).toBe(id);
  });

  it('duplicates and misplaced files are reported, counted once / not at all, and both rules still agree', async () => {
    await reshardForTests(repo);
    const [a, b] = people as [string, string];
    // a: also left flat (duplicate); b: copied into a wrong bucket (misplaced).
    await writeFile(path.join(repo, 'people', `${a}.md`), serializeFrontmatter(person(a, 'old')));
    const wrong = b.endsWith('Z') ? 'Y' : 'Z';
    await mkdir(path.join(repo, 'people', wrong), { recursive: true });
    await writeFile(path.join(repo, 'people', wrong, `${b}.md`), serializeFrontmatter(person(b, 'stray')));
    await commit('mess');
    const { built, counted } = await facts();
    expect(built.indexed).toBe(4);
    expect(built.errors.map((e) => e.error)).toEqual([expect.stringMatching(/^duplicate of people\/[0-9A-Z]\//), expect.stringMatching(/wrong bucket/)]);
    expect(counted.entity_counts.person).toBe(3);
    expect((await readEntity(repo, 'person', a)).frontmatter.display_name).toBe('P0'); // the bucketed copy wins
  });

  it('export and import round-trip a bucketed repo (counts verified against the index)', async () => {
    await reshardForTests(repo);
    await commit('reshard');
    const out = path.join(root, 'export');
    const { manifest } = await exportArchive({ repoRoot: repo, outDir: out });
    expect(manifest.entity_counts).toMatchObject({ person: 3, source: 1 });
    const report = await importArchive({ exportDir: out, targetDir: path.join(root, 'restored') });
    expect(report.index).toMatchObject({ entities: 4, errors: 0 });
    expect(report.counts['person']).toEqual({ expected: 3, found: 3 });
  });

  it('GEDCOM 7 export finds every person, flat and bucketed', async () => {
    const emit = async () => {
      const idx = await IndexDatabase.openInMemory();
      try {
        await rebuildIndex(idx, repo);
        const r = await emitGedcom7({ dataRepoRoot: repo, index: idx, validator, requestId: newRequestId(), identity: { name: 't', email: 't@example.com' }, now: () => NOW });
        return (r.gedcom.match(/^0 @[^@]+@ INDI$/gm) ?? []).length;
      } finally {
        idx.close();
      }
    };
    expect(await emit()).toBe(3);
    await reshardForTests(repo);
    await commit('reshard');
    expect(await emit()).toBe(3);
  });
});
