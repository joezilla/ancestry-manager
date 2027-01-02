import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getEntityRow, readEntity } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, makeHarnessTemplate, PROV, type Harness, type HarnessTemplate } from '../mcp-tools/test-harness.js';
import { nextPeople } from '../operations/collections.js';
import { plainExcerpt } from './read.js';

/**
 * Collections of sources and people on sources: the MCP tools (through a real
 * MCP client), staging and batches, re-runs, and the web app's direct path.
 */
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-collections-v1' };
type Body = Record<string, unknown>;

describe('collections and people on sources', () => {
  let h: Harness;
  let app: FastifyInstance;
  let anna: string;
  let karl: string;
  const letters: string[] = [];

  const approve = async (r: { ok: boolean; body: Body }) => {
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    expect(r.body.status).toBe('staged');
    const res = await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
    expect(res.ok, JSON.stringify(res.body)).toBe(true);
    return res;
  };
  const mcp = (name: string, args: Body) => h.call(name, { ...args, _provenance: PROV });
  const direct = async (op: string, payload: Body) => {
    const r = await app.inject({ method: 'POST', url: `/api/${op}`, headers: UI, payload: { ...payload, direct_execute: true } });
    return { status: r.statusCode, body: r.json() as Body };
  };
  const get = async (url: string) => (await app.inject({ method: 'GET', url })).json() as Body;
  const ids = (type: string) => h.call('query', { type }).then((r) => (r.body.rows as Array<{ id: string; display_name: string }>));
  const pending = async () => (await h.call('list_staged_writes', { status: 'proposed' })).body.rows as unknown[];
  const sourceFile = async (id: string) => {
    const row = getEntityRow(h.ctx.index, id)!;
    return readFile(path.join(h.ctx.dataRepoRoot, row.file_path), 'utf8');
  };

  /**
   * Built once through the real tools: Anna and Karl, and three letters (two
   * dated). Each test starts from a copy of that archive and its index.
   */
  let template: HarnessTemplate;
  let seeded: { anna: string; karl: string; letters: string[] };
  beforeAll(async () => {
    template = await makeHarnessTemplate(async (t) => {
      h = t;
      await approve(await mcp('create_person', { display_name: 'Anna Beispiel' }));
      await approve(await mcp('create_person', { display_name: 'Karl Muster' }));
      const people = await ids('person');
      const out = { anna: people.find((p) => p.display_name === 'Anna Beispiel')!.id, karl: people.find((p) => p.display_name === 'Karl Muster')!.id, letters: [] as string[] };
      for (const [title, date] of [['Brief 1923', '1923-04-12'], ['Brief 1898', '1898-11-02'], ['Brief ohne Datum', null]] as const) {
        await approve(await mcp('create_source', { title, source_type: 'letter' }));
        const id = (await ids('source')).find((s) => s.display_name === title)!.id;
        if (date) await approve(await mcp('update_source_metadata', { source_id: id, frontmatter: { document_date: { precision: 'exact', value: date, surety: 'high' } } }));
        out.letters.push(id);
      }
      seeded = out;
    });
  });
  afterAll(async () => {
    await template?.dispose();
  });

  beforeEach(async () => {
    h = await makeHarness({ template });
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    anna = seeded.anna;
    karl = seeded.karl;
    letters.length = 0;
    letters.push(...seeded.letters);
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('MCP: create a collection (staged, private, agent provenance); a re-run never makes a second one', async () => {
    const r = await mcp('create_collection', { title: 'Familienbriefe', description: 'Briefe 1898–1982.' });
    expect(r.body).toMatchObject({ status: 'staged' });
    // re-run while the first is still waiting for review
    const again = await mcp('create_collection', { title: 'familienbriefe ' });
    expect(again.body).toMatchObject({ status: 'already_proposed', request_id: r.body.request_id });
    expect(await pending()).toHaveLength(1);
    await approve(r);
    const list = (await h.call('list_collections', {})).body.collections as Array<Body>;
    expect(list).toHaveLength(1);
    const cid = list[0]!.id as string;
    const fm = (await readEntity(h.ctx.dataRepoRoot, 'collection', cid)).frontmatter as Body;
    expect(fm).toMatchObject({ title: 'Familienbriefe', visibility: 'private', sources: [], created_by: { kind: 'agent', model: PROV.model, prompt_template_id: PROV.prompt_template_id } });
    // re-run after approval: the existing collection comes back, nothing is staged
    const third = await mcp('create_collection', { title: 'Familienbriefe' });
    expect(third.body).toMatchObject({ status: 'exists', collection_id: cid });
    expect(await pending()).toHaveLength(0);
    // same title elsewhere (inside it) is fine
    expect((await mcp('create_collection', { title: 'Familienbriefe', parent_id: cid })).body).toMatchObject({ status: 'staged' });
  });

  it('MCP: add and remove sources; sources are never modified; re-runs are unchanged or already proposed', async () => {
    const cid = (await direct('create_collection', { title: 'Briefe' })).body.collection_id as string;
    const before = await Promise.all(letters.map(sourceFile));
    const add = await mcp('update_collection_items', { collection_id: cid, add_sources: letters });
    expect(add.body.status).toBe('staged');
    expect((await mcp('update_collection_items', { collection_id: cid, add_sources: letters })).body).toMatchObject({ status: 'already_proposed', request_id: add.body.request_id });
    await approve(add);
    const rerun = await mcp('update_collection_items', { collection_id: cid, add_sources: letters });
    expect(rerun.body).toMatchObject({ status: 'unchanged' });
    expect(await pending()).toHaveLength(0);
    // sorted by document date, undated last
    const got = (await h.call('get_collection', { collection_id: cid })).body;
    expect((got.sources as Body[]).map((s) => [s.title, s.date])).toEqual([
      ['Brief 1898', '1898-11-02'],
      ['Brief 1923', '1923-04-12'],
      ['Brief ohne Datum', null],
    ]);
    expect(got.filters).toMatchObject({ years: [{ year: 1898, count: 1 }, { year: 1923, count: 1 }], undated: 1 });
    // remove one; the source and its file stay exactly as they were
    await approve(await mcp('update_collection_items', { collection_id: cid, remove_sources: [letters[0]] }));
    expect((await h.call('get_collection', { collection_id: cid })).body.total).toBe(2);
    expect(await Promise.all(letters.map(sourceFile))).toEqual(before);
    expect(getEntityRow(h.ctx.index, letters[0]!)?.type).toBe('source');
    // removing what is not there changes nothing
    expect((await mcp('update_collection_items', { collection_id: cid, remove_sources: [letters[0]] })).body).toMatchObject({ status: 'unchanged' });
    // a source that does not exist is refused
    const bad = await mcp('update_collection_items', { collection_id: cid, add_sources: ['S-01KS0000000000000000000099'] });
    expect(bad.ok).toBe(false);
  });

  it('MCP: sub-collections move in and out; no cycles; no two siblings with one title', async () => {
    const top = (await direct('create_collection', { title: 'Familie' })).body.collection_id as string;
    const a = (await direct('create_collection', { title: '1920er' })).body.collection_id as string;
    const b = (await direct('create_collection', { title: 'Kinder', parent_id: a })).body.collection_id as string;
    await approve(await mcp('update_collection_items', { collection_id: top, add_subcollections: [a] }));
    let got = (await h.call('get_collection', { collection_id: b })).body;
    expect(got.breadcrumb).toEqual([
      { id: top, title: 'Familie' },
      { id: a, title: '1920er' },
    ]);
    expect(((await h.call('get_collection', { collection_id: top })).body.sub_collections as Body[]).map((c) => c.id)).toEqual([a]);
    // cycle: top cannot go inside its own grandchild
    const cyc = await mcp('update_collection_items', { collection_id: b, add_subcollections: [top] });
    expect(cyc.ok).toBe(false);
    expect(JSON.stringify(cyc.body)).toMatch(/contains this collection/);
    const cyc2 = await mcp('update_collection', { collection_id: top, parent_id: b });
    expect(JSON.stringify(cyc2.body)).toMatch(/cannot move into itself/);
    // sibling titles stay unique
    const dup = (await direct('create_collection', { title: 'Kinder' })).body.collection_id as string;
    const clash = await mcp('update_collection_items', { collection_id: a, add_subcollections: [dup] });
    expect(String(clash.body.detail)).toMatch(/already has a sub-collection titled "Kinder"/);
    // take a out again: it becomes top-level
    await approve(await mcp('update_collection_items', { collection_id: top, remove_subcollections: [a] }));
    got = (await h.call('get_collection', { collection_id: a })).body;
    expect(got.breadcrumb).toEqual([]);
    expect((await mcp('update_collection_items', { collection_id: top, remove_subcollections: [a] })).body).toMatchObject({ status: 'unchanged' });
  });

  it('an unrelated edit of an existing source adds no new keys to its file', async () => {
    await approve(await mcp('update_source_metadata', { source_id: letters[2], frontmatter: { title: 'Brief, undatiert' } }));
    const text = await sourceFile(letters[2]!);
    expect(text).not.toMatch(/^people:/m);
    expect(text).not.toMatch(/^document_date:/m);
  });

  it('MCP: update_collection renames and describes; unchanged when it already looks like that', async () => {
    const cid = (await direct('create_collection', { title: 'Briefe' })).body.collection_id as string;
    await approve(await mcp('update_collection', { collection_id: cid, title: 'Familienbriefe', description: 'Alle Briefe.' }));
    expect((await h.call('get_collection', { collection_id: cid })).body.collection).toMatchObject({ title: 'Familienbriefe', description: 'Alle Briefe.' });
    expect((await mcp('update_collection', { collection_id: cid, title: 'Familienbriefe' })).body).toMatchObject({ status: 'unchanged' });
  });

  it('MCP: people and roles on a source; evidence is untouched; person pages list documents by role', async () => {
    const [l1923, l1898] = letters as [string, string];
    await approve(await mcp('create_evidence', { target_source_id: l1923, statement: 'Anna writes from Köln', subject_refs: [anna] }));
    const evidenceBefore = ((await readEntity(h.ctx.dataRepoRoot, 'source', l1923)).frontmatter as Body).evidence;
    const backlinksBefore = (await get(`/api/get_backlinks?id=${anna}`)).backlinks;
    expect(backlinksBefore).toHaveLength(1);

    const r = await mcp('update_source_people', {
      source_id: l1923,
      add: [
        { person_id: anna, role: 'writer' },
        { person_id: karl, role: 'recipient' },
        { person_id: karl, role: 'mentioned' },
      ],
    });
    expect((await mcp('update_source_people', { source_id: l1923, add: [{ person_id: anna, role: 'writer' }, { person_id: karl, role: 'recipient' }, { person_id: karl, role: 'mentioned' }] })).body).toMatchObject({
      status: 'already_proposed',
    });
    await approve(r);
    await approve(await mcp('update_source_people', { source_id: l1898, add: [{ person_id: karl, role: 'writer' }, { person_id: anna, role: 'mentioned' }] }));

    const sp = (await h.call('get_source_people', { source_id: l1923 })).body;
    expect(sp).toMatchObject({ date: '1923-04-12', document_date: { precision: 'exact', value: '1923-04-12' } });
    expect((sp.people as Body[]).map((p) => [p.display_name, p.role])).toEqual([
      ['Anna Beispiel', 'writer'],
      ['Karl Muster', 'recipient'],
      ['Karl Muster', 'mentioned'],
    ]);
    // adding what is there already: unchanged
    expect((await mcp('update_source_people', { source_id: l1923, add: [{ person_id: anna, role: 'writer' }] })).body).toMatchObject({ status: 'unchanged' });
    // evidence and its backlinks exactly as before
    expect(((await readEntity(h.ctx.dataRepoRoot, 'source', l1923)).frontmatter as Body).evidence).toEqual(evidenceBefore);
    expect((await get(`/api/get_backlinks?id=${anna}`)).backlinks).toEqual(backlinksBefore);

    const docs = await get(`/api/person_documents/${karl}`);
    expect(docs).toMatchObject({ total: 2, counts: { writer: 1, recipient: 1, mentioned: 1 } });
    expect((docs.documents as Body[]).map((d) => [d.title, d.roles])).toEqual([
      ['Brief 1898', ['writer']],
      ['Brief 1923', ['recipient', 'mentioned']],
    ]);
    expect(((await get(`/api/person_documents/${karl}?role=writer`)).documents as Body[]).map((d) => d.title)).toEqual(['Brief 1898']);

    // remove one role, then replace the whole list, then clear it
    await approve(await mcp('update_source_people', { source_id: l1923, remove: [{ person_id: karl, role: 'mentioned' }] }));
    expect(((await h.call('get_source_people', { source_id: l1923 })).body.people as Body[]).length).toBe(2);
    await approve(await mcp('update_source_people', { source_id: l1923, set: [{ person_id: anna, role: 'recipient' }] }));
    expect(((await h.call('get_source_people', { source_id: l1923 })).body.people as Body[]).map((p) => p.role)).toEqual(['recipient']);
    await approve(await mcp('update_source_people', { source_id: l1923, set: [] }));
    expect(((await readEntity(h.ctx.dataRepoRoot, 'source', l1923)).frontmatter as Body).people).toBeUndefined();
    // bad input
    expect((await mcp('update_source_people', { source_id: l1923, add: [{ person_id: anna, role: 'author' }] })).ok).toBe(false);
    expect((await mcp('update_source_people', { source_id: l1923, add: [{ person_id: 'P-01KS0000000000000000000099', role: 'writer' }] })).ok).toBe(false);
  });

  it('get_collection filters by person (and role) and by year, with sub-collections on request', async () => {
    const cid = (await direct('create_collection', { title: 'Briefe' })).body.collection_id as string;
    const sub = (await direct('create_collection', { title: 'Nachlass', parent_id: cid })).body.collection_id as string;
    await direct('update_collection_items', { collection_id: cid, add_sources: [letters[0], letters[1]] });
    await direct('update_collection_items', { collection_id: sub, add_sources: [letters[2]] });
    await direct('update_source_people', { source_id: letters[0], add: [{ person_id: anna, role: 'writer' }] });
    await direct('update_source_people', { source_id: letters[1], add: [{ person_id: anna, role: 'mentioned' }, { person_id: karl, role: 'writer' }] });
    await direct('update_source_people', { source_id: letters[2], add: [{ person_id: karl, role: 'recipient' }] });
    const titles = async (args: Body) => ((await h.call('get_collection', { collection_id: cid, ...args })).body.sources as Body[]).map((s) => s.title);
    expect(await titles({ person_id: anna })).toEqual(['Brief 1898', 'Brief 1923']);
    expect(await titles({ person_id: anna, role: 'writer' })).toEqual(['Brief 1923']);
    expect(await titles({ year: 1898 })).toEqual(['Brief 1898']);
    expect(await titles({ person_id: karl })).toEqual(['Brief 1898']);
    expect(await titles({ person_id: karl, include_subcollections: true })).toEqual(['Brief 1898', 'Brief ohne Datum']);
    const facets = (await h.call('get_collection', { collection_id: cid })).body.filters as Body;
    expect((facets.people as Body[]).map((p) => [p.display_name, p.count])).toEqual([
      ['Anna Beispiel', 2],
      ['Karl Muster', 1],
    ]);
    // the same over HTTP for the web app
    expect(((await get(`/api/collections/${cid}?year=1923`)).sources as Body[]).map((s) => s.title)).toEqual(['Brief 1923']);
    expect((await app.inject({ method: 'GET', url: `/api/collections/${cid}?year=abc` })).statusCode).toBe(400);
    expect((await h.call('get_collection', { collection_id: cid, role: 'author' })).ok).toBe(false);
  });

  it('the source library: every collected source with date, people and files, and each collection’s own sources', async () => {
    const cid = (await direct('create_collection', { title: 'Briefe', description: 'Briefe der Familie.' })).body.collection_id as string;
    const sub = (await direct('create_collection', { title: 'Nachlass', parent_id: cid })).body.collection_id as string;
    await direct('update_collection_items', { collection_id: cid, add_sources: [letters[0], letters[1]] });
    await direct('update_collection_items', { collection_id: sub, add_sources: [letters[2]] });
    await direct('update_source_people', { source_id: letters[0], add: [{ person_id: anna, role: 'writer' }, { person_id: karl, role: 'recipient' }] });
    const lib = await get('/api/collections/library');
    const cols = lib.collections as Body[];
    expect(cols.map((c) => [c.title, c.parent_id === null, c.description])).toEqual(expect.arrayContaining([['Briefe', true, 'Briefe der Familie.'], ['Nachlass', false, '']]));
    const sources = lib.sources as Body[];
    // by document date, undated last
    expect(sources.map((s) => [s.title, s.year])).toEqual([['Brief 1898', 1898], ['Brief 1923', 1923], ['Brief ohne Datum', null]]);
    expect(sources[1]).toMatchObject({ source_type: 'letter', scan: false, transcribed: false, excerpt: null, people: [{ person_id: anna, role: 'writer', name: 'Anna Beispiel' }, { person_id: karl, role: 'recipient', name: 'Karl Muster' }] });
    expect((lib.collection_items as Record<string, string[]>)[sub]).toEqual([letters[2]]);
    expect([...(lib.collection_items as Record<string, string[]>)[cid]!].sort()).toEqual([letters[0], letters[1]].sort());
  });

  it('plainExcerpt: markdown to one short line', () => {
    expect(plainExcerpt('# Brief\n\nLiebe **Anna**,\n\n[siehe](http://x) hier')).toBe('Brief Liebe Anna, siehe hier');
    expect(plainExcerpt('  ')).toBeNull();
    expect(plainExcerpt('eins zwei drei vier fünf', 14)).toBe('eins zwei…');
  });

  it('a batch of collection writes is approved in one go', async () => {
    const cid = (await direct('create_collection', { title: 'Briefe' })).body.collection_id as string;
    const batch = 'batch-letters-import-1';
    for (const s of letters) {
      expect((await mcp('update_collection_items', { collection_id: cid, add_sources: [s], _batch_id: batch })).body.status).toBe('staged');
      expect((await mcp('update_source_people', { source_id: s, add: [{ person_id: anna, role: 'writer' }], _batch_id: batch })).body.status).toBe('staged');
    }
    const res = await h.call('bulk_approve_staged_writes', { batch_id: batch, human_reasoning: 'import looks right' });
    expect(res.ok, JSON.stringify(res.body)).toBe(true);
    expect((await h.call('get_collection', { collection_id: cid })).body.total).toBe(3);
    expect(((await get(`/api/person_documents/${anna}`)).counts as Body).writer).toBe(3);
    expect(await pending()).toHaveLength(0);
  });

  it('the web app applies its own edits at once, and a pending agent proposal does not block them', async () => {
    const made = await direct('create_collection', { title: 'Briefe' });
    expect(made).toMatchObject({ status: 200, body: { status: 'applied' } });
    const cid = made.body.collection_id as string;
    expect(await direct('create_collection', { title: 'Briefe' })).toMatchObject({ body: { status: 'exists', collection_id: cid } });
    await mcp('update_collection_items', { collection_id: cid, add_sources: [letters[0]] });
    const mine = await direct('update_collection_items', { collection_id: cid, add_sources: [letters[0]] });
    expect(mine.body).toMatchObject({ status: 'applied' });
    expect(await direct('update_collection_items', { collection_id: cid, add_sources: [letters[0]] })).toMatchObject({ body: { status: 'unchanged' } });
    // the agent's proposal, approved later, adds nothing twice
    const p = (await h.call('list_staged_writes', { status: 'proposed' })).body.rows as Array<{ request_id: string }>;
    await h.call('approve_staged_write', { staged_request_id: p[0]!.request_id, human_reasoning: 'ok' });
    expect(((await readEntity(h.ctx.dataRepoRoot, 'collection', cid)).frontmatter as Body).sources).toEqual([letters[0]]);
    const sp = await get(`/api/source_people/${letters[0]}`);
    expect(sp.collections).toEqual([{ id: cid, title: 'Briefe' }]);
  });

  it('nextPeople: set replaces; remove then add keeps order and skips repeats', () => {
    const a = { person_id: 'P-A', role: 'writer' as const };
    const b = { person_id: 'P-B', role: 'recipient' as const };
    expect(nextPeople([a], { source_id: 'S', add: [a, b] })).toEqual([a, b]);
    expect(nextPeople([a, b], { source_id: 'S', remove: [a] })).toEqual([b]);
    expect(nextPeople([a, b], { source_id: 'S', set: [b] })).toEqual([b]);
  });
});
