import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as exec from './exec.js';
import { git } from './exec.js';
import { diffBranch, diffEntity, diffFrontmatter, diffRefs, entityTypeOfId, mergeBase, resolveBranchTip, resolveDiffRef } from './diff.js';
import { TEST_GIT } from './test-repo.js';
import { referencedIds } from './merge-graph.js';

/**
 * Story 29.3 — entity diff over real temp repos. Invented names only.
 */
const id = (prefix: string, n: number) => `${prefix}-01AAAAAAAAAAAAAAAAAAAAAA${String(n).padStart(2, '0')}`;

const base = (i: string, type: string, extra: string, body = 'Notes.\n') =>
  `---\nid: ${i}\ntype: ${type}\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\n${extra}---\n\n${body}`;

const person = (i: string, name: string, extra = '', body?: string) => base(i, 'person', `display_name: ${name}\n${extra}`, body);

let root: string;

async function put(rel: string, text: string) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
}
async function del(rel: string) {
  await unlink(path.join(root, rel));
}
async function commit(msg = 'c'): Promise<string> {
  await git(root, ['add', '-A']);
  await git(root, [...TEST_GIT, 'commit', '-q', '--allow-empty', '-m', msg]);
  return (await git(root, ['rev-parse', 'HEAD'])).trim();
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'ancestry-diff-'));
  await git(root, ['init', '-q', '-b', 'main']);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe('resolveDiffRef', () => {
  it('resolves main, a branch, a tag and a SHA; refuses unsafe refs before git', async () => {
    await put(`people/${id('P', 1)}.md`, person(id('P', 1), 'Brandt, Karl'));
    const sha = await commit();
    await git(root, ['branch', 'e2e/try']);
    await git(root, ['tag', 'snap/before-dna']);
    expect((await resolveDiffRef(root, 'main')).sha).toBe(sha);
    expect((await resolveDiffRef(root, 'e2e/try')).sha).toBe(sha);
    expect((await resolveDiffRef(root, 'snap/before-dna')).sha).toBe(sha);
    expect((await resolveDiffRef(root, sha.slice(0, 10))).sha).toBe(sha);
    for (const bad of ['-x', 'a..b', 'HEAD@{1}', 'x:y', '', 'a b', 'x'.repeat(1025), 'snap/before-dna~1', 'snap/before-dna^', 'e2e/*', 'a?b', 'a[b', 'a\\b']) {
      await expect(resolveDiffRef(root, bad)).rejects.toMatchObject({ status: 400, code: 'invalid_ref' });
    }
    await expect(resolveDiffRef(root, 'no-such-branch')).rejects.toMatchObject({ status: 404, code: 'unknown_ref' });
    await expect(resolveDiffRef(root, 'snap/nope')).rejects.toMatchObject({ status: 404 });
  });

  it('a branch over 100 characters made outside the app resolves (Story 35.11)', async () => {
    await put(`people/${id('P', 1)}.md`, person(id('P', 1), 'Brandt, Karl'));
    const sha = await commit();
    const long = `e2e/${'l'.repeat(150)}`;
    await git(root, ['branch', long]);
    expect((await resolveDiffRef(root, long)).sha).toBe(sha);
    expect(await resolveBranchTip(root, long)).toBe(sha);
  });

  it('mergeBase is where the branch left main', async () => {
    await put(`people/${id('P', 1)}.md`, person(id('P', 1), 'Brandt, Karl'));
    const start = await commit();
    await git(root, ['checkout', '-q', '-b', 'b']);
    await put(`people/${id('P', 2)}.md`, person(id('P', 2), 'Brandt, Anna'));
    await commit();
    await git(root, ['checkout', '-q', 'main']);
    await put(`people/${id('P', 3)}.md`, person(id('P', 3), 'Vogel, Emil'));
    await commit();
    expect(await mergeBase(root, 'b')).toBe(start);
  });
});

describe('diffRefs summary and pages', () => {
  it('added, deleted, modified; moved (flat → bucketed) equal and with an edit; non-entity files ignored', async () => {
    const [a, b, c, d, e] = [1, 2, 3, 4, 5].map((n) => id('P', n));
    await put(`people/${b}.md`, person(b!, 'Brandt, Anna'));
    await put(`people/${c}.md`, person(c!, 'Vogel, Emil'));
    await put(`people/${d}.md`, person(d!, 'Keller, Rosa'));
    await put(`people/${e}.md`, person(e!, 'Sommer, Paul'));
    const from = await commit();
    await put(`people/${a}.md`, person(a!, 'Brandt, Karl'));
    await del(`people/${b}.md`);
    await put(`people/${c}.md`, person(c!, 'Vogel, Emil Otto'));
    await del(`people/${d}.md`);
    await put(`people/4/${d}.md`, person(d!, 'Keller, Rosa'));
    await del(`people/${e}.md`);
    await put(`people/5/${e}.md`, person(e!, 'Sommer, Paul Friedrich'));
    await put('people/README.md', 'not a record\n');
    const to = await commit();

    const page = await diffRefs(root, from, to);
    expect(page.summary).toEqual({
      total: 5,
      counts: { person: { added: 1, deleted: 1, modified: 2, moved: 1 } },
      ids: [a, b, c, d, e],
      // The moved-only record is left out of the status map.
      status: { [a!]: 'added', [b!]: 'deleted', [c!]: 'modified', [e!]: 'modified' },
    });
    const byId = Object.fromEntries(page.changes.map((x) => [x.id, x]));
    expect(byId[a!]).toMatchObject({ change: 'added', name: 'Brandt, Karl' });
    expect(byId[a!]!.body).toEqual({ hunks: ['@@ -0,0 +1,2 @@\n+\n+Notes.'] });
    expect(byId[b!]).toMatchObject({ change: 'deleted', name: 'Brandt, Anna' });
    expect(byId[c!]).toMatchObject({ change: 'modified', fields: [{ path: '/display_name', before: 'Vogel, Emil', after: 'Vogel, Emil Otto' }] });
    expect(byId[c!]!.from_path).toBeUndefined();
    expect(byId[d!]).toMatchObject({ change: 'moved', from_path: `people/${d}.md`, to_path: `people/4/${d}.md`, fields: [] });
    expect(byId[e!]).toMatchObject({ change: 'modified', from_path: `people/${e}.md`, to_path: `people/5/${e}.md` });
    expect(page.names[a!]).toBe('Brandt, Karl');
    expect(page.next_cursor).toBeNull();
  });

  it('pages with a cursor that keeps the commits after the branch moves; types and ids filter', async () => {
    const from = await commit('empty');
    await git(root, ['checkout', '-q', '-b', 'work']);
    for (let n = 1; n <= 60; n++) await put(`people/${id('P', n)}.md`, person(id('P', n), `Person ${n}`));
    for (let n = 1; n <= 60; n++) await put(`places/${id('PL', n)}.md`, base(id('PL', n), 'place', `title: Place ${n}\n`));
    await commit('many');
    const first = await diffRefs(root, from, 'work', { limit: 50 });
    expect(first.summary!.total).toBe(120);
    expect(first.changes).toHaveLength(50);
    // The branch moves on; later pages still compare the same commits.
    await put(`people/${id('P', 99)}.md`, person(id('P', 99), 'Late, Comer'));
    await commit('later');
    const second = await diffRefs(root, 'ignored', 'ignored', { cursor: first.next_cursor!, limit: 50 });
    expect(second.summary).toBeUndefined();
    expect(second.to_sha).toBe(first.to_sha);
    const third = await diffRefs(root, '', '', { cursor: second.next_cursor!, limit: 50 });
    expect(third.changes).toHaveLength(20);
    expect(third.next_cursor).toBeNull();
    const all = [...first.changes, ...second.changes, ...third.changes].map((c) => c.id);
    expect(new Set(all).size).toBe(120);
    expect(all).not.toContain(id('P', 99));

    const places = await diffRefs(root, from, first.to_sha, { types: ['place'] });
    expect(places.summary!.total).toBe(60);
    const two = await diffRefs(root, from, first.to_sha, { ids: [id('P', 3), id('PL', 4)] });
    expect(two.changes.map((c) => c.id)).toEqual([id('P', 3), id('PL', 4)]);
    // A cursor from another filter is refused.
    await expect(diffRefs(root, '', '', { cursor: first.next_cursor!, types: ['place'] })).rejects.toMatchObject({ code: 'invalid_cursor' });
    await expect(diffRefs(root, '', '', { cursor: 'garbage' })).rejects.toMatchObject({ status: 400 });
    await expect(diffRefs(root, from, 'work', { limit: 201 })).rejects.toMatchObject({ status: 400 });
  });

  it('reads all blobs of a page through one cat-file process', async () => {
    const from = await commit('empty');
    for (let n = 1; n <= 30; n++) await put(`people/${id('P', n)}.md`, person(id('P', n), `Person ${n}`));
    const to = await commit();
    const bytes = vi.spyOn(exec, 'gitBytes');
    const text = vi.spyOn(exec, 'git');
    await diffRefs(root, from, to);
    expect(bytes.mock.calls.filter((c) => c[1][0] === 'cat-file')).toHaveLength(1);
    // …and never one process per blob through git().
    expect(text.mock.calls.filter((c) => c[1].includes('cat-file'))).toHaveLength(0);
  });

  it('a file that no longer parses is reported, the rest of the page works', async () => {
    const [a, b] = [id('P', 1), id('P', 2)];
    await put(`people/${a}.md`, person(a, 'Brandt, Karl'));
    await put(`people/${b}.md`, person(b, 'Vogel, Emil'));
    const from = await commit();
    await put(`people/${a}.md`, 'no frontmatter here\n');
    await put(`people/${b}.md`, person(b, 'Vogel, Emil Otto'));
    const to = await commit();
    const page = await diffRefs(root, from, to);
    expect(page.changes[0]).toMatchObject({ id: a, parse_error: 'to', fields: [], name: 'Brandt, Karl' });
    expect(JSON.stringify(page.changes[0])).not.toContain('no frontmatter');
    expect(page.changes[1]!.fields).toHaveLength(1);
  });

  it('multibyte names frame correctly in cat-file output', async () => {
    const [a, b] = [id('P', 1), id('P', 2)];
    const from = await commit('empty');
    await put(`people/${a}.md`, person(a, 'Müller, Jürgen Größe'));
    await put(`people/${b}.md`, person(b, 'Łukasz, Żółć'));
    const to = await commit();
    const page = await diffRefs(root, from, to);
    expect(page.changes.map((c) => c.name)).toEqual(['Müller, Jürgen Größe', 'Łukasz, Żółć']);
  });

  it('an attachment record whose file was replaced shows the sha256 change', async () => {
    const at = id('AT', 1);
    const rec = (sha: string) => base(at, 'attachment', `original_filename: brief.pdf\nmime_type: application/pdf\nsha256: "${sha}"\n`);
    await put(`attachment-records/${at}.md`, rec('a'.repeat(64)));
    const from = await commit();
    await put(`attachment-records/${at}.md`, rec('b'.repeat(64)));
    const to = await commit();
    const page = await diffRefs(root, from, to);
    expect(page.changes[0]).toMatchObject({ name: 'brief.pdf', fields: [{ path: '/sha256', before: 'a'.repeat(64), after: 'b'.repeat(64) }] });
  });

  it('summarises 2,000 changed records within budget', async () => {
    const from = await commit('empty');
    await mkdir(path.join(root, 'people'), { recursive: true });
    await Promise.all(
      Array.from({ length: 2000 }, (_, n) => {
        const i = `P-01BBBBBBBBBBBBBBBBBBBB${String(n).padStart(4, '0')}`;
        return writeFile(path.join(root, 'people', `${i}.md`), person(i, `Person ${n}`));
      }),
    );
    const to = await commit('bulk');
    const t0 = performance.now();
    const page = await diffRefs(root, from, to, { limit: 1 });
    const summaryMs = performance.now() - t0;
    expect(page.summary!.total).toBe(2000);
    const t1 = performance.now();
    await diffRefs(root, from, to, { limit: 50 });
    const pageMs = performance.now() - t1;
    const factor = process.env.CI ? 3 : 1;
    expect(summaryMs, `summary took ${summaryMs.toFixed(0)} ms`).toBeLessThan(1000 * factor);
    expect(pageMs, `a page of 50 took ${pageMs.toFixed(0)} ms`).toBeLessThan(500 * factor);
  }, 60_000);
});

describe('Story 35.5 — artifact ids with either prefix', () => {
  it('an AR- artifact and an A- artifact changed on a branch both show in the branch diff', async () => {
    const artifact = (i: string, name: string) => base(i, 'artifact', `display_name: ${name}\n`);
    const [ar, a] = [id('AR', 1), id('A', 2)];
    await put(`artifacts/${ar}.md`, artifact(ar, 'Pocket watch'));
    await put(`artifacts/${a}.md`, artifact(a, 'Family bible'));
    await commit();
    await git(root, ['checkout', '-q', '-b', 'b']);
    await put(`artifacts/${ar}.md`, artifact(ar, 'Silver pocket watch'));
    await put(`artifacts/${a}.md`, artifact(a, 'Reppot family bible'));
    await commit();
    await git(root, ['checkout', '-q', 'main']);
    const page = await diffBranch(root, 'b');
    expect(page.summary.counts).toEqual({ artifact: { added: 0, deleted: 0, modified: 2, moved: 0 } });
    expect(page.summary.ids).toEqual([a, ar].sort());
  });

  it('Story 35.5 review: referencedIds counts AR- and A- artifact references (the merge graph checks both)', () => {
    const [ar, a, self] = [id('AR', 1), id('A', 2), id('PH', 3)];
    const fm = { id: self, original_artifact_id: a, items: [{ ref: ar }], note: 'not an id', other: 'AX-01AAAAAAAAAAAAAAAAAAAAAA04' };
    expect([...referencedIds(fm)].sort()).toEqual([a, ar].sort());
  });
});

describe('diffRefs review fixes', () => {
  it('skips mode-only changes, misplaced bucket files and files in another type\'s folder', async () => {
    const a = id('P', 1);
    const b = id('P', 2);
    await put(`people/${a}.md`, person(a, 'Brandt, Karl'));
    const from = await commit();
    await git(root, ['update-index', '--chmod=+x', `people/${a}.md`]);
    await git(root, [...TEST_GIT, 'commit', '-q', '-m', 'chmod']);
    await put(`people/9/${b}.md`, person(b, 'Wrong, Bucket')); // id ends in 2, not 9
    await put(`sources/${id('P', 3)}.md`, person(id('P', 3), 'Wrong, Folder'));
    const to = await commit();
    const page = await diffRefs(root, from, to);
    expect(page.summary!.total).toBe(0);
  });

  it('an updated-only change is modified with no fields; a huge body is too_large; both sides unreadable is both', async () => {
    const [a, b, c] = [id('P', 1), id('P', 2), id('P', 3)];
    await put(`people/${a}.md`, person(a, 'Brandt, Karl'));
    await put(`people/${b}.md`, person(b, 'Vogel, Emil', '', 'x\n'));
    await put(`people/${c}.md`, 'broken\n');
    const from = await commit();
    await put(`people/${a}.md`, person(a, 'Brandt, Karl').replace('updated: "2026-01-01T00:00:00Z"', 'updated: "2026-03-03T00:00:00Z"'));
    await put(`people/${b}.md`, person(b, 'Vogel, Emil', '', Array.from({ length: 5001 }, (_, i) => `line ${i}`).join('\n') + '\n'));
    await put(`people/${c}.md`, 'still broken\n');
    const to = await commit();
    const byId = Object.fromEntries((await diffRefs(root, from, to)).changes.map((x) => [x.id, x]));
    expect(byId[a!]).toMatchObject({ change: 'modified', fields: [] });
    expect(byId[a!]!.body).toBeUndefined();
    expect(byId[b!]!.body).toEqual({ too_large: true });
    expect(byId[c!]!.parse_error).toBe('both');
  });

  it('labels conclusions by their fact', async () => {
    const a = id('P', 1);
    const co = (v: string) => `conclusions:\n  - id: CO-01AAAAAAAAAAAAAAAAAAAAAA01\n    fact: born\n    value: "${v}"\n    surety: probable\n`;
    await put(`people/${a}.md`, person(a, 'Brandt, Karl', co('1850')));
    const from = await commit();
    await put(`people/${a}.md`, person(a, 'Brandt, Karl', co('1851')));
    const to = await commit();
    const [c] = (await diffRefs(root, from, to)).changes;
    expect(c).toMatchObject({ fields: [{ path: '/conclusions/CO-01AAAAAAAAAAAAAAAAAAAAAA01/value' }], item_labels: { 'CO-01AAAAAAAAAAAAAAAAAAAAAA01': 'born' } });
  });

  it('a 40-hex string is resolved, never passed through; a forged or stale cursor is invalid_cursor', async () => {
    await put(`people/${id('P', 1)}.md`, person(id('P', 1), 'Brandt, Karl'));
    const sha = await commit();
    await expect(diffRefs(root, 'f'.repeat(40), sha)).rejects.toMatchObject({ status: 404, code: 'unknown_ref' });
    const q = (await diffRefs(root, sha, sha, { limit: 1 })).next_cursor; // null: nothing changed
    expect(q).toBeNull();
    const forged = Buffer.from(JSON.stringify({ f: 'a'.repeat(40), t: 'b'.repeat(40), o: 0, q: 'x' })).toString('base64url');
    await expect(diffRefs(root, '', '', { cursor: forged })).rejects.toMatchObject({ status: 400, code: 'invalid_cursor' });
  });
});

describe('diffBranch', () => {
  it('branches only; the cursor is tied to the branch', async () => {
    await put(`people/${id('P', 1)}.md`, person(id('P', 1), 'Brandt, Karl'));
    await commit();
    await git(root, ['tag', 'snap/start']);
    for (const b of ['x/a', 'x/b']) {
      await git(root, ['checkout', '-q', '-b', b]);
      for (let n = 2; n <= 4; n++) await put(`people/${id('P', n)}.md`, person(id('P', n), `${b} ${n}`));
      await commit(b);
      await git(root, ['checkout', '-q', 'main']);
    }
    const first = await diffBranch(root, 'x/a', { limit: 1 });
    expect(first.summary!.total).toBe(3);
    await expect(diffBranch(root, 'x/b', { cursor: first.next_cursor!, limit: 1 })).rejects.toMatchObject({ code: 'invalid_cursor' });
    await expect(diffBranch(root, 'nope', { cursor: first.next_cursor!, limit: 1 })).rejects.toMatchObject({ status: 404 });
    expect((await diffBranch(root, 'x/a', { cursor: first.next_cursor!, limit: 1 })).changes).toHaveLength(1);
    await expect(diffBranch(root, 'snap/start')).rejects.toMatchObject({ status: 400, code: 'invalid_ref' });
    await expect(diffBranch(root, first.to_sha)).rejects.toMatchObject({ status: 404 });
    await expect(diffBranch(root, 'main')).rejects.toMatchObject({ status: 400 });
  });

  it('the status map: each kind, moved left out, updated-only is modified, types narrows it, kinds filters', async () => {
    const [a, b, c, d, e] = [1, 2, 3, 4, 5].map((n) => id('P', n));
    const pl = id('PL', 1);
    await put(`people/${b}.md`, person(b!, 'Brandt, Anna'));
    await put(`people/${c}.md`, person(c!, 'Vogel, Emil'));
    await put(`people/${d}.md`, person(d!, 'Keller, Rosa'));
    await put(`people/${e}.md`, person(e!, 'Sommer, Paul'));
    await commit();
    await git(root, ['checkout', '-q', '-b', 'ai/x/markers']);
    await put(`people/${a}.md`, person(a!, 'Brandt, Karl'));
    await del(`people/${b}.md`);
    await put(`people/${c}.md`, person(c!, 'Vogel, Emil').replace('updated: "2026-01-01T00:00:00Z"', 'updated: "2026-02-02T00:00:00Z"'));
    await del(`people/${d}.md`);
    await put(`people/4/${d}.md`, person(d!, 'Keller, Rosa'));
    await put(`places/${pl}.md`, base(pl, 'place', 'title: Bremen\n'));
    await commit('branch work');
    await git(root, ['checkout', '-q', 'main']);

    const first = await diffBranch(root, 'ai/x/markers', { limit: 1 });
    expect(first.summary!.status).toEqual({ [a!]: 'added', [b!]: 'deleted', [c!]: 'modified', [pl]: 'added' });
    // total, counts and ids still include the move.
    expect(first.summary!.total).toBe(5);
    expect(first.summary!.counts.person).toEqual({ added: 1, deleted: 1, modified: 1, moved: 1 });
    expect(first.summary!.ids).toContain(d);
    const later = await diffBranch(root, 'ai/x/markers', { limit: 1, cursor: first.next_cursor! });
    expect(later.summary).toBeUndefined();

    const places = await diffBranch(root, 'ai/x/markers', { types: ['place'] });
    expect(places.summary!.status).toEqual({ [pl]: 'added' });

    const deleted = await diffBranch(root, 'ai/x/markers', { kinds: ['deleted'] });
    expect(deleted.changes.map((x) => x.id)).toEqual([b]);
    expect(deleted.changes[0]!.name).toBe('Brandt, Anna');
    const addedPeople = await diffBranch(root, 'ai/x/markers', { kinds: ['added', 'modified'], types: ['person'], limit: 1 });
    expect(addedPeople.summary!.total).toBe(2);
    // A cursor is tied to its kinds.
    await expect(diffBranch(root, 'ai/x/markers', { cursor: addedPeople.next_cursor!, types: ['person'], limit: 1 })).rejects.toMatchObject({ code: 'invalid_cursor' });
    expect((await diffBranch(root, 'ai/x/markers', { cursor: addedPeople.next_cursor!, kinds: ['modified', 'added'], types: ['person'], limit: 1 })).changes).toHaveLength(1);
  });

  it('no shared history is 409; other git failures are not hidden', async () => {
    await put(`people/${id('P', 1)}.md`, person(id('P', 1), 'Brandt, Karl'));
    await commit();
    await git(root, ['checkout', '-q', '--orphan', 'lonely']);
    await commit('orphan');
    await git(root, ['checkout', '-q', 'main']);
    await expect(mergeBase(root, 'lonely')).rejects.toMatchObject({ status: 409, code: 'no_merge_base' });
  });
});

describe('diffFrontmatter', () => {
  it('matches conclusions by id and relations by kind:other_id; ignores updated*', () => {
    const p2 = id('P', 2);
    const p3 = id('P', 3);
    const before = {
      updated: '2026-01-01',
      updated_by: { kind: 'human' },
      conclusions: [
        { id: 'CO-1', fact: 'born', value: '1850' },
        { id: 'CO-2', fact: 'died', value: '1900' },
      ],
      relations: [
        { kind: 'parent', other_id: p2, surety: 'probable' },
        { kind: 'spouse', other_id: p3, surety: 'certain' },
      ],
    };
    const after = {
      updated: '2026-02-02',
      updated_by: { kind: 'agent' },
      conclusions: [
        { id: 'CO-3', fact: 'baptized', value: '1850' },
        { id: 'CO-1', fact: 'born', value: '1851' },
      ],
      relations: [
        { kind: 'spouse', other_id: p3, surety: 'certain' },
        { kind: 'parent', other_id: p2, surety: 'certain' },
      ],
    };
    expect(diffFrontmatter(before, after, 'person')).toEqual([
      { path: '/conclusions/CO-1/value', before: '1850', after: '1851' },
      { path: '/conclusions/CO-2', before: before.conclusions[1], after: null },
      { path: '/conclusions/CO-3', before: null, after: after.conclusions[0] },
      { path: `/relations/parent:${p2}/surety`, before: 'probable', after: 'certain' },
    ]);
    expect(diffFrontmatter({ updated: 'a' }, { updated: 'b' }, 'person')).toEqual([]);
  });

  it('collection sources are a set; album items also report a reorder; other arrays by position', () => {
    const [s1, s2, s3] = [1, 2, 3].map((n) => id('S', n));
    expect(diffFrontmatter({ sources: [s1, s2] }, { sources: [s2, s1] }, 'collection')).toEqual([]);
    expect(diffFrontmatter({ sources: [s1, s2] }, { sources: [s2, s3] }, 'collection')).toEqual([
      { path: `/sources/${s1}`, before: s1, after: null },
      { path: `/sources/${s3}`, before: null, after: s3 },
    ]);
    const [h1, h2, h3] = [1, 2, 3].map((n) => id('PH', n));
    expect(diffFrontmatter({ items: [h1, h2] }, { items: [h2, h1, h3] }, 'album')).toEqual([
      { path: `/items/${h3}`, before: null, after: h3 },
      { path: '/items', before: [h1, h2], after: [h2, h1, h3], change: 'reordered' },
    ]);
    expect(diffFrontmatter({ items: [h1, h2] }, { items: [h1, h2, h3] }, 'album')).toEqual([{ path: `/items/${h3}`, before: null, after: h3 }]);
    // tags have no uniqueItems in the schema, so they compare by position; nested attachment_ids in conclusions are a set.
    expect(diffFrontmatter({ tags: ['a', 'b'] }, { tags: ['b', 'a'] }, 'person')).toHaveLength(2);
    expect(
      diffFrontmatter(
        { conclusions: [{ id: 'CO-1', attachment_ids: [id('AT', 1), id('AT', 2)] }] },
        { conclusions: [{ id: 'CO-1', attachment_ids: [id('AT', 2), id('AT', 1)] }] },
        'person',
      ),
    ).toEqual([]);
    // A positional array of objects without ids.
    expect(diffFrontmatter({ x: [{ a: 1 }, { a: 2 }] }, { x: [{ a: 1 }] }, 'person')).toEqual([{ path: '/x/1', before: { a: 2 }, after: null }]);
  });

  it('dates compare by value; null and missing are the same; set members are typed and counted', () => {
    expect(diffFrontmatter({ d: new Date('1900-01-01') }, { d: new Date('1901-01-01') }, 'person')).toEqual([
      { path: '/d', before: new Date('1900-01-01'), after: new Date('1901-01-01') },
    ]);
    expect(diffFrontmatter({ d: new Date('1900-01-01') }, { d: new Date('1900-01-01') }, 'person')).toEqual([]);
    expect(diffFrontmatter({ d: new Date(0) }, { d: {} }, 'person')).toHaveLength(1);
    expect(diffFrontmatter({ x: null }, {}, 'person')).toEqual([]);
    expect(diffFrontmatter({}, { x: null }, 'person')).toEqual([]);
    const s1 = id('S', 1);
    expect(diffFrontmatter({ sources: [s1, s1] }, { sources: [s1] }, 'collection')).toEqual([{ path: `/sources/${s1}`, before: s1, after: null }]);
    expect(diffFrontmatter({ sources: [1] }, { sources: ['1'] }, 'collection')).toEqual([
      { path: '/sources/1', before: 1, after: null },
      { path: '/sources/1', before: null, after: '1' },
    ]);
  });

  it('escapes ~ and / in pointer segments; object keys in any order are equal', () => {
    expect(diffFrontmatter({ 'a/b': 1, m: { x: 1, y: 2 } }, { 'a/b': 2, m: { y: 2, x: 1 } }, 'person')).toEqual([{ path: '/a~1b', before: 1, after: 2 }]);
    expect(diffFrontmatter({ 'a~b': 1 }, {}, 'person')).toEqual([{ path: '/a~0b', before: 1, after: null }]);
  });
});

describe('diffEntity', () => {
  it('one record between two refs, in either layout; unchanged; missing at both', async () => {
    const a = id('P', 7);
    await put(`people/${a}.md`, person(a, 'Brandt, Karl', '', 'Line one.\nLine two.\n'));
    const from = await commit();
    await git(root, ['checkout', '-q', '-b', 'hypo/bremen']);
    await del(`people/${a}.md`);
    await put(`people/7/${a}.md`, person(a, 'Brandt, Karl', 'sex: male\n', 'Line one.\nLine 2.\n'));
    await commit();
    const d = await diffEntity(root, a, 'main', 'hypo/bremen');
    expect(d.from_sha).toBe(from);
    expect(d.change).toMatchObject({ change: 'modified', from_path: `people/${a}.md`, to_path: `people/7/${a}.md`, fields: [{ path: '/sex', before: null, after: 'male' }] });
    expect((d.change as { body: { hunks: string[] } }).body.hunks[0]).toContain('-Line two.\n+Line 2.');
    expect(d.names[a]).toBe('Brandt, Karl');
    expect((await diffEntity(root, a, 'main', 'main')).change).toEqual({ id: a, type: 'person', name: 'Brandt, Karl', change: 'unchanged', fields: [] });
    await expect(diffEntity(root, id('P', 8), 'main', 'hypo/bremen')).rejects.toMatchObject({ status: 404 });
    await expect(diffEntity(root, 'nope', 'main', 'main')).rejects.toMatchObject({ status: 400 });
    await expect(diffEntity(root, 'P-../x', 'main', 'main')).rejects.toMatchObject({ status: 400 });
    // An id the summary can list (the store's loose shape) can be opened too.
    await put('people/P-test.md', person('P-test', 'Test, Person'));
    await commit();
    expect((await diffEntity(root, 'P-test', from, 'hypo/bremen')).change).toMatchObject({ change: 'added', name: 'Test, Person' });
  });

  it('types from id prefixes', () => {
    expect(entityTypeOfId(id('PL', 1))).toBe('place');
    // Story 35.5: artifacts carry AR- (new) or A- (created before 35.5); both are artifacts.
    expect(entityTypeOfId(id('AR', 1))).toBe('artifact');
    expect(entityTypeOfId(id('A', 1))).toBe('artifact');
    expect(entityTypeOfId(id('AT', 1))).toBe('attachment');
    expect(entityTypeOfId(id('CO', 1))).toBeNull();
  });
});
