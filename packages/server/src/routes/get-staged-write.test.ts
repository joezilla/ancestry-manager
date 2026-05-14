import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  newRequestId,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import type { StagedWriteDetailDto } from './get-staged-write.js';

/**
 * Story 7.4 — `GET /api/get_staged_write` route tests. Covers AC2 + AC14.
 *
 * Real ephemeral repo + Fastify `inject()` per project-context Testing Rules.
 * No MCP tool surface for this route (AC16).
 */

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT_HEADERS = {
  'x-ai-model': 'claude-sonnet-4-7',
  'x-ai-version': '2026-04-30',
  'x-ai-prompt-template-id': 'research-v1',
};

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-server-get-staged-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
  const index = await IndexDatabase.openInMemory();
  const validator = new SchemaValidator();
  await validator.init();
  let nowCounter = 0;
  const ctx: ServerContext = {
    dataRepoRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino({ level: 'silent' }),
    identity: TEST_IDENTITY,
    port: 0,
    now: () => {
      nowCounter += 1;
      return `2026-05-13T13:00:00.${String(nowCounter).padStart(3, '0')}Z`;
    },
  };
  return {
    ctx,
    cleanup: async () => {
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    },
  };
}

describe('Story 7.4: GET /api/get_staged_write', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeAll(async () => {
    const a = await makeCtx();
    ctx = a.ctx;
    cleanup = a.cleanup;
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  });

  afterAll(async () => {
    await app.close();
    await cleanup();
  });

  it('returns the full detail shape on happy path (AC2)', async () => {
    // Stage a create_source so we have a known staged write.
    const stage = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: 'detail fetch source', source_type: 'document' },
    });
    expect(stage.statusCode).toBe(200);
    const stagedRequestId = (stage.json() as { request_id: string }).request_id;

    const r = await app.inject({
      method: 'GET',
      url: `/api/get_staged_write?request_id=${stagedRequestId}`,
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as StagedWriteDetailDto;

    expect(body.request_id).toBe(stagedRequestId);
    expect(body.status).toBe('proposed');
    expect(body.operation).toBe('create_source');
    expect(body.target_entity).toBeNull(); // create_source mints a new entity
    expect(body.proposed_by.kind).toBe('agent');
    expect(body.proposed_by.model).toBe('claude-sonnet-4-7');
    expect(body.proposed_by.version).toBe('2026-04-30');
    expect(body.proposed_by.prompt_template_id).toBe('research-v1');
    expect(body.human_decision).toBeNull();
    expect(body.human_reasoning).toBeNull();
    expect(body.batch_id).toBeTruthy();
    expect(body.proposed_at).toBeTruthy();
    expect(body.updated).toBe(body.proposed_at); // initial state mirrors proposed_at
    expect(body.file_path).toMatch(/^staging\//);
    expect(typeof body.body).toBe('string');

    // payload should be the create_source payload shape with system fields.
    const payload = body.payload as { title: string; source_type: string; source_id: string };
    expect(payload.title).toBe('detail fetch source');
    expect(payload.source_type).toBe('document');
    expect(payload.source_id).toMatch(/^S-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('returns 404 Problem-Details when request_id has no staging row (AC14)', async () => {
    const unknownId = newRequestId();
    const r = await app.inject({
      method: 'GET',
      url: `/api/get_staged_write?request_id=${unknownId}`,
    });
    expect(r.statusCode).toBe(404);
    expect(r.headers['content-type']).toContain('application/problem+json');
    const body = r.json() as { type: string; status: number; detail: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/not-found');
    expect(body.status).toBe(404);
    expect(body.detail).toContain(unknownId);
  });

  it('returns 400 validation Problem-Details when request_id is malformed', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/get_staged_write?request_id=not-a-ulid',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string; status: number; detail: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    expect(body.status).toBe(400);
    expect(body.detail).toMatch(/26-char Crockford ULID/);
  });

  it('returns 400 when request_id is missing entirely', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/get_staged_write',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string; status: number };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
  });

  it('also accepts POST with body for parity with other routes', async () => {
    const stage = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: 'post-fetch source' },
    });
    const stagedRequestId = (stage.json() as { request_id: string }).request_id;
    const r = await app.inject({
      method: 'POST',
      url: '/api/get_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: { request_id: stagedRequestId },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as StagedWriteDetailDto;
    expect(body.request_id).toBe(stagedRequestId);
  });
});
