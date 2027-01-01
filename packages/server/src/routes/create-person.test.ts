import { mkdtemp, rm, readFile } from 'node:fs/promises';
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
  scanEntityFiles,
  resolveEntityPath,
  git,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 12.4 Task 4 — POST /api/create_person route tests.
 *
 * Covers: standard staged path (default), direct-execute path
 * (`direct_execute: true`), provenance-header enforcement, and
 * idempotent replay on direct-execute.
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-create-person-v1',
};

async function makeCtx(): Promise<{
  ctx: ServerContext;
  cleanup: () => Promise<void>;
}> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-create-person-route-test-'));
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
      return `2026-05-16T12:00:00.${ms}Z`;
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

describe('POST /api/create_person', () => {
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

  it('standard mode: stages the write and returns {request_id, status:"staged"}', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { display_name: 'Reppot, Otto' },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { request_id: string; status: string };
    expect(body.status).toBe('staged');
    expect(typeof body.request_id).toBe('string');
  });

  it('direct_execute mode: creates the Person immediately and returns {person_id, status:"created"}', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        display_name: 'Reppot, Otto',
        sex: 'male',
        living: false,
        direct_execute: true,
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { person_id: string; status: string };
    expect(body.status).toBe('created');
    expect(body.person_id).toMatch(/^P-[0-9A-HJKMNP-TV-Z]{26}$/);
    // The canonical Person file should exist with HumanProvenance.
    const files = (await scanEntityFiles(ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`);
    const file = files.find((f) => f.startsWith(body.person_id));
    expect(file).toBeDefined();
    const content = await readFile((await resolveEntityPath(ctx.dataRepoRoot, 'person', file!.replace(/\.md$/, '')))!, 'utf8');
    expect(content).toContain('kind: human');
    // YAML may quote strings containing commas; accept either form.
    expect(content).toMatch(/display_name: ['"]?Reppot, Otto['"]?/);
    expect(content).toContain('sex: male');
    expect(content).toContain('living: false');
  });

  it('direct_execute mode: response.person_id matches the file id', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { display_name: 'Maria Antoinette', direct_execute: true },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { person_id: string };
    const files = (await scanEntityFiles(ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`);
    // Exactly one Person file should exist.
    expect(files.filter((f) => f.startsWith('P-')).length).toBe(1);
    const content = await readFile((await resolveEntityPath(ctx.dataRepoRoot, 'person', files[0]!.replace(/\.md$/, '')))!, 'utf8');
    expect(content).toContain(`id: ${body.person_id}`);
  });

  it('rejects when display_name is missing (both modes)', async () => {
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { sex: 'male' },
    });
    expect(r1.statusCode).toBe(400);
    const r2 = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { sex: 'male', direct_execute: true },
    });
    expect(r2.statusCode).toBe(400);
  });

  it('rejects request without AI-provenance headers (fail-closed per Top-10 Rule 2)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: { 'content-type': 'application/json' },
      payload: { display_name: 'Otto', direct_execute: true },
    });
    expect(r.statusCode).toBe(400);
  });

  // Review patch (H7) — direct-execute idempotent replay must return the
  // ORIGINAL person_id from the cached transaction, not a freshly minted
  // one. Pitfall 4 explicitly warns about this.
  it('direct_execute replay returns the cached person_id (idempotency)', async () => {
    // Crockford base32 ULID — 26 chars, no I/L/O/U/0+1 confusion-set.
    const replayId = '01HX0000000000000000000000';
    const first = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: {
        'content-type': 'application/json',
        'x-request-id': replayId,
        ...HUMAN_UI_HEADERS,
      },
      payload: { display_name: 'Replayable Person', direct_execute: true },
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json() as { person_id: string; status: string };
    expect(firstBody.status).toBe('created');

    // Second call with the same x-request-id must return the SAME
    // person_id (the one actually persisted), not a newly minted ULID.
    const second = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: {
        'content-type': 'application/json',
        'x-request-id': replayId,
        ...HUMAN_UI_HEADERS,
      },
      payload: { display_name: 'Replayable Person', direct_execute: true },
    });
    expect(second.statusCode).toBe(200);
    const secondBody = second.json() as { person_id: string; status: string };
    expect(secondBody.status).toBe('created');
    expect(secondBody.person_id).toBe(firstBody.person_id);
    // x-replayed header marks the replay for observability.
    expect(second.headers['x-replayed']).toBe('true');
  });
  it('Story 35.10 — direct: created_by is the person (not the human-ui shim) and the commit names the person', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { display_name: 'Keller, Greta', direct_execute: true },
    });
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['person_id', 'status']);
    const content = await readFile((await resolveEntityPath(ctx.dataRepoRoot, 'person', String(body.person_id)))!, 'utf8');
    expect(content).toMatch(/created_by:\n\s+kind: human/);
    expect(content).not.toContain('human-ui');
    expect(content).not.toContain('proposed_by');
    expect(await git(ctx.dataRepoRoot, ['log', '-1', '--format=%B'])).toContain('Keller, Greta');
  });

  it('Story 35.10 — direct: a malformed _batch_id is refused like on every write route', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { display_name: 'Keller, Greta', direct_execute: true, _batch_id: '../not a batch' },
    });
    expect(r.statusCode).toBe(400);
    expect(r.body).toContain('_batch_id');
    expect((await scanEntityFiles(ctx.dataRepoRoot, 'person')).files).toHaveLength(0);
  });
});
