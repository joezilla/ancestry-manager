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
  SchemaValidator,
  BatchCommitBuffer,
  StagedWritesEventHub,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 4.1 — POST /api/create_artifact route tests.
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-reasoning-edit-v1',
};

async function makeCtxWithSeededPerson(): Promise<{
  ctx: ServerContext;
  personId: string;
  cleanup: () => Promise<void>;
}> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-create-artifact-test-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);

  const personId = newPersonId();
  const peopleDir = path.join(dataRoot, 'people');
  await mkdir(peopleDir, { recursive: true });
  const md = `---
id: ${personId}
type: person
schema_version: 1
display_name: "Otto Reppot"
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
  await writeFile(path.join(peopleDir, `${personId}.md`), md, 'utf8');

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
      return `2026-05-12T12:00:00.${String(counter).padStart(3, '0')}Z`;
    },
  };
  return {
    ctx,
    personId,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

describe('POST /api/create_artifact (Story 4.1)', () => {
  let ctx: ServerContext;
  let personId: string;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtxWithSeededPerson();
    ctx = r.ctx;
    personId = r.personId;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('happy path: stages a create_artifact write', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_artifact',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        description: 'Iron Cross 2nd Class, ribbon present, no corrosion.',
        current_custodian_id: personId,
        display_name: 'Iron Cross 2nd Class (Otto Reppot, WWI)',
        artifact_type: 'medal',
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { request_id: string; status: string };
    expect(body.status).toBe('staged');
  });

  it('rejects when description is missing', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_artifact',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { current_custodian_id: personId },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects when description is whitespace-only', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_artifact',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        description: '   ',
        current_custodian_id: personId,
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects when current_custodian_id is not a Person ID', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_artifact',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        description: 'A thing.',
        current_custodian_id: 'S-01HXSOURCE0000000000000ABC',
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects whitespace-only display_name (P7 lesson)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_artifact',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        description: 'A thing.',
        current_custodian_id: personId,
        display_name: '   ',
      },
    });
    expect(r.statusCode).toBe(400);
  });
});
