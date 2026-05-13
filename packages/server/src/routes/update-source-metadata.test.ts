import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  newRequestId,
  newSourceId,
  SchemaValidator,
  BatchCommitBuffer,
  StagedWritesEventHub,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 3.4 — POST /api/update_source_metadata route tests.
 * Validates that the partial-frontmatter merge stages cleanly, rejects
 * non-editable fields at the boundary, and refuses empty patches.
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-reasoning-edit-v1',
};

async function makeCtxWithSeededSource(): Promise<{
  ctx: ServerContext;
  sourceId: string;
  cleanup: () => Promise<void>;
}> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-update-source-md-test-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);

  const sourceId = newSourceId();
  const sourcesDir = path.join(dataRoot, 'sources');
  await mkdir(sourcesDir, { recursive: true });
  const md = `---
id: ${sourceId}
type: source
schema_version: 1
title: Untitled scan
visibility: private
created: 2026-05-01T00:00:00.000Z
updated: 2026-05-01T00:00:00.000Z
created_by:
  kind: human
updated_by:
  kind: human
tags:
  - trip-2026-04
---

(no body)
`;
  await writeFile(path.join(sourcesDir, `${sourceId}.md`), md, 'utf8');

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
    sourceId,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

describe('POST /api/update_source_metadata (Story 3.4)', () => {
  let ctx: ServerContext;
  let sourceId: string;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtxWithSeededSource();
    ctx = r.ctx;
    sourceId = r.sourceId;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('happy path: single-field title edit returns {request_id, status: staged}', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { source_id: sourceId, frontmatter: { title: 'Cologne parish register, p. 7' } },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { request_id: string; status: string };
    expect(body.status).toBe('staged');
    expect(typeof body.request_id).toBe('string');
  });

  it('happy path: multi-field edit (title + author + visibility)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        source_id: sourceId,
        frontmatter: {
          title: 'New title',
          author: 'Kölnische Zeitung',
          visibility: 'family_only',
        },
      },
    });
    expect(r.statusCode).toBe(200);
  });

  it('toggles retained_without_transcription = true', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { source_id: sourceId, frontmatter: { retained_without_transcription: true } },
    });
    expect(r.statusCode).toBe(200);
  });

  it('rejects when source_id has wrong prefix', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        source_id: 'P-01HXPERSON00000000000000AB',
        frontmatter: { title: 'x' },
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
  });

  it('rejects when frontmatter is empty (no editable fields)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { source_id: sourceId, frontmatter: {} },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects when frontmatter contains a non-editable field (system-owned: id)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        source_id: sourceId,
        frontmatter: { id: 'S-EVILEVILEVILEVILEVILEVIL00', title: 'x' },
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain("field 'id' is not editable");
  });

  it('rejects when frontmatter contains regions (system-owned)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        source_id: sourceId,
        frontmatter: { regions: [] },
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects an invalid visibility value', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { source_id: sourceId, frontmatter: { visibility: 'world_visible' } },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects an empty title (must be non-empty when supplied)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { source_id: sourceId, frontmatter: { title: '' } },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects a non-boolean retained_without_transcription', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        source_id: sourceId,
        frontmatter: { retained_without_transcription: 'yes' as unknown as boolean },
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects extra top-level properties (unexpected key)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        source_id: sourceId,
        frontmatter: { title: 'ok' },
        // @ts-expect-error — exercising the boundary rejection
        sneaky_field: 'malicious',
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('is idempotent on retry (same request_id returns the original response)', async () => {
    const reqId = newRequestId();
    const first = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: {
        'content-type': 'application/json',
        'x-request-id': reqId,
        ...HUMAN_UI_HEADERS,
      },
      payload: { source_id: sourceId, frontmatter: { title: 'Once' } },
    });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: {
        'content-type': 'application/json',
        'x-request-id': reqId,
        ...HUMAN_UI_HEADERS,
      },
      payload: { source_id: sourceId, frontmatter: { title: 'Once' } },
    });
    expect(second.statusCode).toBe(200);
    // Same request_id → server's processed_requests table returns the
    // original response (Top-10 Rule 8).
    expect(second.json()).toEqual(first.json());
  });
});
