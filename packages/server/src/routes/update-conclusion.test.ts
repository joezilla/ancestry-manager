import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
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
 * Story 2.6 — first-write-path tests against POST /api/update_conclusion.
 * Uses "human-shaped" agent provenance per the story's documented
 * deviation (the operation execution layer requires agent provenance).
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-reasoning-edit-v1',
};

async function makeCtxWithSeededPerson(): Promise<{
  ctx: ServerContext;
  personId: string;
  conclusionId: string;
  cleanup: () => Promise<void>;
}> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-update-conclusion-test-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);

  const personId = newPersonId();
  const conclusionId = 'CO-' + 'X'.padEnd(26, 'X').slice(0, 26).replace(/X/g, 'A');
  // Seed a Person markdown file with one Conclusion.
  const peopleDir = path.join(dataRoot, 'people');
  await mkdir(peopleDir, { recursive: true });
  const md = `---
id: ${personId}
type: person
schema_version: 1
display_name: Reppot, Otto
visibility: private
created: 2026-05-01T00:00:00.000Z
updated: 2026-05-01T00:00:00.000Z
created_by:
  kind: human
updated_by:
  kind: human
conclusions:
  - id: ${conclusionId}
    fact: born
    value: "1857-03-15"
    surety: medium
    reasoning: "initial guess"
---

# Otto Reppot
`;
  await writeFile(path.join(peopleDir, `${personId}.md`), md, 'utf8');

  // Re-index so the entities table has the row.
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
      return `2026-05-11T12:00:00.${ms}Z`;
    },
  };
  return {
    ctx,
    personId,
    conclusionId,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

describe('POST /api/update_conclusion (Story 2.6)', () => {
  let ctx: ServerContext;
  let personId: string;
  let conclusionId: string;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtxWithSeededPerson();
    ctx = r.ctx;
    personId = r.personId;
    conclusionId = r.conclusionId;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('happy path: stages the write and returns {request_id, status: staged}', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: personId,
        conclusion_id: conclusionId,
        reasoning: 'revised: gravestone confirms',
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { request_id: string; status: string };
    expect(body.status).toBe('staged');
    expect(typeof body.request_id).toBe('string');
  });

  it('rejects when entity_id is missing', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { conclusion_id: conclusionId, reasoning: 'x' },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
  });

  it('rejects when entity_id has wrong prefix', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: 'S-01HXSOURCE00000000000000AB',
        conclusion_id: conclusionId,
        reasoning: 'x',
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects when conclusion_id has wrong grammar', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: personId,
        conclusion_id: 'not-a-conclusion-id',
        reasoning: 'x',
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects when reasoning is empty', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id: personId, conclusion_id: conclusionId, reasoning: '' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects whitespace-only reasoning (Story 2.6 patch P13)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id: personId, conclusion_id: conclusionId, reasoning: '   ' },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/non-whitespace/);
  });

  it('rejects extra/unknown properties (Story 2.6 patch P14)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: personId,
        conclusion_id: conclusionId,
        reasoning: 'x',
        unexpected_field: 'should be rejected',
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/unexpected property/);
  });

  it('rejects when reasoning exceeds 10000 chars', async () => {
    const long = 'a'.repeat(10_001);
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id: personId, conclusion_id: conclusionId, reasoning: long },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects when AI provenance headers are missing (operations layer requires them)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json' }, // no x-ai-* headers
      payload: {
        entity_id: personId,
        conclusion_id: conclusionId,
        reasoning: 'x',
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/provenance-required');
  });

  it('idempotency: same x-request-id twice returns the same staged record', async () => {
    const requestId = newRequestId();
    const payload = {
      entity_id: personId,
      conclusion_id: conclusionId,
      reasoning: 'idempotency check',
    };
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', 'x-request-id': requestId, ...HUMAN_UI_HEADERS },
      payload,
    });
    expect(r1.statusCode).toBe(200);
    const body1 = r1.json() as { request_id: string };

    const r2 = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', 'x-request-id': requestId, ...HUMAN_UI_HEADERS },
      payload,
    });
    expect(r2.statusCode).toBe(200);
    const body2 = r2.json() as { request_id: string };
    expect(body2.request_id).toBe(body1.request_id);
  });
});

// ─── Story 12.5 AC12 — `preferred` toggle extension ───
describe('POST /api/update_conclusion — Story 12.5 AC12 preferred toggle', () => {
  let ctx: ServerContext;
  let personId: string;
  let conclusionId: string;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtxWithSeededPerson();
    ctx = r.ctx;
    personId = r.personId;
    conclusionId = r.conclusionId;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('accepts preferred-only patch (no reasoning)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: personId,
        conclusion_id: conclusionId,
        preferred: true,
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { status: string };
    expect(body.status).toBe('staged');
  });

  it('accepts both reasoning and preferred in one call', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: personId,
        conclusion_id: conclusionId,
        reasoning: 'updated reasoning + flip',
        preferred: true,
      },
    });
    expect(r.statusCode).toBe(200);
  });

  it('rejects when neither reasoning nor preferred is supplied', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: personId,
        conclusion_id: conclusionId,
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain('at least one of');
  });

  it('rejects non-boolean preferred', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: personId,
        conclusion_id: conclusionId,
        preferred: 'yes',
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain('preferred');
  });

  it(
    'AC12 atomic-flip: approve preferred-toggle demotes existing preferred sibling on same fact',
    async () => {
      // Seed a two-conclusion person from scratch with the same shape the
      // schema validates: one `born` conclusion preferred:true + one
      // preferred:false. The flip-target is the second one.
      const { writeFile } = await import('node:fs/promises');
      const path = await import('node:path');
      const FIRST_ID = 'CO-' + 'A'.padEnd(26, 'A').slice(0, 26).replace(/A/g, 'A');
      const SECOND_ID = 'CO-' + 'B'.padEnd(26, 'B').slice(0, 26).replace(/B/g, 'B');
      const personFilePath = path.join(ctx.dataRepoRoot, 'people', `${personId}.md`);
      const seedMd = `---
id: ${personId}
type: person
schema_version: 1
display_name: 'Reppot, Otto'
visibility: private
created: '2026-05-01T00:00:00.000Z'
updated: '2026-05-01T00:00:00.000Z'
created_by:
  kind: human
updated_by:
  kind: human
conclusions:
  - id: ${FIRST_ID}
    fact: born
    value: '1857-03-15'
    surety: medium
    preferred: true
    reasoning: 'initial guess'
    created: '2026-05-01T00:00:00.000Z'
    updated: '2026-05-01T00:00:00.000Z'
    created_by:
      kind: human
    updated_by:
      kind: human
  - id: ${SECOND_ID}
    fact: born
    value: '1858-04-15'
    surety: high
    preferred: false
    reasoning: 'gravestone reading'
    created: '2026-05-01T00:00:00.000Z'
    updated: '2026-05-01T00:00:00.000Z'
    created_by:
      kind: human
    updated_by:
      kind: human
---

# Otto Reppot
`;
      await writeFile(personFilePath, seedMd, 'utf8');
      const { rebuildIndex } = await import('@ancestry-manager/core');
      await rebuildIndex(ctx.index, ctx.dataRepoRoot);

      // Stage update_conclusion to flip the SECOND conclusion to preferred:true.
      const stageR = await app.inject({
        method: 'POST',
        url: '/api/update_conclusion',
        headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
        payload: {
          entity_id: personId,
          conclusion_id: SECOND_ID,
          preferred: true,
        },
      });
      expect(stageR.statusCode).toBe(200);
      const stageBody = stageR.json() as { request_id: string };

      // Approve the staged write.
      const approveR = await app.inject({
        method: 'POST',
        url: '/api/approve_staged_write',
        headers: { 'content-type': 'application/json' },
        payload: {
          staged_request_id: stageBody.request_id,
          human_reasoning: 'flip-preferred test',
        },
      });
      expect(approveR.statusCode).toBe(200);

      // Read the file back — the SECOND conclusion is now preferred:true,
      // the FIRST has been demoted to preferred:false.
      const { readFile } = await import('node:fs/promises');
      const after = await readFile(personFilePath, 'utf8');
      const preferredTrueCount = (after.match(/preferred: true/g) ?? []).length;
      const preferredFalseCount = (after.match(/preferred: false/g) ?? []).length;
      expect(preferredTrueCount).toBe(1);
      expect(preferredFalseCount).toBe(1);
    },
    30_000,
  );
});
