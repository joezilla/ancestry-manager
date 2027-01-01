import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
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
  git,
  newRequestId,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 12.7 portrait-fix — POST /api/attach_portrait_to_person dual-mode
 * dispatch tests. Covers the new `direct_execute: true` path that lands
 * the portrait change immediately (no review queue) for SPA-initiated
 * writes, and confirms the standard staged path still works for AI peers.
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-attach-portrait-v1',
};

async function makeCtx(): Promise<{
  ctx: ServerContext;
  cleanup: () => Promise<void>;
}> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-attach-portrait-route-test-'));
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
      const ms = String(counter).padStart(3, '0');
      return `2026-05-18T12:00:00.${ms}Z`;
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

/** Mint a Person directly into the repo so attach can run against it. */
async function seedPerson(app: FastifyInstance): Promise<string> {
  const r = await app.inject({
    method: 'POST',
    url: '/api/create_person',
    headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
    payload: { display_name: 'Reppot, Otto', direct_execute: true },
  });
  expect(r.statusCode).toBe(200);
  return (r.json() as { person_id: string }).person_id;
}

/** Write a small valid JPEG-flavored attachment file. */
async function seedAttachment(dataRoot: string, basename: string): Promise<void> {
  const attachmentsDir = path.join(dataRoot, 'attachments', 'img');
  await mkdir(attachmentsDir, { recursive: true });
  // Minimal JPEG SOI/EOI; size-cap + extension-allowlist pass.
  await writeFile(path.join(attachmentsDir, basename), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
}

describe('POST /api/attach_portrait_to_person (Story 12.7 portrait-fix)', () => {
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

  it('direct_execute mode: applies immediately and returns {status:"attached"}', async () => {
    const personId = await seedPerson(app);
    const attachmentBase = '01HX2YZ3AB04-otto.jpg';
    await seedAttachment(ctx.dataRepoRoot, attachmentBase);

    const r = await app.inject({
      method: 'POST',
      url: '/api/attach_portrait_to_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        person_id: personId,
        attachment_id: attachmentBase,
        direct_execute: true,
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { status: string };
    expect(body.status).toBe('attached');
    // No `request_id` field on direct-execute response (vs staged).
    expect((r.json() as Record<string, unknown>).request_id).toBeUndefined();
  });

  it('Review 35.10 — direct: exactly {status:"attached"}, the commit names the attachment, a retry replays the answer', async () => {
    const personId = await seedPerson(app);
    const attachmentBase = '01HX2YZ3AB04-otto.jpg';
    await seedAttachment(ctx.dataRepoRoot, attachmentBase);
    const requestId = newRequestId();
    const send = () => app.inject({
      method: 'POST',
      url: '/api/attach_portrait_to_person',
      headers: { 'content-type': 'application/json', 'x-request-id': requestId, ...HUMAN_UI_HEADERS },
      payload: { person_id: personId, attachment_id: attachmentBase, direct_execute: true },
    });
    const first = await send();
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual({ status: 'attached' });
    const msg = await git(ctx.dataRepoRoot, ['log', '-1', '--format=%B']);
    expect(msg).toContain(attachmentBase);
    expect(msg).toContain('provenance: human');
    const personSrc = await readFile(path.join(ctx.dataRepoRoot, 'people', `${personId}.md`), 'utf8');
    expect(personSrc).toMatch(/updated_by:\n\s+kind: human/);
    expect(personSrc).not.toContain('human-ui');
    const second = await send();
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ status: 'attached' });
    expect(second.headers['x-replayed']).toBe('true');
  });

  it('direct_execute mode: Person frontmatter has portrait_attachment_id set after the write', async () => {
    const personId = await seedPerson(app);
    const attachmentBase = '01HX2YZ3AB04-otto.jpg';
    await seedAttachment(ctx.dataRepoRoot, attachmentBase);

    await app.inject({
      method: 'POST',
      url: '/api/attach_portrait_to_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        person_id: personId,
        attachment_id: attachmentBase,
        direct_execute: true,
      },
    });

    // Locate the Person file in the repo and verify the frontmatter
    // includes portrait_attachment_id.
    const personPath = path.join(ctx.dataRepoRoot, 'people', `${personId}.md`);
    const personSrc = await readFile(personPath, 'utf8');
    expect(personSrc).toContain(`portrait_attachment_id: ${attachmentBase}`);
  });

  it('standard mode: stages the write and returns {request_id, status:"staged"} (no direct_execute flag)', async () => {
    const personId = await seedPerson(app);
    const attachmentBase = '01HX2YZ3AB04-otto.jpg';
    await seedAttachment(ctx.dataRepoRoot, attachmentBase);

    const r = await app.inject({
      method: 'POST',
      url: '/api/attach_portrait_to_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        person_id: personId,
        attachment_id: attachmentBase,
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { request_id: string; status: string };
    expect(body.status).toBe('staged');
    expect(typeof body.request_id).toBe('string');
  });

  it('direct_execute mode: rejects an attachment that does not exist on disk', async () => {
    const personId = await seedPerson(app);

    const r = await app.inject({
      method: 'POST',
      url: '/api/attach_portrait_to_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        person_id: personId,
        attachment_id: '01HX2YZ3AB04-missing.jpg',
        direct_execute: true,
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('attach_portrait_to_person');
  });
});
