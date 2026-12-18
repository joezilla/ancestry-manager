/**
 * Story 18.2 — POST /api/tree_neighborhood against a real temp data repo.
 */
import { execSync } from 'node:child_process';
import { mkdtemp, rm, utimes } from 'node:fs/promises';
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
  entityFilePath,
  gitInit,
  initializeDataRepo,
  newFrontmatterBase,
  newPersonId,
  writeEntityFile,
} from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { unionIdFor } from '../tree/derive.js';

interface Out {
  people: Array<{ id: string; given: string; surname: string; hints?: number }>;
  unions: Array<{ id: string; a: string | null; b: string | null }>;
  links: Array<{ id: string; child: string; union: string; kind: string; note?: string }>;
  complete: string[];
  missing: string[];
}

describe('POST /api/tree_neighborhood', () => {
  let app: FastifyInstance;
  let ctx: ServerContext;
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-tree-nbhd-'));
    await initializeDataRepo(root);
    await gitInit(root);
    execSync('git config user.name "T" && git config user.email "t@example.com" && git commit --allow-empty -q -m init', { cwd: root });
    const validator = new SchemaValidator();
    await validator.init();
    ctx = {
      dataRepoRoot: root,
      index: await IndexDatabase.openInMemory(),
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      logger: pino({ level: 'silent' }),
      port: 0,
      now: () => '2026-12-18T12:00:00.000Z',
    };
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    ctx.index.close();
    await rm(root, { recursive: true, force: true });
  });

  async function put(id: string, display_name: string, relations: Array<[string, string, Record<string, unknown>?]> = []) {
    await writeEntityFile(root, 'person', id, {
      frontmatter: {
        ...newFrontmatterBase({ id, type: 'person', schemaVersion: 2, now: '2026-01-01T00:00:00.000Z', by: { kind: 'human' } }),
        display_name,
        relations: relations.map(([kind, other_id, extra]) => ({ kind, other_id, surety: 'medium', ...(extra ?? {}) })),
      } as never,
      body: '',
    });
  }
  const post = async (payload: unknown) => app.inject({ method: 'POST', url: '/api/tree_neighborhood', payload });

  it('returns the person, one step out, and the files that decide siblings and co-parents', async () => {
    const [gpa, dad, mum, me, sis, half, step, wife, kid, far] = Array.from({ length: 10 }, () => newPersonId());
    await put(gpa!, 'Walsh, Patrick', [['child', dad!]]);
    await put(dad!, 'Walsh, Daniel', [['parent', gpa!], ['spouse', mum!], ['spouse', step!], ['child', me!], ['child', sis!], ['child', half!]]);
    await put(mum!, "O'Donovan, Brigid", [['spouse', dad!], ['child', me!], ['child', sis!]]);
    await put(step!, 'Jones, Ann', [['spouse', dad!], ['child', half!]]);
    await put(me!, 'Walsh, Margaret', [['parent', dad!], ['parent', mum!], ['spouse', wife!], ['child', kid!]]);
    await put(sis!, 'Walsh, Mary', [['parent', dad!], ['parent', mum!]]);
    await put(half!, 'Walsh, Tom', [['parent', dad!], ['parent', step!]]);
    // The co-parent records only the marriage, not the child: the kid's own
    // file supplies the adoptive link (N2 loads the co-parent from it).
    await put(wife!, 'Kelleher, James', [['spouse', me!]]);
    await put(kid!, 'Kelleher, Catherine', [['parent', me!], ['parent', wife!, { pedigree: 'adoptive', reasoning: 'register 1933' }]]);
    await put(far!, 'Unrelated, Person');

    const r = await post({ ids: [me] });
    expect(r.statusCode).toBe(200);
    const out = r.json() as Out;
    const ids = new Set(out.people.map((p) => p.id));
    // S + N1 (parents, partner, child) + N2 (siblings incl. half, co-parent of kid)
    for (const id of [me, dad, mum, wife, kid, sis, half]) expect(ids.has(id!)).toBe(true);
    expect(ids.has(far!)).toBe(false);
    expect(out.complete).toEqual([me]);
    expect(out.missing).toEqual([]);

    const meLink = out.links.find((l) => l.child === me)!;
    expect(meLink.union).toBe(unionIdFor([dad!, mum!]));
    expect(out.links.find((l) => l.child === sis)!.union).toBe(meLink.union); // full sibling
    expect(out.links.find((l) => l.child === half)!.union).toBe(unionIdFor([dad!, step!])); // half sibling: own union
    expect(out.links.find((l) => l.child === kid)).toMatchObject({ union: unionIdFor([me!, wife!]), kind: 'adoptive', note: 'register 1933' });
    expect(out.people.find((p) => p.id === me)).toMatchObject({ given: 'Margaret', surname: 'Walsh' });
  });

  it('reports ids with no Person file as missing (deleted since a view was saved)', async () => {
    const a = newPersonId(), gone = newPersonId();
    await put(a, 'A, B');
    const out = (await post({ ids: [a, gone] })).json() as Out;
    expect(out.complete).toEqual([a]);
    expect(out.missing).toEqual([gone]);
  });

  it('counts proposed staged writes as hints', async () => {
    const a = newPersonId();
    await put(a, 'A, B');
    const ins = ctx.index.db.prepare(
      'INSERT INTO staged_writes (request_id, status, proposed_by_agent, proposed_at, target_entity, operation, file_path) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    ins.run('r1', 'proposed', 'm@1/t', '2026-12-01T00:00:00Z', a, 'create_conclusion', 'staging/r1.json');
    ins.run('r2', 'proposed', 'm@1/t', '2026-12-01T00:00:00Z', a, 'create_conclusion', 'staging/r2.json');
    ins.run('r3', 'approved', 'm@1/t', '2026-12-01T00:00:00Z', a, 'create_conclusion', 'staging/r3.json');
    const out = (await post({ ids: [a] })).json() as Out;
    expect(out.people[0]!.hints).toBe(2);
  });

  it('serves edits made on disk (the file cache is keyed by mtime)', async () => {
    const a = newPersonId();
    await put(a, 'Old, Name');
    expect(((await post({ ids: [a] })).json() as Out).people[0]!.surname).toBe('Old');
    await put(a, 'New, Name');
    const later = new Date(Date.now() + 5000);
    await utimes(entityFilePath(root, 'person', a), later, later);
    expect(((await post({ ids: [a] })).json() as Out).people[0]!.surname).toBe('New');
  });

  it.each([
    [{}, /ids must be a non-empty array/],
    [{ ids: [] }, /ids must be a non-empty array/],
    [{ ids: ['S-01HXAAAAAAAAAAAAAAAAAAAAAA'] }, /ids\[0\] must match/],
    [{ ids: ['P-01HXAAAAAAAAAAAAAAAAAAAAAA'], extra: 1 }, /unknown field 'extra'/],
    [{ ids: Array.from({ length: 2001 }, () => 'P-01HXAAAAAAAAAAAAAAAAAAAAAA') }, /at most 2000/],
  ])('rejects %j', async (payload, detail) => {
    const r = await post(payload);
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toMatch(detail);
  });
});
