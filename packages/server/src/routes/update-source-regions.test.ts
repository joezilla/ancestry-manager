import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  newSourceId,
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
 * Story 3.2 — Tests for POST /api/update_source_regions.
 *
 * Uses "human-shaped" agent provenance headers (the SPA sends
 * `x-ai-model: human-ui`); the registerWriteRoute pipeline requires agent
 * provenance per the v0.5 deviation documented in Story 2.6.
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-region-edit-v1',
};

// Crockford base32 excludes I, L, O, U — keep mnemonic prefixes ASCII-safe.
const REG_A = 'REG-01HXREGN0000000000000AAAAB';
const REG_B = 'REG-01HXREGN0000000000000BBBBC';

async function makeCtxWithSeededSource(): Promise<{
  ctx: ServerContext;
  sourceId: string;
  cleanup: () => Promise<void>;
}> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-update-source-regions-test-'));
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
title: Cologne Parish Baptism Register
source_type: baptismal_record
visibility: private
created: 2026-05-01T00:00:00.000Z
updated: 2026-05-01T00:00:00.000Z
created_by:
  kind: human
updated_by:
  kind: human
image_local_path: attachments/img/cologne-001.jpg
---

# Cologne Parish Baptism Register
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
      return `2026-05-11T12:00:00.${ms}Z`;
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

function rect(reg: string, x: number, y: number, w: number, h: number) {
  return {
    id: reg,
    shape: { kind: 'rectangle' as const, x, y, w, h },
    created: '2026-05-12T08:00:00.000Z',
    created_by: { kind: 'human' as const },
  };
}

describe('POST /api/update_source_regions (Story 3.2)', () => {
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

  it('happy path: stages the write and returns {request_id, status: staged}', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: sourceId,
        regions: [rect(REG_A, 0.1, 0.1, 0.2, 0.3)],
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { request_id: string; status: string };
    expect(body.status).toBe('staged');
    expect(typeof body.request_id).toBe('string');
  });

  it('happy path: empty regions array atomically clears all regions', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id: sourceId, regions: [] },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { status: string };
    expect(body.status).toBe('staged');
  });

  it('accepts a transcription attachment on a region', async () => {
    const region = {
      ...rect(REG_A, 0.1, 0.1, 0.2, 0.3),
      attachment: { kind: 'transcription' as const, text: 'Otto Reppot, born 1857' },
    };
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id: sourceId, regions: [region] },
    });
    expect(r.statusCode).toBe(200);
  });

  it('rejects entity_id with wrong prefix', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: 'P-01HXPERSN00000000000000AAB',
        regions: [],
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string; detail: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    expect(body.detail).toMatch(/Source ID/);
  });

  it('rejects when regions is not an array', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id: sourceId, regions: 'oops' },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/must be an array/);
  });

  it('rejects region with bad id grammar', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: sourceId,
        regions: [{ ...rect('REG-too-short', 0.1, 0.1, 0.2, 0.3) }],
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/REG-<ULID>/);
  });

  it('rejects duplicate region ids in the same payload', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: sourceId,
        regions: [rect(REG_A, 0, 0, 0.1, 0.1), rect(REG_A, 0.5, 0.5, 0.1, 0.1)],
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/duplicate region id/);
  });

  it('rejects shape.kind that is not "rectangle" (polygon deferred)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: sourceId,
        regions: [
          {
            id: REG_A,
            shape: { kind: 'polygon', points: [{ x: 0, y: 0 }] },
            created: '2026-05-12T08:00:00.000Z',
            created_by: { kind: 'human' },
          },
        ],
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    // Either branch is a valid rejection — `points` is unexpected for the
    // rectangle shape's allow-list, AND `kind` is not 'rectangle'. Both block
    // polygons today.
    expect(body.detail).toMatch(/rectangle|unexpected property 'points'/);
  });

  it('rejects out-of-range x coordinate', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: sourceId,
        regions: [rect(REG_A, 1.5, 0, 0.1, 0.1)],
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/normalized 0\.\.1/);
  });

  it('rejects zero-width rectangle (w must be > 0)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: sourceId,
        regions: [rect(REG_A, 0, 0, 0, 0.1)],
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/width\/height/);
  });

  it('rejects extra top-level property on the args envelope', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: sourceId,
        regions: [],
        unexpected_field: 'reject me',
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/unexpected property 'unexpected_field'/);
  });

  it('rejects extra property nested inside a region shape', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        entity_id: sourceId,
        regions: [
          {
            id: REG_A,
            shape: { kind: 'rectangle', x: 0, y: 0, w: 0.1, h: 0.1, rotation: 30 },
            created: '2026-05-12T08:00:00.000Z',
            created_by: { kind: 'human' },
          },
        ],
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/shape has unexpected property 'rotation'/);
  });

  it('idempotency: replaying the same x-request-id returns the original result without re-staging', async () => {
    const requestId = newRequestId();
    const payload = {
      entity_id: sourceId,
      regions: [rect(REG_A, 0.1, 0.1, 0.2, 0.3), rect(REG_B, 0.4, 0.4, 0.1, 0.1)],
    };
    const first = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', 'x-request-id': requestId, ...HUMAN_UI_HEADERS },
      payload,
    });
    const second = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', 'x-request-id': requestId, ...HUMAN_UI_HEADERS },
      payload,
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
  });

  it('P9: rejects attachment.kind that is not a string (e.g., number or null)', async () => {
    const region = {
      ...rect(REG_A, 0, 0, 0.1, 0.1),
      // Non-string kind survives the JSON round-trip unlike `toJSON`-shapes.
      // Both null and a numeric literal exercise the P9 guard.
      attachment: { kind: 42, text: 'x' },
    };
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id: sourceId, regions: [region] },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/required and must be a string/);
  });

  it('P9: rejects attachment.kind === null', async () => {
    const region = {
      ...rect(REG_A, 0, 0, 0.1, 0.1),
      attachment: { kind: null, text: 'x' },
    };
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id: sourceId, regions: [region] },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/required and must be a string/);
  });

  it('P11: rejects region.created that is not a parseable ISO 8601 string', async () => {
    const region = {
      ...rect(REG_A, 0, 0, 0.1, 0.1),
      created: 'yesterday', // not parseable as date-time
    };
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id: sourceId, regions: [region] },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/parseable ISO 8601/);
  });

  it('rejects claim attachment with bad evidence_id grammar', async () => {
    const region = {
      ...rect(REG_A, 0, 0, 0.1, 0.1),
      attachment: { kind: 'claim' as const, evidence_id: 'EV-too-short' },
    };
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_source_regions',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { entity_id: sourceId, regions: [region] },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/EV-<ULID>/);
  });
});
