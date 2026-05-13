import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  SchemaValidator,
  BatchCommitBuffer,
  StagedWritesEventHub,
  parseStagingFile,
  list,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 6.3 — POST /api/update_staged_payload integration tests.
 *
 * Each test stages a create_source first (the normal v0.5 flow), then
 * issues an update_staged_payload to mutate the staged write's tags. We
 * assert the staging-file frontmatter's `payload.tags` reflects the patch.
 */

const AGENT_HEADERS = {
  'x-ai-model': 'claude-sonnet-4-7',
  'x-ai-version': '2026-04-30',
  'x-ai-prompt-template-id': 'research-v1',
};

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-reasoning-edit-v1',
};

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-staged-payload-test-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);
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
      return `2026-05-12T12:00:00.${String(counter).padStart(3, '0')}Z`;
    },
  };
  return {
    ctx,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

async function stageCreateSource(
  app: FastifyInstance,
  payload: Record<string, unknown>,
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/create_source',
    headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
    payload,
  });
  expect(res.statusCode).toBe(200);
  const body = res.json() as { request_id: string; status: string };
  expect(body.status).toBe('staged');
  return body.request_id;
}

async function readStagedPayload(
  ctx: ServerContext,
  requestId: string,
): Promise<Record<string, unknown>> {
  const rows = list(ctx.index, {}).rows.filter((r) => r.request_id === requestId);
  expect(rows).toHaveLength(1);
  const stagingPath = path.join(ctx.dataRepoRoot, rows[0]!.file_path);
  const raw = await readFile(stagingPath, 'utf8');
  const parsed = parseStagingFile(raw);
  return parsed.frontmatter.payload as Record<string, unknown>;
}

describe('POST /api/update_staged_payload (Story 6.3)', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtx();
    ctx = r.ctx;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('happy path: appends tags to a staged create_source', async () => {
    const stagedReqId = await stageCreateSource(app, {
      image_local_path: 'attachments/img/x.jpg',
    });
    // Before: no tags on the staged payload.
    const before = await readStagedPayload(ctx, stagedReqId);
    expect(before.tags).toBeUndefined();

    const res = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: stagedReqId,
        op: 'create_source',
        patch: { tags: ['place:cologne', 'trip-2026'] },
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { status: string };
    expect(body.status).toBe('updated');

    // After: payload has the tags.
    const after = await readStagedPayload(ctx, stagedReqId);
    expect(after.tags).toEqual(['place:cologne', 'trip-2026']);
  });

  it('replace-semantics: patch.tags REPLACES rather than appends', async () => {
    const stagedReqId = await stageCreateSource(app, {
      image_local_path: 'attachments/img/x.jpg',
      tags: ['old-tag'],
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: stagedReqId,
        op: 'create_source',
        patch: { tags: ['new-tag'] },
      },
    });
    expect(res.statusCode).toBe(200);
    const after = await readStagedPayload(ctx, stagedReqId);
    expect(after.tags).toEqual(['new-tag']);
  });

  it('clear-all: patch.tags = [] removes all tags', async () => {
    const stagedReqId = await stageCreateSource(app, {
      image_local_path: 'attachments/img/x.jpg',
      tags: ['to-be-removed'],
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: stagedReqId,
        op: 'create_source',
        patch: { tags: [] },
      },
    });
    expect(res.statusCode).toBe(200);
    const after = await readStagedPayload(ctx, stagedReqId);
    expect(after.tags).toEqual([]);
  });

  it('rejects malformed staged_request_id', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: 'NOT-A-ULID',
        op: 'create_source',
        patch: { tags: ['x'] },
      },
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { detail: string }).detail).toMatch(/staged_request_id|ULID/);
  });

  it('rejects unknown op (only create_source supported in v0.5)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: '01HXSTAGE0000000000000000A',
        op: 'create_artifact',
        patch: { tags: ['x'] },
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects patch fields outside the whitelist', async () => {
    const stagedReqId = await stageCreateSource(app, {
      image_local_path: 'attachments/img/x.jpg',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: stagedReqId,
        op: 'create_source',
        patch: { title: 'not-whitelisted' },
      },
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { detail: string }).detail).toContain('not whitelisted');
  });

  it('rejects malformed tag in patch (control chars)', async () => {
    const stagedReqId = await stageCreateSource(app, {
      image_local_path: 'attachments/img/x.jpg',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: stagedReqId,
        op: 'create_source',
        patch: { tags: [`evil${String.fromCharCode(0)}tag`] },
      },
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { detail: string }).detail).toMatch(/NUL|control/);
  });

  // P11 review patch: the original test name claimed "without re-applying"
  // which was misleading — this route does NOT cache results by x-request-id
  // (last-writer-wins is the documented v0.5 semantics). What's actually
  // being asserted: repeating the same x-request-id keeps returning the same
  // request_id in the response (no allocation of a new one) and stays 200.
  it('replay-safety: same x-request-id always echoes the same request_id (last-writer-wins)', async () => {
    const stagedReqId = await stageCreateSource(app, {
      image_local_path: 'attachments/img/x.jpg',
    });
    // Valid Crockford-base32 ULID (no I, L, O, U).
    const requestId = '01HXJ0EM0000000000000000AB';
    const send = () =>
      app.inject({
        method: 'POST',
        url: '/api/update_staged_payload',
        headers: {
          'content-type': 'application/json',
          'x-request-id': requestId,
          ...HUMAN_UI_HEADERS,
        },
        payload: {
          staged_request_id: stagedReqId,
          op: 'create_source',
          patch: { tags: ['idem'] },
        },
      });
    const a = await send();
    const b = await send();
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    // Both responses carry the same request_id from the caller's header.
    expect((a.json() as { request_id: string }).request_id).toBe(requestId);
    expect((b.json() as { request_id: string }).request_id).toBe(requestId);
    // After two writes the tag still resolves to ['idem'] (replace-semantics
    // with the same payload — no double-append, no [].length === 2).
    const after = await readStagedPayload(ctx, stagedReqId);
    expect(after.tags).toEqual(['idem']);
  });

  it('rejects with 409 when the staged write has already been approved', async () => {
    // P5 review patch: documents the AC behavior that an already-committed
    // staged write cannot be mutated. The route returns problem-details with
    // status 409 and a detail mentioning the current state.
    const stagedReqId = await stageCreateSource(app, {
      image_local_path: 'attachments/img/x.jpg',
    });
    const approveRes = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: stagedReqId,
        human_reasoning: 'approving so we can test the 409 branch',
      },
    });
    expect(approveRes.statusCode).toBe(200);

    const res = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: stagedReqId,
        op: 'create_source',
        patch: { tags: ['too-late'] },
      },
    });
    expect(res.statusCode).toBe(409);
    const body = res.json() as { detail: string; status: number };
    expect(body.status).toBe(409);
    expect(body.detail).toMatch(/approved/);
  });

  it('accepts and echoes _batch_id (Story 6.3 P1)', async () => {
    // P1 critical-bug regression test: the bulk-apply flow forwards a
    // shared _batch_id; the route used to silently 400 on it because the
    // top-level allow-list omitted the field.
    const stagedReqId = await stageCreateSource(app, {
      image_local_path: 'attachments/img/x.jpg',
    });
    const batchId = '01HXBATCH00000000000000ZYXW';
    const res = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: stagedReqId,
        op: 'create_source',
        patch: { tags: ['batched'] },
        _batch_id: batchId,
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { status: string; batch_id?: string };
    expect(body.status).toBe('updated');
    expect(body.batch_id).toBe(batchId);
  });

  it('rejects when the target staged write does not exist', async () => {
    const fakeId = '01HXFAKE0000000000000000ABCDE'.slice(0, 26);
    const res = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        staged_request_id: fakeId,
        op: 'create_source',
        patch: { tags: ['x'] },
      },
    });
    // 500 (internal) is acceptable here — the staging lookup throws and the
    // route surfaces a problem-details. What matters is we don't 200.
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });
});
