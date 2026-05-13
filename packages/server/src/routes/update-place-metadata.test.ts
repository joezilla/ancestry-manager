import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  newPlaceId,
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
 * Story 5.1 — POST /api/update_place_metadata route tests.
 *
 * Mirrors the Story 3.4 update_source_metadata test layout. Covers the new
 * Place-specific shape (names[], hierarchy[], coordinates) and verifies the
 * code-review patches port cleanly (whitespace display_name rejection,
 * DateValue boundary validation, non-editable field rejection).
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-reasoning-edit-v1',
};

async function makeCtxWithSeededPlace(): Promise<{
  ctx: ServerContext;
  placeId: string;
  cleanup: () => Promise<void>;
}> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-update-place-md-test-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);

  const placeId = newPlaceId();
  const placesDir = path.join(dataRoot, 'places');
  await mkdir(placesDir, { recursive: true });
  const md = `---
id: ${placeId}
type: place
schema_version: 1
display_name: Cologne
visibility: private
created: 2026-05-01T00:00:00.000Z
updated: 2026-05-01T00:00:00.000Z
created_by:
  kind: human
updated_by:
  kind: human
names:
  - name: Cologne
hierarchy: []
---

(no body)
`;
  await writeFile(path.join(placesDir, `${placeId}.md`), md, 'utf8');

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
    placeId,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

describe('POST /api/update_place_metadata (Story 5.1)', () => {
  let ctx: ServerContext;
  let placeId: string;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtxWithSeededPlace();
    ctx = r.ctx;
    placeId = r.placeId;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('happy path: single-field display_name edit returns {request_id, status: staged}', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { place_id: placeId, frontmatter: { display_name: 'Köln' } },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { request_id: string; status: string };
    expect(body.status).toBe('staged');
  });

  it('happy path: multi-name temporal history (Königsberg → Kaliningrad)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        place_id: placeId,
        frontmatter: {
          names: [
            {
              name: 'Königsberg',
              language: 'de',
              to: { precision: 'exact', value: '1946-04-09', surety: 'high' },
            },
            {
              name: 'Kaliningrad',
              language: 'ru',
              from: { precision: 'exact', value: '1946-04-09', surety: 'high' },
            },
          ],
        },
      },
    });
    expect(r.statusCode).toBe(200);
  });

  it('happy path: hierarchy entry with parent_id', async () => {
    // Crockford-Base32 alphabet excludes I, L, O, U; use 'X' filler that's
    // in-alphabet. 26 chars after the PL- prefix.
    const validParent = 'PL-01HXPXXXXXXXXXXXXXXXXX2PRT';
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        place_id: placeId,
        frontmatter: {
          hierarchy: [{ parent_id: validParent }],
        },
      },
    });
    expect(r.statusCode).toBe(200);
  });

  it('rejects when place_id has wrong prefix', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        place_id: 'P-01HXPERSON00000000000000AB',
        frontmatter: { display_name: 'x' },
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
  });

  it('rejects when frontmatter is empty', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { place_id: placeId, frontmatter: {} },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects non-editable field (system-owned: id)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        place_id: placeId,
        frontmatter: { id: 'PL-EVILEVIL000000000000000', display_name: 'x' },
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain("field 'id' is not editable");
  });

  it('rejects whitespace-only display_name (P7 lesson)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { place_id: placeId, frontmatter: { display_name: '   ' } },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain('non-whitespace');
  });

  it('rejects inverted-range Between in names[].from (P6 lesson)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        place_id: placeId,
        frontmatter: {
          names: [
            {
              name: 'Königsberg',
              from: { precision: 'between', from: '1946', to: '1255', surety: 'medium' },
            },
          ],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain('between.from must be ≤');
  });

  it('rejects malformed Exact DateValue (year-only)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        place_id: placeId,
        frontmatter: {
          names: [{ name: 'X', from: { precision: 'exact', value: '1850', surety: 'high' } }],
        },
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects names entry with missing name field', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        place_id: placeId,
        frontmatter: { names: [{ language: 'de' }] },
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects hierarchy entry with malformed parent_id', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        place_id: placeId,
        frontmatter: { hierarchy: [{ parent_id: 'not-a-place-id' }] },
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects coordinates outside valid lat/lon ranges', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        place_id: placeId,
        frontmatter: { coordinates: { latitude: 200, longitude: 0 } },
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('accepts valid coordinates with precision_meters', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        place_id: placeId,
        frontmatter: {
          coordinates: { latitude: 50.9375, longitude: 6.9603, precision_meters: 100 },
        },
      },
    });
    expect(r.statusCode).toBe(200);
  });

  it('is idempotent on retry (same request_id returns the original response)', async () => {
    const reqId = newRequestId();
    const first = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: {
        'content-type': 'application/json',
        'x-request-id': reqId,
        ...HUMAN_UI_HEADERS,
      },
      payload: { place_id: placeId, frontmatter: { display_name: 'Once' } },
    });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({
      method: 'POST',
      url: '/api/update_place_metadata',
      headers: {
        'content-type': 'application/json',
        'x-request-id': reqId,
        ...HUMAN_UI_HEADERS,
      },
      payload: { place_id: placeId, frontmatter: { display_name: 'Once' } },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
  });
});
