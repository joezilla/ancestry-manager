/**
 * Story 18.3 — saved tree views CRUD against a real temp data repo + git.
 */
import { execSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import type { FastifyInstance } from 'fastify';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  newPersonId,
} from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

interface Doc {
  id: string;
  name: string;
  saved_at: string;
  view: { center: string; visible: string[]; parent_choice: Record<string, string>; pinned: Record<string, number>; zoom: number };
  notes: string;
}

describe('/api/saved_views', () => {
  let app: FastifyInstance;
  let ctx: ServerContext;
  let root: string;
  let tick = 0;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-saved-views-'));
    await initializeDataRepo(root);
    await gitInit(root);
    execSync('git config user.name "T" && git config user.email "t@example.com" && git commit --allow-empty -q -m init', { cwd: root });
    const validator = new SchemaValidator();
    await validator.init();
    tick = 0;
    ctx = {
      dataRepoRoot: root,
      index: await IndexDatabase.openInMemory(),
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      logger: pino({ level: 'silent' }),
      identity: { name: 'T', email: 't@example.com' },
      port: 0,
      now: () => `2026-12-18T12:00:${String(++tick).padStart(2, '0')}.000Z`,
    };
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    ctx.index.close();
    await rm(root, { recursive: true, force: true });
  });

  const center = newPersonId();
  const other = newPersonId();
  const view = { center, visible: [center, other], parent_choice: { [center]: `${center}>U:${other}|_` }, pinned: { [other]: 412.5 }, zoom: 0.9 };
  const json = { 'content-type': 'application/json' };

  it('create -> list -> update -> delete, one git commit each, notes in the markdown body', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/saved_views', headers: json, payload: { name: "  Patrick's parents  ", view, notes: 'Kilmurry baptism fits the date.' } });
    expect(created.statusCode).toBe(201);
    const doc = (created.json() as { saved_view: Doc }).saved_view;
    expect(doc.id).toMatch(/^TV-/);
    expect(doc.name).toBe("Patrick's parents");
    expect(doc.view).toEqual(view);
    expect(doc.notes).toBe('Kilmurry baptism fits the date.');

    const file = await readFile(path.join(root, 'saved-views', `${doc.id}.md`), 'utf8');
    expect(file).toContain('type: saved_view');
    expect(file).toMatch(/---\nKilmurry baptism fits the date\.\n$/);
    expect(execSync('git log -1 --format=%s', { cwd: root }).toString()).toMatch(/^create_saved_view\(saved_view\)/);

    const list = (await app.inject({ method: 'GET', url: '/api/saved_views' })).json() as { rows: Doc[] };
    expect(list.rows.map((r) => r.id)).toEqual([doc.id]);

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/saved_views/${doc.id}`,
      headers: json,
      payload: { view: { ...view, visible: [center], pinned: {} }, notes: 'Next: 1841 census.' },
    });
    expect(patched.statusCode).toBe(200);
    const after = (patched.json() as { saved_view: Doc }).saved_view;
    expect(after.name).toBe("Patrick's parents");
    expect(after.view.visible).toEqual([center]);
    expect(after.notes).toBe('Next: 1841 census.');
    expect(after.saved_at > doc.saved_at).toBe(true);

    // Notes are full-text searchable.
    const search = (await app.inject({ method: 'GET', url: '/api/search?text=census' })).json() as { hits: Array<{ id: string }> };
    expect(search.hits.map((h) => h.id)).toContain(doc.id);

    const del = await app.inject({ method: 'DELETE', url: `/api/saved_views/${doc.id}` });
    expect(del.statusCode).toBe(200);
    expect(((await app.inject({ method: 'GET', url: '/api/saved_views' })).json() as { rows: Doc[] }).rows).toEqual([]);
    expect(execSync('git log --format=%s', { cwd: root }).toString().split('\n').filter(Boolean)).toHaveLength(4);
  });

  it('404s on update/delete of an unknown view', async () => {
    const id = 'TV-01HXAAAAAAAAAAAAAAAAAAAAAA';
    expect((await app.inject({ method: 'PATCH', url: `/api/saved_views/${id}`, headers: json, payload: { name: 'x' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/saved_views/${id}` })).statusCode).toBe(404);
  });

  it.each([
    [{ view }, /name must be a string/],
    [{ name: ' ', view }, /name must not be empty/],
    [{ name: 'x', view, extra: 1 }, /unknown field 'extra'/],
    [{ name: 'x', view: { ...view, positions: {} } }, /never coordinates/],
    [{ name: 'x', view: { ...view, zoom: 3 } }, /zoom must be a number between 0.4 and 1.4/],
    [{ name: 'x', view: { ...view, center: 'S-01HXAAAAAAAAAAAAAAAAAAAAAA' } }, /center must be a Person id/],
    [{ name: 'x', view: { ...view, pinned: { [center]: 'left' } } }, /finite x positions/],
    [{ name: 'x', view, notes: 'bad\u0000' }, /control characters/],
  ])('rejects %j', async (payload, detail) => {
    const r = await app.inject({ method: 'POST', url: '/api/saved_views', headers: json, payload });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toMatch(detail);
  });

  it('rejects an empty patch and a malformed id', async () => {
    const id = 'TV-01HXAAAAAAAAAAAAAAAAAAAAAA';
    expect(((await app.inject({ method: 'PATCH', url: `/api/saved_views/${id}`, headers: json, payload: {} })).json() as { detail: string }).detail).toMatch(/at least one of/);
    expect((await app.inject({ method: 'PATCH', url: '/api/saved_views/nope', headers: json, payload: { name: 'x' } })).statusCode).toBe(400);
  });
});
