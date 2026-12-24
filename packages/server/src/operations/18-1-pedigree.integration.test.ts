/**
 * Story 18.1 — `pedigree` on parent/child relations flows through
 * update_person_relations (add + patch) and is mirrored onto the reciprocal.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
  scanEntityFiles,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 12.4 AC12 — end-to-end integration test for the 5 new ops.
 *
 * Walks: create_person → update_person_metadata → create_conclusion
 * (with preferred-flip) → update_person_relations (with auto-mirror)
 * → attach_portrait_to_person — with `approve_staged_write` between
 * each step. Verifies the canonical Person file at every stage.
 *
 * NOTE: this test uses the staged path for create_person (the standard
 * approve loop). The direct-execute path is exercised in
 * `routes/create-person.test.ts`.
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-edit-v1',
};

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-18-1-pedigree-'));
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

interface StagedResponse {
  request_id: string;
  status: string;
  target_entity?: string;
}

async function stageAndApprove(
  app: FastifyInstance,
  url: string,
  payload: unknown,
): Promise<StagedResponse> {
  const stageR = await app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
    payload,
  });
  expect(stageR.statusCode).toBe(200);
  const stageBody = stageR.json() as StagedResponse;
  expect(stageBody.status).toBe('staged');

  const approveR = await app.inject({
    method: 'POST',
    url: '/api/approve_staged_write',
    headers: { 'content-type': 'application/json' },
    payload: {
      staged_request_id: stageBody.request_id,
      human_reasoning: 'approved by 18.1 pedigree test',
    },
  });
  expect(approveR.statusCode).toBe(200);
  return stageBody;
}

async function readPersonFile(
  dataRoot: string,
  personId: string,
): Promise<string> {
  return readFile(path.join(dataRoot, 'people', `${personId}.md`), 'utf8');
}


describe('Story 18.1 — relation pedigree end-to-end', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtx();
    ctx = r.ctx;
    cleanup = r.cleanup;
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('add with pedigree: candidate mirrors onto the parent; patch to adoptive updates both sides', async () => {
    await stageAndApprove(app, '/api/create_person', { display_name: 'Walsh, Patrick', sex: 'male' });
    await stageAndApprove(app, '/api/create_person', { display_name: 'Walsh, Denis', sex: 'male' });
    const files = ((await scanEntityFiles(ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`)).filter((f) => f.startsWith('P-')).sort();
    const [childId, parentId] = files.map((f) => f.replace(/\.md$/, '')) as [string, string];

    await stageAndApprove(app, '/api/update_person_relations', {
      entity_id: childId,
      action: 'add',
      kind: 'parent',
      other_id: parentId,
      surety: 'low',
      pedigree: 'candidate',
      reasoning: 'Kilmurry baptism, 1832',
      auto_mirror: true,
    });
    let child = await readPersonFile(ctx.dataRepoRoot, childId);
    let parent = await readPersonFile(ctx.dataRepoRoot, parentId);
    expect(child).toMatch(/kind: parent[\s\S]*pedigree: candidate/);
    expect(parent).toMatch(/kind: child[\s\S]*pedigree: candidate/);

    await stageAndApprove(app, '/api/update_person_relations', {
      entity_id: childId,
      action: 'update',
      kind: 'parent',
      other_id: parentId,
      patch: { pedigree: 'adoptive' },
      auto_mirror: true,
    });
    child = await readPersonFile(ctx.dataRepoRoot, childId);
    parent = await readPersonFile(ctx.dataRepoRoot, parentId);
    expect(child).toContain('pedigree: adoptive');
    expect(parent).toContain('pedigree: adoptive');
    expect(child).not.toContain('pedigree: candidate');
  }, 30_000);
});
