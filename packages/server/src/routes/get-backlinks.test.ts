import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  newPersonId,
  newSourceId,
  newFrontmatterBase,
  BatchCommitBuffer,
  StagedWritesEventHub,
  upsertEntity,
  type EntityFile,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

const NOW = '2026-05-11T12:00:00.000Z';

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-backlinks-test-'));
  await initializeDataRepo(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);
  const ctx: ServerContext = {
    dataRepoRoot: dataRoot,
    index,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino({ level: 'silent' }, process.stderr),
  };
  return {
    ctx,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

function personFileWithBacklinks(targetIds: string[]): EntityFile {
  return {
    frontmatter: {
      ...newFrontmatterBase({
        id: newPersonId(),
        type: 'person',
        schemaVersion: 1,
        now: NOW,
        by: { kind: 'human' },
      }),
      display_name: 'Source Person',
    },
    body: targetIds.map((id) => `[[person:${id}]]`).join(' '),
  };
}

describe('GET /api/get_backlinks', () => {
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

  it('returns the backlinks list for a referenced entity, including the source display_name', async () => {
    const targetId = newPersonId();
    // Insert a Person whose body references `targetId`.
    upsertEntity(ctx.index, {
      type: 'person',
      filePath: 'people/p-source.md',
      file: personFileWithBacklinks([targetId]),
    });

    const r = await app.inject({
      method: 'GET',
      url: `/api/get_backlinks?id=${targetId}`,
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as {
      backlinks: Array<{ source_id: string; link_kind: string; display_name: string | null }>;
    };
    expect(body.backlinks).toHaveLength(1);
    expect(body.backlinks[0].link_kind).toBe('explicit');
    // Story 2.4: display_name is JOIN'd from the entities table.
    expect(body.backlinks[0].display_name).toBe('Source Person');
  });

  it('returns an EMPTY backlinks list (NOT 404) for an unknown-but-valid ID', async () => {
    const unknownId = newSourceId();
    const r = await app.inject({
      method: 'GET',
      url: `/api/get_backlinks?id=${unknownId}`,
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { backlinks: unknown[] };
    expect(body.backlinks).toEqual([]);
  });

  it('returns 400 Problem-Details for invalid ID grammar', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/get_backlinks?id=this-is-not-an-id',
    });
    expect(r.statusCode).toBe(400);
    expect(r.headers['content-type']).toContain('application/problem+json');
    const body = r.json() as { type: string; status: number };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    expect(body.status).toBe(400);
  });

  it('returns 400 Problem-Details for missing id', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/get_backlinks',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
  });

  it('POST variant works identically with body', async () => {
    const targetId = newPersonId();
    upsertEntity(ctx.index, {
      type: 'person',
      filePath: 'people/p-src.md',
      file: personFileWithBacklinks([targetId]),
    });
    const r = await app.inject({
      method: 'POST',
      url: '/api/get_backlinks',
      headers: { 'content-type': 'application/json' },
      payload: { id: targetId },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { backlinks: unknown[] };
    expect(body.backlinks).toHaveLength(1);
  });

  it('echoes x-request-id in response', async () => {
    const targetId = newPersonId();
    const r = await app.inject({
      method: 'GET',
      url: `/api/get_backlinks?id=${targetId}`,
      headers: { 'x-request-id': '01HX5K3J9P0E2VKQ8M2NWNZA0X' },
    });
    expect(r.headers['x-request-id']).toBe('01HX5K3J9P0E2VKQ8M2NWNZA0X');
  });

  // ── Story 6.4: tag-match backlinks over HTTP ──

  it('Story 6.4: surfaces a tag_match row with source_tags + matched_tags', async () => {
    const personId = newPersonId();
    const sourceId = newSourceId();
    // Person tagged place:cologne; Source also tagged place:cologne plus extras.
    upsertEntity(ctx.index, {
      type: 'person',
      filePath: 'people/p.md',
      file: {
        frontmatter: {
          ...newFrontmatterBase({
            id: personId,
            type: 'person',
            schemaVersion: 1,
            now: NOW,
            by: { kind: 'human' },
          }),
          display_name: 'Otto',
          tags: ['place:cologne', 'event:1900-census'],
        },
        body: '',
      },
    });
    upsertEntity(ctx.index, {
      type: 'source',
      filePath: 'sources/s.md',
      file: {
        frontmatter: {
          ...newFrontmatterBase({
            id: sourceId,
            type: 'source',
            schemaVersion: 1,
            now: NOW,
            by: { kind: 'human' },
          }),
          display_name: 'Family Bible',
          tags: ['place:cologne', 'event:1900-census', 'trip-2026'],
        },
        body: '',
      },
    });

    const r = await app.inject({
      method: 'GET',
      url: `/api/get_backlinks?id=${personId}`,
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as {
      backlinks: Array<{
        source_id: string;
        link_kind: string;
        display_name: string | null;
        source_tags: string[];
        matched_tags: string[];
      }>;
    };
    const row = body.backlinks.find((b) => b.source_id === sourceId);
    expect(row).toBeDefined();
    expect(row?.link_kind).toBe('tag_match');
    expect(row?.display_name).toBe('Family Bible');
    expect(row?.source_tags).toEqual(['event:1900-census', 'place:cologne', 'trip-2026']);
    expect(row?.matched_tags.sort()).toEqual(['event:1900-census', 'place:cologne']);
  });

  it('Story 6.4: explicit backlink suppresses tag_match for the same (source, target) pair', async () => {
    const personId = newPersonId();
    const sourceId = newSourceId();
    upsertEntity(ctx.index, {
      type: 'person',
      filePath: 'people/p.md',
      file: {
        frontmatter: {
          ...newFrontmatterBase({
            id: personId,
            type: 'person',
            schemaVersion: 1,
            now: NOW,
            by: { kind: 'human' },
          }),
          display_name: 'Otto',
          tags: ['place:cologne'],
        },
        body: '',
      },
    });
    upsertEntity(ctx.index, {
      type: 'source',
      filePath: 'sources/s.md',
      file: {
        frontmatter: {
          ...newFrontmatterBase({
            id: sourceId,
            type: 'source',
            schemaVersion: 1,
            now: NOW,
            by: { kind: 'human' },
          }),
          display_name: 'Letter',
          tags: ['place:cologne'],
        },
        // Explicit reference to the Person — should win over tag_match.
        body: `Documenting [[person:${personId}]].`,
      },
    });

    const r = await app.inject({
      method: 'GET',
      url: `/api/get_backlinks?id=${personId}`,
    });
    const body = r.json() as {
      backlinks: Array<{ source_id: string; link_kind: string }>;
    };
    const fromSource = body.backlinks.filter((b) => b.source_id === sourceId);
    expect(fromSource).toHaveLength(1);
    expect(fromSource[0].link_kind).toBe('explicit');
  });

  it('Story 6.4: explicit rows ship empty source_tags + matched_tags', async () => {
    const targetId = newPersonId();
    upsertEntity(ctx.index, {
      type: 'person',
      filePath: 'people/p-source.md',
      file: personFileWithBacklinks([targetId]),
    });
    const r = await app.inject({
      method: 'GET',
      url: `/api/get_backlinks?id=${targetId}`,
    });
    const body = r.json() as {
      backlinks: Array<{ link_kind: string; source_tags: string[]; matched_tags: string[] }>;
    };
    expect(body.backlinks).toHaveLength(1);
    expect(body.backlinks[0].link_kind).toBe('explicit');
    expect(body.backlinks[0].source_tags).toEqual([]);
    expect(body.backlinks[0].matched_tags).toEqual([]);
  });
});
