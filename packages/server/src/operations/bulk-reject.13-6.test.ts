/**
 * Story 13.6 — bulk-reject binary cleanup tests.
 *
 * Focused tests on `executeBulkRejectStagedWrites`'s post-rejection binary
 * unlink behavior. Uses real ephemeral data repos + real SQLite + the full
 * HTTP route stack so the create_attachment flow can stage a real proposal
 * the bulk-reject path can then process.
 */
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from './index.js';
import type { ServerContext } from '../context.js';

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT_HEADERS = {
  'x-ai-model': 'claude-sonnet-4-7',
  'x-ai-version': '2026-04-30',
  'x-ai-prompt-template-id': 'research-v1',
};
const VALID_AT_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA5T';

async function makeApp() {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-bulk-reject-136-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
  const index = await IndexDatabase.openInMemory();
  const validator = new SchemaValidator();
  await validator.init();
  const ctx: ServerContext = {
    dataRepoRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino({ level: 'silent' }),
    identity: TEST_IDENTITY,
    port: 0,
    now: () => '2026-05-19T12:00:00.000Z',
  };
  const app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  return {
    app,
    ctx,
    cleanup: async () => {
      await app.close();
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    },
  };
}

/** Stage a create_attachment proposal by writing a real binary + calling the HTTP route. */
async function stageCreateAttachment(
  app: FastifyInstance,
  ctx: ServerContext,
  attachmentId: string,
  body: Buffer,
): Promise<{ stagedRequestId: string; localPath: string; absPath: string }> {
  const localPath = `attachments/img/01HX${attachmentId.slice(-12)}-test.png`;
  const absPath = path.join(ctx.dataRepoRoot, localPath);
  await mkdir(path.dirname(absPath), { recursive: true });
  await writeFile(absPath, body);
  const sha = createHash('sha256').update(body).digest('hex');

  const r = await app.inject({
    method: 'POST',
    url: '/api/create_attachment',
    headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
    payload: {
      attachment_id: attachmentId,
      kind: 'img',
      mime: 'image/png',
      local_path: localPath,
      sha256: sha,
      size_bytes: body.length,
    },
  });
  if (r.statusCode !== 200) {
    throw new Error(`stageCreateAttachment failed: ${r.statusCode} ${r.body}`);
  }
  const stagedRequestId = (r.json() as { request_id: string }).request_id;
  return { stagedRequestId, localPath, absPath };
}

describe('executeBulkRejectStagedWrites — Story 13.6 binary cleanup', () => {
  let app: FastifyInstance;
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const a = await makeApp();
    app = a.app;
    ctx = a.ctx;
    cleanup = a.cleanup;
  });

  afterEach(async () => {
    await cleanup();
  });

  it('Story 13.6 AC #5: full-batch reject deletes the orphaned binary', async () => {
    const body = Buffer.from('synthetic png content for cleanup test');
    const staged = await stageCreateAttachment(app, ctx, VALID_AT_ID, body);
    // Sanity: binary exists pre-reject.
    await expect(stat(staged.absPath)).resolves.toBeDefined();

    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_ids: [staged.stagedRequestId],
        human_reasoning: 'reject the chained upload',
      },
    });
    expect(r.statusCode).toBe(200);
    const body_resp = r.json() as {
      per_item: Array<{
        staged_request_id: string;
        status: string;
        binary_unlinked?: boolean | 'missing';
      }>;
    };
    expect(body_resp.per_item.length).toBe(1);
    expect(body_resp.per_item[0]!.status).toBe('rejected');
    expect(body_resp.per_item[0]!.binary_unlinked).toBe(true);
    // Binary is gone.
    await expect(stat(staged.absPath)).rejects.toThrow();
  });

  it('Story 13.6 AC #5: missing-binary cleanup reports "missing" not failure', async () => {
    const body = Buffer.from('synthetic png');
    const staged = await stageCreateAttachment(app, ctx, VALID_AT_ID, body);
    // Pre-delete the binary so the unlink call hits ENOENT.
    await rm(staged.absPath);

    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_ids: [staged.stagedRequestId],
        human_reasoning: 'reject already-missing binary',
      },
    });
    expect(r.statusCode).toBe(200);
    const body_resp = r.json() as {
      per_item: Array<{ status: string; binary_unlinked?: boolean | 'missing' }>;
    };
    expect(body_resp.per_item[0]!.status).toBe('rejected');
    expect(body_resp.per_item[0]!.binary_unlinked).toBe('missing');
  });

  // Story 13.6 review P12 (AC #11): partial-reject orphan-risk warn log.
  it('Story 13.6 AC #8: partial-reject of create_attachment with surviving attach_to_entity emits warn log', async () => {
    const VALID_PERSON_ID = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    const PERSON_BATCH = '01HX13_6PARTIAL_REJECT_BATCH';
    // Seed a Person on disk so attach_to_entity can resolve target.
    const peopleDir = path.join(ctx.dataRepoRoot, 'people');
    await mkdir(peopleDir, { recursive: true });
    await writeFile(
      path.join(peopleDir, `${VALID_PERSON_ID}.md`),
      `---
id: ${VALID_PERSON_ID}
type: person
schema_version: 1
display_name: Partial Reject Test
visibility: private
created: 2026-05-19T00:00:00.000Z
updated: 2026-05-19T00:00:00.000Z
created_by:
  kind: human
updated_by:
  kind: human
tags: []
---

`,
      'utf8',
    );

    // Stage create_attachment + attach_to_entity in the SAME batch.
    const body = Buffer.from('synthetic png for partial-reject orphan test');
    const sha = createHash('sha256').update(body).digest('hex');
    const localPath = `attachments/img/01HXPARTIAL-test.png`;
    const absPath = path.join(ctx.dataRepoRoot, localPath);
    await mkdir(path.dirname(absPath), { recursive: true });
    await writeFile(absPath, body);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/create_attachment',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: {
        attachment_id: VALID_AT_ID,
        kind: 'img',
        mime: 'image/png',
        local_path: localPath,
        sha256: sha,
        size_bytes: body.length,
        _batch_id: PERSON_BATCH,
      },
    });
    expect(createRes.statusCode).toBe(200);
    const createBody = createRes.json() as { request_id: string };
    const createStagedId = createBody.request_id;

    const attachRes = await app.inject({
      method: 'POST',
      url: '/api/attach_to_entity',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: {
        target_entity: VALID_PERSON_ID,
        attachment_id: VALID_AT_ID,
        role: 'portrait',
        _batch_id: PERSON_BATCH,
      },
    });
    expect(attachRes.statusCode).toBe(200);

    // Capture log lines via a hook into ctx.logger.
    const logEntries: Array<{ obj: Record<string, unknown>; msg: string }> = [];
    const origWarn = ctx.logger.warn.bind(ctx.logger);
    ctx.logger.warn = ((obj: unknown, msg?: string) => {
      logEntries.push({
        obj: (obj ?? {}) as Record<string, unknown>,
        msg: msg ?? '',
      });
      return origWarn(obj as Parameters<typeof origWarn>[0], msg);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any;

    // PARTIAL reject: only the create_attachment, NOT the attach_to_entity.
    const rejectRes = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_ids: [createStagedId],
        human_reasoning: 'reject only the create_attachment',
      },
    });
    expect(rejectRes.statusCode).toBe(200);

    const orphanLog = logEntries.find((e) => e.msg === 'partial_reject_orphan_risk');
    expect(orphanLog).toBeDefined();
    expect(orphanLog?.obj['batch_id']).toBe(PERSON_BATCH);
    expect(orphanLog?.obj['orphaned_attachment_id']).toBe(VALID_AT_ID);
    expect(Array.isArray(orphanLog?.obj['surviving_attach_to_entity_request_ids'])).toBe(true);
  });

  // Story 13.6 review P12 (AC #11): permission-denied unlink reports binary_unlinked=false.
  it('Story 13.6 AC #5: permission-denied (EACCES/EISDIR-style) unlink reports binary_unlinked=false', async () => {
    const body = Buffer.from('png');
    const staged = await stageCreateAttachment(app, ctx, VALID_AT_ID, body);
    // Replace the file with a DIRECTORY so unlink() fails with EISDIR.
    const fsp = await import('node:fs/promises');
    await fsp.rm(staged.absPath);
    await fsp.mkdir(staged.absPath, { recursive: true });

    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_ids: [staged.stagedRequestId],
        human_reasoning: 'reject',
      },
    });
    expect(r.statusCode).toBe(200);
    const body_resp = r.json() as {
      per_item: Array<{ status: string; binary_unlinked?: boolean | 'missing' }>;
    };
    expect(body_resp.per_item[0]!.status).toBe('rejected');
    expect(body_resp.per_item[0]!.binary_unlinked).toBe(false);
    // Cleanup the directory.
    await fsp.rm(staged.absPath, { recursive: true, force: true });
  });

  it('Story 13.6 AC #5: non-create_attachment ops do NOT carry binary_unlinked', async () => {
    // Stage a regular create_source (no binary).
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: 'a source with no attachment' },
    });
    const stagedId = (r1.json() as { request_id: string }).request_id;

    const r2 = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_ids: [stagedId],
        human_reasoning: 'reject the source',
      },
    });
    expect(r2.statusCode).toBe(200);
    const body_resp = r2.json() as {
      per_item: Array<{ status: string; binary_unlinked?: boolean | 'missing' }>;
    };
    expect(body_resp.per_item[0]!.status).toBe('rejected');
    expect('binary_unlinked' in body_resp.per_item[0]!).toBe(false);
  });
});
