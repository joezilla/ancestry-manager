import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  newPersonId,
  newRequestId,
  SchemaValidator,
  BatchCommitBuffer,
  StagedWritesEventHub,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 5.3 — POST /api/mark_disambiguation_relation route tests.
 *
 * Verifies the atomic two-Person write (one tx, both files touched) and the
 * relation-specific behaviors:
 *   - different      → both Persons gain each other in dnd_pair_ids[]
 *   - candidate_same → both gain each other in candidate_merge_with[] with reasoning
 *   - validation: distinct ids, valid relation, reasoning length, etc.
 *   - idempotency: same request_id replays the original response.
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-reasoning-edit-v1',
};

async function makeCtxWithTwoPersons(): Promise<{
  ctx: ServerContext;
  personA: string;
  personB: string;
  cleanup: () => Promise<void>;
}> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-mark-disambig-test-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);

  const personA = newPersonId();
  const personB = newPersonId();
  const peopleDir = path.join(dataRoot, 'people');
  await mkdir(peopleDir, { recursive: true });
  const seedPerson = (id: string) => `---
id: ${id}
type: person
schema_version: 1
display_name: John Smith
visibility: private
created: "2026-05-01T00:00:00.000Z"
updated: "2026-05-01T00:00:00.000Z"
created_by:
  kind: human
updated_by:
  kind: human
---

(narrative)
`;
  await writeFile(path.join(peopleDir, `${personA}.md`), seedPerson(personA), 'utf8');
  await writeFile(path.join(peopleDir, `${personB}.md`), seedPerson(personB), 'utf8');

  const { rebuildIndex } = await import('@ancestry-manager/core');
  await rebuildIndex(index, dataRoot);

  const validator = new SchemaValidator();
  await validator.init();
  let counter = 0;
  const ctx: ServerContext = {
    dataRepoRoot: dataRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    identity: { name: 'Test User', email: 'test@example.com' },
    port: 0,
    logger: pino({ level: 'silent' }, process.stderr),
    now: () => {
      counter += 1;
      const ms = String(counter).padStart(3, '0');
      return `2026-05-12T12:00:00.${ms}Z`;
    },
  };
  return {
    ctx,
    personA,
    personB,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

async function approve(
  app: FastifyInstance,
  stagedRequestId: string,
  humanReasoning: string,
): Promise<{ statusCode: number }> {
  return app.inject({
    method: 'POST',
    url: '/api/approve_staged_write',
    headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
    payload: { staged_request_id: stagedRequestId, human_reasoning: humanReasoning },
  });
}

describe('POST /api/mark_disambiguation_relation (Story 5.3)', () => {
  let ctx: ServerContext;
  let personA: string;
  let personB: string;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtxWithTwoPersons();
    ctx = r.ctx;
    personA = r.personA;
    personB = r.personB;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('happy path: relation=different stages a write', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id_a: personA, entity_id_b: personB, relation: 'different' },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { request_id: string; status: string };
    expect(body.status).toBe('staged');
  });

  it('happy path: relation=candidate_same with reasoning stages a write', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id_a: personA,
        entity_id_b: personB,
        relation: 'candidate_same',
        reasoning: 'Same dates and birthplace — likely the same person.',
      },
    });
    expect(r.statusCode).toBe(200);
  });

  it('approve flow: relation=different writes dnd_pair_ids on BOTH Persons atomically', async () => {
    const staged = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id_a: personA, entity_id_b: personB, relation: 'different' },
    });
    expect(staged.statusCode).toBe(200);
    const { request_id } = staged.json() as { request_id: string };

    const approved = await approve(app, request_id, 'These are different individuals.');
    expect(approved.statusCode).toBe(200);

    // Read both Person files; both should now have the other in dnd_pair_ids.
    const aMd = await readFile(path.join(ctx.dataRepoRoot, 'people', `${personA}.md`), 'utf8');
    const bMd = await readFile(path.join(ctx.dataRepoRoot, 'people', `${personB}.md`), 'utf8');
    expect(aMd).toContain(personB);
    expect(aMd).toContain('dnd_pair_ids');
    expect(bMd).toContain(personA);
    expect(bMd).toContain('dnd_pair_ids');
  });

  it('approve flow: relation=candidate_same writes symmetric entries with reasoning', async () => {
    const staged = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id_a: personA,
        entity_id_b: personB,
        relation: 'candidate_same',
        reasoning: 'Identical baptismal records.',
      },
    });
    const { request_id } = staged.json() as { request_id: string };
    const approved = await approve(app, request_id, 'OK');
    expect(approved.statusCode).toBe(200);

    const aMd = await readFile(path.join(ctx.dataRepoRoot, 'people', `${personA}.md`), 'utf8');
    const bMd = await readFile(path.join(ctx.dataRepoRoot, 'people', `${personB}.md`), 'utf8');
    expect(aMd).toContain('candidate_merge_with');
    expect(aMd).toContain(personB);
    expect(aMd).toContain('Identical baptismal records');
    expect(bMd).toContain('candidate_merge_with');
    expect(bMd).toContain(personA);
    expect(bMd).toContain('Identical baptismal records');
  });

  it('rejects when entity_id_a === entity_id_b', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id_a: personA, entity_id_b: personA, relation: 'different' },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain('must be different');
  });

  it('rejects unknown relation value', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id_a: personA,
        entity_id_b: personB,
        relation: 'merge_now' as unknown as string,
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects malformed entity_id', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id_a: 'not-a-person-id', entity_id_b: personB, relation: 'different' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects extra top-level properties', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id_a: personA,
        entity_id_b: personB,
        relation: 'different',
        // @ts-expect-error — exercising the boundary rejection
        sneaky: 'x',
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('is idempotent on retry (same request_id replays original response)', async () => {
    const reqId = newRequestId();
    const first = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: {
        'content-type': 'application/json',
        'x-request-id': reqId,
        ...HUMAN_UI_HEADERS,
      },
      payload: { entity_id_a: personA, entity_id_b: personB, relation: 'different' },
    });
    const second = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: {
        'content-type': 'application/json',
        'x-request-id': reqId,
        ...HUMAN_UI_HEADERS,
      },
      payload: { entity_id_a: personA, entity_id_b: personB, relation: 'different' },
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
  });

  it('approve flow: re-applying relation=different is a no-op (id already in dnd_pair_ids)', async () => {
    // First mark + approve
    const staged1 = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id_a: personA, entity_id_b: personB, relation: 'different' },
    });
    await approve(app, (staged1.json() as { request_id: string }).request_id, 'first');

    // Re-stage with a fresh request_id; the underlying apply should be a no-op
    // (the id is already present). Should still succeed.
    const staged2 = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id_a: personA, entity_id_b: personB, relation: 'different' },
    });
    expect(staged2.statusCode).toBe(200);
    await approve(app, (staged2.json() as { request_id: string }).request_id, 'second');

    // Verify dnd_pair_ids has exactly one entry (not duplicated).
    const aMd = await readFile(path.join(ctx.dataRepoRoot, 'people', `${personA}.md`), 'utf8');
    // Count occurrences of personB in dnd_pair_ids section. Crude but works:
    // the YAML lists each id on its own line under `dnd_pair_ids:`.
    const matches = aMd.match(new RegExp(personB, 'g')) ?? [];
    // Allow ONE match in dnd_pair_ids; no others elsewhere in the file.
    expect(matches.length).toBe(1);
  });

  it('approve flow: re-applying relation=candidate_same UPSERTS reasoning (replace, not append)', async () => {
    // First mark + approve with reasoning A
    const staged1 = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id_a: personA,
        entity_id_b: personB,
        relation: 'candidate_same',
        reasoning: 'First reasoning',
      },
    });
    await approve(app, (staged1.json() as { request_id: string }).request_id, 'first');

    // Re-stage with reasoning B; should replace, not append a second entry
    const staged2 = await app.inject({
      method: 'POST',
      url: '/api/mark_disambiguation_relation',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id_a: personA,
        entity_id_b: personB,
        relation: 'candidate_same',
        reasoning: 'Updated reasoning after review',
      },
    });
    await approve(app, (staged2.json() as { request_id: string }).request_id, 'second');

    const aMd = await readFile(path.join(ctx.dataRepoRoot, 'people', `${personA}.md`), 'utf8');
    expect(aMd).toContain('Updated reasoning after review');
    expect(aMd).not.toContain('First reasoning');
  });
});
