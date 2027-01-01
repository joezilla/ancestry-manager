import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stateDir } from '../config/paths.js';
import { onRefsChanged } from '../transaction/commit-listeners.js';
import { git } from './exec.js';
import { createBranch } from './branches.js';
import { assertSnapshotName, countShadowedSnapshotBranches, createSnapshot, deleteSnapshot, listSnapshots, snapshotSlug } from './snapshots.js';
import { commitTestPlace, makeTestRepo, testPlaceId, TEST_GIT, type TestRepo } from './test-repo.js';

/** Story 29.2 — snapshots as annotated tags. Invented names only. */
describe('snapshots', () => {
  let repo: TestRepo;
  const human = { kind: 'human' } as const;
  const rev = async (ref: string) => (await git(repo.root, ['rev-parse', ref])).trim();
  const make = (title: string, extra: Partial<Parameters<typeof createSnapshot>[1]> = {}) =>
    createSnapshot(repo.root, { title, reasoning: 'Vor dem Test.', by: 'owner', provenance: human, ...extra });

  beforeEach(async () => {
    repo = await makeTestRepo();
  });
  afterEach(async () => {
    await repo.cleanup();
  });

  it('slugs titles', () => {
    expect(snapshotSlug('Vor den DNA-Ergebnissen')).toBe('vor-den-dna-ergebnissen');
    expect(snapshotSlug('Straße nach Köln, 1890!')).toBe('strasse-nach-koln-1890');
    expect(snapshotSlug('  --Érable   ÉTÉ--  ')).toBe('erable-ete');
    expect(snapshotSlug('!!! ???')).toBe('');
    const long = snapshotSlug('ein sehr langer titel '.repeat(8));
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long).toMatch(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/);
    expect(long.endsWith('titel') || long.endsWith('langer') || long.endsWith('sehr') || long.endsWith('ein')).toBe(true);
  });

  it('review 29.10: a name deleted here but still on GitHub is refused; a new snapshot tells the sync scheduler', async () => {
    let told = 0;
    const off = onRefsChanged(repo.root, () => (told += 1));
    try {
      await make('Frühling');
      expect(told).toBe(1);
      await make('Frühling'); // the same again: exists, nothing new
      expect(told).toBe(1);
    } finally {
      off();
    }
    await deleteSnapshot(repo.root, 'fruhling', { forget: async () => undefined });
    await mkdir(stateDir(repo.root), { recursive: true });
    await writeFile(path.join(stateDir(repo.root), 'pushed-refs.json'), JSON.stringify({ version: 1, remotes: { 'origin@0123456789abcdef': { 'refs/tags/snap/fruhling': 'a'.repeat(40) } } }));
    await expect(make('Frühling')).rejects.toMatchObject({ status: 409, code: 'snapshot_exists' });
    await expect(make('Frühling')).rejects.toThrow(/still on GitHub/);
    expect((await make('Sommer')).status).toBe('created');
  });

  it('creates an annotated tag with the message, tagger and commit', async () => {
    const head = await repo.head();
    const s = await make('Vor den DNA-Ergebnissen', {
      reasoning: 'Erste Zeile.\n\nDritte Zeile.',
      by: 'Anna  Brandt',
      identity: { name: 'Anna Brandt', email: 'anna@example.invalid' },
    });
    expect(s).toMatchObject({ slug: 'vor-den-dna-ergebnissen', name: 'snap/vor-den-dna-ergebnissen', title: 'Vor den DNA-Ergebnissen', commit: head, status: 'created', created_by: 'Anna Brandt', provenance_kind: 'human' });
    expect(s.reasoning).toBe('Erste Zeile.\n\nDritte Zeile.');
    expect((await git(repo.root, ['cat-file', '-t', 'refs/tags/snap/vor-den-dna-ergebnissen'])).trim()).toBe('tag');
    const msg = await git(repo.root, ['tag', '-l', '--format=%(contents)', 'snap/vor-den-dna-ergebnissen']);
    expect(msg).toBe('Vor den DNA-Ergebnissen\n\nreasoning: |\n  Erste Zeile.\n  \n  Dritte Zeile.\nprovenance: human\ncreated_by: Anna Brandt\n');
    expect((await git(repo.root, ['tag', '-l', '--format=%(taggername) %(taggeremail)', 'snap/vor-den-dna-ergebnissen'])).trim()).toBe('Anna Brandt <anna@example.invalid>');
  });

  it('records agent provenance', async () => {
    const s = await make('Vor dem Import', { by: 'claude-desktop', provenance: { kind: 'agent', model: 'claude', version: '5', prompt_template_id: 'import-v1' } });
    expect(s.provenance_kind).toBe('agent');
    const msg = await git(repo.root, ['tag', '-l', '--format=%(contents)', 'snap/vor-dem-import']);
    expect(msg).toContain('provenance:\n  kind: agent\n  model: claude\n  version: 5\n  prompt_template_id: import-v1\ncreated_by: claude-desktop\n');
  });

  it('takes a snapshot of a branch or a commit; refuses tags as `at` and unknown refs', async () => {
    const first = await repo.head();
    await repo.write(testPlaceId(2), 'Vogel, Emil');
    expect((await make('Alt', { at: first })).commit).toBe(first);
    await createBranch(repo.root, 'hypo/bremen');
    expect((await make('Zweig', { at: 'hypo/bremen' })).commit).toBe(await rev('refs/heads/hypo/bremen'));
    await expect(make('X', { at: 'snap/alt' })).rejects.toMatchObject({ status: 400, code: 'invalid_ref' });
    await expect(make('X', { at: 'nope' })).rejects.toMatchObject({ status: 404 });
  });

  it('a repeat is `exists`; another commit or title under the slug is 409 and the tag never moves', async () => {
    const a = await make('Stand 1900');
    expect((await make('Stand 1900')).status).toBe('exists');
    const tagObject = await rev('refs/tags/snap/stand-1900');
    await repo.write(testPlaceId(2), 'Vogel, Emil');
    await expect(make('Stand 1900')).rejects.toMatchObject({ status: 409, code: 'snapshot_exists' });
    await expect(make('Stand: 1900', { at: a.commit })).rejects.toMatchObject({ status: 409, code: 'snapshot_exists' });
    expect(await rev('refs/tags/snap/stand-1900')).toBe(tagObject);
    expect(await rev('refs/tags/snap/stand-1900^{commit}')).toBe(a.commit);
  });

  it('validates title and reasoning', async () => {
    await expect(make('')).rejects.toMatchObject({ code: 'invalid_title' });
    await expect(make('!!!')).rejects.toMatchObject({ code: 'invalid_title' });
    await expect(make('a\nb')).rejects.toMatchObject({ code: 'invalid_title' });
    await expect(make('x'.repeat(201))).rejects.toMatchObject({ code: 'invalid_title' });
    await expect(make('Gut', { reasoning: '  ' })).rejects.toMatchObject({ status: 400, code: 'reasoning_required' });
    await expect(make('Gut', { reasoning: 'x'.repeat(2001) })).rejects.toMatchObject({ status: 400 });
  });

  it('lists newest first, with a lightweight tag made by hand as a fallback', async () => {
    await make('Erster');
    // Tagger dates have one-second resolution: make the second clearly newer.
    await git(repo.root, [...TEST_GIT, '-c', 'user.name=t', 'tag', '-a', 'snap/zweiter', '-m', 'Zweiter\n\nreasoning: |\n  Später.\nprovenance: human\ncreated_by: owner'], {});
    await git(repo.root, ['tag', 'snap/hand', 'HEAD']);
    const list = await listSnapshots(repo.root);
    expect(list.map((s) => s.slug).sort()).toEqual(['erster', 'hand', 'zweiter']);
    const hand = list.find((s) => s.slug === 'hand')!;
    expect(hand).toMatchObject({ title: 'hand', reasoning: null, created_by: null, provenance_kind: null, commit: await repo.head() });
    expect(list.find((s) => s.slug === 'zweiter')!.reasoning).toBe('Später.');
    for (let i = 1; i < list.length; i++) expect(list[i - 1]!.created_at >= list[i]!.created_at).toBe(true);
  });

  it('deletes through forget first; refuses unknown, bad and busy snapshots', async () => {
    await make('Weg damit');
    const forgotten: string[] = [];
    expect(await deleteSnapshot(repo.root, 'weg-damit', { forget: async (n) => void forgotten.push(n) })).toEqual({ deleted: 'snap/weg-damit' });
    expect(forgotten).toEqual(['snap/weg-damit']);
    expect(await listSnapshots(repo.root)).toEqual([]);
    await expect(deleteSnapshot(repo.root, 'weg-damit', { forget: async () => undefined })).rejects.toMatchObject({ status: 404, code: 'snapshot_not_found' });
    await expect(deleteSnapshot(repo.root, '../x', { forget: async () => undefined })).rejects.toMatchObject({ status: 400 });
    await make('Besetzt');
    const { BranchError } = await import('./branches.js');
    await expect(
      deleteSnapshot(repo.root, 'besetzt', {
        forget: async () => {
          throw new BranchError('in use', 409, 'branch_busy');
        },
      }),
    ).rejects.toMatchObject({ status: 409, code: 'snapshot_busy' });
    expect((await listSnapshots(repo.root)).map((s) => s.slug)).toEqual(['besetzt']);
  });

  it('keeps a commit made later out of the snapshot', async () => {
    const s = await make('Vorher');
    const later = await commitTestPlace(repo.root, testPlaceId(3), 'Neu, Hans');
    expect(s.commit).not.toBe(later);
    expect(await rev('refs/tags/snap/vorher^{commit}')).toBe(s.commit);
  });
  it('review 29.2: `at` is main, an existing branch or a commit SHA; never a tag, a ref path, a revision expression or an option', async () => {
    const first = await repo.head();
    await make('Erst');
    await git(repo.root, ['tag', 'v1', first]);
    await repo.write(testPlaceId(2), 'Vogel, Emil');
    expect((await make('Kurz', { at: first.slice(0, 7) })).commit).toBe(first);
    expect((await make('Haupt', { at: 'main' })).commit).toBe(await repo.head());
    for (const at of ['refs/tags/snap/erst', 'refs/heads/main', 'tags/snap/erst', 'snap/erst^{}', 'main~1', 'main^', 'HEAD@{1}', 'a:b', '-x', '--all', 'snap/erst', 'discarded/x', 'merged/y']) {
      await expect(make('Nein', { at }), at).rejects.toMatchObject({ status: 400, code: 'invalid_ref' });
    }
    // a tag's name is never resolved as a tag: no branch of that name → unknown
    await expect(make('Nein', { at: 'v1' })).rejects.toMatchObject({ status: 404, code: 'unknown_ref' });
    expect((await listSnapshots(repo.root)).map((s) => s.slug).sort()).toEqual(['erst', 'haupt', 'kurz']);
  });

  it('review 29.2: control characters are refused in the title and the reasoning (newline and tab allowed in the reasoning)', async () => {
    await expect(make('Vor\u0001her')).rejects.toMatchObject({ status: 400, code: 'invalid_title' });
    await expect(make('Vor\u0000her')).rejects.toMatchObject({ status: 400, code: 'invalid_title' });
    await expect(make('Vorher', { reasoning: 'a\u0001b' })).rejects.toMatchObject({ status: 400, code: 'invalid_reasoning' });
    await expect(make('Vorher', { reasoning: 'a\u0000b' })).rejects.toMatchObject({ status: 400, code: 'invalid_reasoning' });
    const ok = await make('Vorher', { reasoning: 'Zeile\teins\r\nZeile zwei' });
    expect(ok.reasoning).toBe('Zeile\teins\nZeile zwei');
    expect(await listSnapshots(repo.root)).toHaveLength(1);
  });

  it('review 29.2: tags under snap/ with a name that is not a slug are not listed', async () => {
    await make('Gut');
    await git(repo.root, ['tag', 'snap/Gross_Name', 'HEAD']);
    await git(repo.root, ['tag', 'snap/a/b', 'HEAD']);
    expect((await listSnapshots(repo.root)).map((s) => s.slug)).toEqual(['gut']);
  });

  it('review 29.2: `now` sets the tagger date', async () => {
    const s = await make('Datiert', { now: () => new Date('2020-05-04T03:02:01Z') });
    expect(new Date(s.created_at).toISOString()).toBe('2020-05-04T03:02:01.000Z');
  });

  it('review 29.2: counts leftover snap/ branches (shadowed names) and checks view names', async () => {
    expect(await countShadowedSnapshotBranches(repo.root)).toBe(0);
    await git(repo.root, ['branch', 'snap/alt']);
    await git(repo.root, ['branch', 'snap/noch-einer']);
    expect(await countShadowedSnapshotBranches(repo.root)).toBe(2);
    expect(() => assertSnapshotName('snap/vorher-1')).not.toThrow();
    for (const bad of ['snap/x~1', 'snap/x@{1}', 'snap/x^2', 'snap/A', 'snap/', 'snap/a/b', 'snap/-x', 'dev']) {
      expect(() => assertSnapshotName(bad), bad).toThrow(expect.objectContaining({ status: 400, code: 'invalid_ref' }));
    }
  });
});
