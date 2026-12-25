import { existsSync } from 'node:fs';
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
  archiveDecidedStagingFiles,
  getStagedWriteRow,
  git,
  gitInit,
  initializeDataRepo,
  upsertStagedWriteRow,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import type { StagedWriteDetailDto } from './get-staged-write.js';

/**
 * Story 26.9 — decided proposals leave staging/: the review detail page reads
 * them from git; "already decided" answers are unchanged (409 / terminal).
 */

const IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT_HEADERS = { 'x-ai-model': 'claude-sonnet-4-7', 'x-ai-version': '2026-04-30', 'x-ai-prompt-template-id': 'research-v1' };
const HUMAN_UI_HEADERS = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-reasoning-edit-v1' };

describe('Story 26.9: decided proposals over HTTP', () => {
  let ctx: ServerContext;
  let app: FastifyInstance;
  let root: string;
  let index: IndexDatabase;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-server-26-9-'));
    await initializeDataRepo(root);
    await gitInit(root);
    index = await IndexDatabase.openInMemory();
    const validator = new SchemaValidator();
    await validator.init();
    let n = 0;
    ctx = {
      dataRepoRoot: root,
      index,
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      logger: pino({ level: 'silent' }),
      identity: IDENTITY,
      port: 0,
      now: () => `2026-05-13T13:00:00.${String(++n).padStart(3, '0')}Z`,
    };
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  });
  afterAll(async () => {
    await app.close();
    index.close();
    await rm(root, { recursive: true, force: true });
  });

  async function proposeSource(title: string): Promise<string> {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title, source_type: 'document' },
    });
    expect(r.statusCode).toBe(200);
    return (r.json() as { request_id: string }).request_id;
  }
  const detail = (id: string) => app.inject({ method: 'GET', url: `/api/get_staged_write?request_id=${id}` });

  it('get_staged_write of an edit-approved write: from history, with the decision, reasoning and edited payload', async () => {
    const id = await proposeSource('original title');
    const a = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_id: id, human_reasoning: 'renamed', edit_payload: { title: 'edited title' } },
    });
    expect(a.statusCode).toBe(200);
    const row = getStagedWriteRow(index, id)!;
    expect(existsSync(path.join(root, row.file_path))).toBe(false);
    const r = await detail(id);
    expect(r.statusCode).toBe(200);
    const body = r.json() as StagedWriteDetailDto;
    expect(body).toMatchObject({ request_id: id, status: 'approved', human_decision: 'approve', human_reasoning: 'renamed', file_path: row.file_path });
    expect((body.payload as { title: string }).title).toBe('edited title');
    expect(body.proposed_by.model).toBe('claude-sonnet-4-7');
    expect(body.updated).toMatch(/^2026-05-13T13:00:00\.\d{3}Z$/);
  });

  it('get_staged_write of a rejected write', async () => {
    const id = await proposeSource('to reject');
    const r0 = await app.inject({
      method: 'POST',
      url: '/api/reject_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_id: id, human_reasoning: 'duplicate' },
    });
    expect(r0.statusCode).toBe(200);
    const body = (await detail(id)).json() as StagedWriteDetailDto;
    expect(body).toMatchObject({ status: 'rejected', human_decision: 'reject', human_reasoning: 'duplicate' });
  });

  it('update_staged_payload on a decided write: still 409; approve with edit_payload: still the terminal error', async () => {
    const id = await proposeSource('decided then edited');
    await app.inject({
      method: 'POST',
      url: '/api/reject_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_id: id, human_reasoning: 'no' },
    });
    const u = await app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { staged_request_id: id, op: 'create_source', patch: { tags: ['x'] } },
    });
    expect(u.statusCode).toBe(409);
    expect((u.json() as { detail: string }).detail).toContain('cannot modify a rejected staged write');
    const a = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_id: id, human_reasoning: 'x', edit_payload: { title: 'y' } },
    });
    expect(a.statusCode).toBe(400);
    expect((a.json() as { detail: string }).detail).toContain('/status: staging row is already rejected; terminal');
  });

  it('a decided file not archived yet is read from disk; after the archive, from history; neither → 404', async () => {
    // A legacy decided file: the decision written into the file, still on disk.
    const id = await proposeSource('legacy');
    const row = getStagedWriteRow(index, id)!;
    const fs = await import('node:fs/promises');
    const abs = path.join(root, row.file_path);
    const raw = await fs.readFile(abs, 'utf8');
    await fs.writeFile(abs, raw.replace('status: proposed', 'status: approved').replace('human_decision: null', 'human_decision: approve').replace('human_reasoning: null', 'human_reasoning: old'));
    await git(root, ['add', row.file_path]);
    await git(root, ['-c', `user.name=${IDENTITY.name}`, '-c', `user.email=${IDENTITY.email}`, 'commit', '-qm', 'legacy decision']);
    upsertStagedWriteRow(index, { ...row, status: 'approved' });
    let body = (await detail(id)).json() as StagedWriteDetailDto;
    expect(body).toMatchObject({ status: 'approved', human_reasoning: 'old' });

    const res = await archiveDecidedStagingFiles({ dataRepoRoot: root, identity: IDENTITY });
    expect(res.archived).toBeGreaterThanOrEqual(1);
    expect(existsSync(abs)).toBe(false);
    body = (await detail(id)).json() as StagedWriteDetailDto;
    expect(body).toMatchObject({ status: 'approved', human_reasoning: 'old' });

    // A terminal row pointing at a path that never existed.
    upsertStagedWriteRow(index, { ...row, request_id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', file_path: 'staging/nowhere/01ARZ3NDEKTSV4RRFFQ69G5FAV.md' });
    const missing = await detail('01ARZ3NDEKTSV4RRFFQ69G5FAV');
    expect(missing.statusCode).toBe(404);
  });
});
