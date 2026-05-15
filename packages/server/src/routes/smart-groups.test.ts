import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  parseFrontmatter,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 8.2 — Smart Groups HTTP route tests.
 *
 * Exercises the full create → list → detail → update → delete flow end-to-end
 * through Fastify's inject(). Never mocks git (Top-10 Rule 1 + project-context
 * testing rules). Verifies canonical-store file shape (AC21), AC27 log
 * structure, and ProblemDetails on every validation/not-found branch.
 */

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const VALID_SG_ID = 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const UNKNOWN_SG_ID = 'SG-99HX5K3J9P0E2VKQ8M2NWNZA0X';

async function makeApp(): Promise<{
  app: FastifyInstance;
  ctx: ServerContext;
  cleanup: () => Promise<void>;
}> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-smart-groups-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
  // Set local git identity so commits don't fail when host has no global config.
  execSync(`git config user.name "${TEST_IDENTITY.name}"`, { cwd: dataRepoRoot });
  execSync(`git config user.email "${TEST_IDENTITY.email}"`, { cwd: dataRepoRoot });
  // Seed an initial commit so subsequent `git reset --hard` rollbacks have a target.
  execSync('git commit --allow-empty -m "init"', { cwd: dataRepoRoot });

  const index = await IndexDatabase.openInMemory();
  const validator = new SchemaValidator();
  await validator.init();
  let nowCounter = 0;
  const ctx: ServerContext = {
    dataRepoRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino({ level: 'silent' }),
    identity: TEST_IDENTITY,
    port: 0,
    now: () => {
      nowCounter += 1;
      const s = (nowCounter % 60).toString().padStart(2, '0');
      const ms = (nowCounter % 1000).toString().padStart(3, '0');
      return `2026-05-15T15:00:${s}.${ms}Z`;
    },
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

const HAPPY_CREATE_BODY = {
  name: 'All Reppots in Cologne',
  description: 'Persons surnamed Reppot born or residing in Cologne.',
  query: { text: 'Reppot AND Cologne' },
};

describe('POST /api/smart_groups (create)', () => {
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

  it('returns 201 with the new SG id + name + query on a valid body', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      headers: { 'content-type': 'application/json' },
      payload: HAPPY_CREATE_BODY,
    });
    expect(r.statusCode).toBe(201);
    const body = r.json() as {
      smart_group_id: string;
      name: string;
      description?: string;
      query: { text: string };
      commit_sha: string;
      replayed: boolean;
    };
    expect(body.smart_group_id).toMatch(/^SG-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(body.name).toBe('All Reppots in Cologne');
    expect(body.description).toBe('Persons surnamed Reppot born or residing in Cologne.');
    expect(body.query.text).toBe('Reppot AND Cologne');
    expect(body.commit_sha).toMatch(/^[0-9a-f]{40}$/);
    expect(body.replayed).toBe(false);
  });

  it('persists a canonical file at smart-groups/SG-<ULID>.md (AC21)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: HAPPY_CREATE_BODY,
    });
    const body = r.json() as { smart_group_id: string };
    const filePath = path.join(
      ctx.dataRepoRoot,
      'smart-groups',
      `${body.smart_group_id}.md`,
    );
    const raw = await readFile(filePath, 'utf8');
    const { frontmatter, body: fileBody } = parseFrontmatter(raw);
    const fm = frontmatter as Record<string, unknown>;
    expect(fm.id).toBe(body.smart_group_id);
    expect(fm.type).toBe('smart_group');
    expect(fm.schema_version).toBe(1);
    expect(fm.name).toBe('All Reppots in Cologne');
    expect(fm.description).toBe('Persons surnamed Reppot born or residing in Cologne.');
    expect(fm.query).toEqual({ text: 'Reppot AND Cologne' });
    expect(fm.visibility).toBe('private');
    expect(fm.tags).toEqual([]);
    expect((fm.created_by as { kind: string }).kind).toBe('human');
    // The body is empty (Smart Groups have no narrative content) — parser leaves
    // the trailing newline after the YAML separator, so `.trim()` is the
    // empty-body check.
    expect(fileBody.trim()).toBe('');
  });

  it('rejects an empty name with 400 ProblemDetails', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: { ...HAPPY_CREATE_BODY, name: '   ' },
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/name is required/);
  });

  it('rejects a name with control characters', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: { ...HAPPY_CREATE_BODY, name: 'evil\x00name' },
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/control characters/);
  });

  it('rejects a name longer than 200 chars', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: { ...HAPPY_CREATE_BODY, name: 'x'.repeat(201) },
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/exceeds 200 chars/);
  });

  it('rejects a missing query', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: { name: 'No query' },
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/query must be an object/);
  });

  it('rejects unknown top-level args', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: { ...HAPPY_CREATE_BODY, extra_field: 'nope' },
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/unknown arg/);
  });

  it('rejects unknown query subfields', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: { ...HAPPY_CREATE_BODY, query: { text: 'x', filters: { type: 'person' } } },
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/unknown query field/);
  });

  it('rejects an empty query.text', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: { ...HAPPY_CREATE_BODY, query: { text: '   ' } },
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/text is required/);
  });

  it('commits with the AC27 structured shape and emits one create_smart_group log line', async () => {
    const infoSpy = vi.spyOn(ctx.logger, 'info');
    const r = await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: HAPPY_CREATE_BODY,
    });
    expect(r.statusCode).toBe(201);
    const body = r.json() as { commit_sha: string; smart_group_id: string };
    const commitMsg = execSync(`git log -1 --format=%B ${body.commit_sha}`, {
      cwd: ctx.dataRepoRoot,
      encoding: 'utf8',
    });
    expect(commitMsg).toMatch(/^create_smart_group\(smart_group\): All Reppots in Cologne/m);
    expect(commitMsg).toContain('provenance: human');

    expect(infoSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: 'create_smart_group',
        smart_group_id: body.smart_group_id,
        name_length: 'All Reppots in Cologne'.length,
        query_text_length: 'Reppot AND Cologne'.length,
      }),
      'create_smart_group',
    );
    // AC27: NEVER log the raw query text.
    const calls = infoSpy.mock.calls as Array<[Record<string, unknown>, string]>;
    for (const [shape] of calls) {
      expect(shape).not.toHaveProperty('text');
      expect(JSON.stringify(shape)).not.toContain('Reppot AND Cologne');
    }
  });
});

describe('GET /api/smart_groups (list + detail)', () => {
  let app: FastifyInstance;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const a = await makeApp();
    app = a.app;
    cleanup = a.cleanup;
  });

  afterEach(async () => {
    await cleanup();
  });

  it('returns an empty list when no Smart Groups exist', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/smart_groups' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ rows: [], total: 0 });
  });

  it('returns saved groups ordered by updated_desc', async () => {
    // Create two groups in sequence.
    await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: { name: 'First', query: { text: 'alpha' } },
    });
    await app.inject({
      method: 'POST',
      url: '/api/smart_groups',
      payload: { name: 'Second', query: { text: 'beta' } },
    });
    const r = await app.inject({ method: 'GET', url: '/api/smart_groups' });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: Array<{ name: string }>; total: number };
    expect(body.total).toBe(2);
    expect(body.rows.map((row) => row.name)).toEqual(['Second', 'First']);
  });

  it('GET /api/smart_groups/:id returns the full detail', async () => {
    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/smart_groups',
        payload: HAPPY_CREATE_BODY,
      })
    ).json() as { smart_group_id: string };

    const r = await app.inject({
      method: 'GET',
      url: `/api/smart_groups/${created.smart_group_id}`,
    });
    expect(r.statusCode).toBe(200);
    const detail = r.json() as {
      id: string;
      name: string;
      description?: string;
      query: { text: string };
      created: string;
      updated: string;
    };
    expect(detail.id).toBe(created.smart_group_id);
    expect(detail.name).toBe('All Reppots in Cologne');
    expect(detail.query.text).toBe('Reppot AND Cologne');
    expect(detail.created).toMatch(/^2026-/);
    expect(detail.updated).toMatch(/^2026-/);
  });

  it('GET /api/smart_groups/:id with a malformed id returns 400', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/smart_groups/not-an-id' });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/must match/);
  });

  it('GET /api/smart_groups/:id with an unknown id returns 404', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/smart_groups/${UNKNOWN_SG_ID}` });
    expect(r.statusCode).toBe(404);
    expect(r.json().detail).toMatch(/no Smart Group with id/);
  });
});

describe('PATCH /api/smart_groups/:id (update)', () => {
  let app: FastifyInstance;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const a = await makeApp();
    app = a.app;
    cleanup = a.cleanup;
  });

  afterEach(async () => {
    await cleanup();
  });

  it('patches name only and reports fields_changed=["name"]', async () => {
    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/smart_groups',
        payload: HAPPY_CREATE_BODY,
      })
    ).json() as { smart_group_id: string };

    const r = await app.inject({
      method: 'PATCH',
      url: `/api/smart_groups/${created.smart_group_id}`,
      payload: { name: 'Reppots — refined' },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { name: string; fields_changed: string[] };
    expect(body.name).toBe('Reppots — refined');
    expect(body.fields_changed).toEqual(['name']);
  });

  it('patches query.text only and reports fields_changed=["query"]', async () => {
    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/smart_groups',
        payload: HAPPY_CREATE_BODY,
      })
    ).json() as { smart_group_id: string };

    const r = await app.inject({
      method: 'PATCH',
      url: `/api/smart_groups/${created.smart_group_id}`,
      payload: { query: { text: 'Reppot OR Müller' } },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { query: { text: string }; fields_changed: string[] };
    expect(body.query.text).toBe('Reppot OR Müller');
    expect(body.fields_changed).toEqual(['query']);
  });

  it('rejects an empty patch (no fields to change)', async () => {
    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/smart_groups',
        payload: HAPPY_CREATE_BODY,
      })
    ).json() as { smart_group_id: string };

    const r = await app.inject({
      method: 'PATCH',
      url: `/api/smart_groups/${created.smart_group_id}`,
      payload: {},
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/at least one of name, description, query/);
  });

  it('returns 404 when the SG id is unknown', async () => {
    const r = await app.inject({
      method: 'PATCH',
      url: `/api/smart_groups/${UNKNOWN_SG_ID}`,
      payload: { name: 'never' },
    });
    expect(r.statusCode).toBe(404);
    expect(r.json().detail).toMatch(/no Smart Group with id/);
  });
});

describe('DELETE /api/smart_groups/:id', () => {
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

  it('deletes the canonical file and commits the deletion', async () => {
    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/smart_groups',
        payload: HAPPY_CREATE_BODY,
      })
    ).json() as { smart_group_id: string };
    const filePath = path.join(
      ctx.dataRepoRoot,
      'smart-groups',
      `${created.smart_group_id}.md`,
    );

    const r = await app.inject({
      method: 'DELETE',
      url: `/api/smart_groups/${created.smart_group_id}`,
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { deleted: true; smart_group_id: string; commit_sha: string };
    expect(body.deleted).toBe(true);
    expect(body.smart_group_id).toBe(created.smart_group_id);
    expect(body.commit_sha).toMatch(/^[0-9a-f]{40}$/);

    // File is gone.
    await expect(readFile(filePath, 'utf8')).rejects.toThrow();

    // Commit message records the deletion.
    const msg = execSync(`git log -1 --format=%s ${body.commit_sha}`, {
      cwd: ctx.dataRepoRoot,
      encoding: 'utf8',
    }).trim();
    expect(msg).toMatch(/^delete_smart_group\(smart_group\): SG-/);
  });

  it('removes the entity from the index (subsequent list is empty)', async () => {
    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/smart_groups',
        payload: HAPPY_CREATE_BODY,
      })
    ).json() as { smart_group_id: string };

    await app.inject({
      method: 'DELETE',
      url: `/api/smart_groups/${created.smart_group_id}`,
    });
    const list = (await app.inject({ method: 'GET', url: '/api/smart_groups' })).json() as {
      rows: unknown[];
      total: number;
    };
    expect(list.total).toBe(0);
    expect(list.rows).toHaveLength(0);
  });

  it('returns 404 when the SG id is unknown', async () => {
    const r = await app.inject({
      method: 'DELETE',
      url: `/api/smart_groups/${UNKNOWN_SG_ID}`,
    });
    expect(r.statusCode).toBe(404);
  });

  it('rejects a malformed id with 400', async () => {
    const r = await app.inject({ method: 'DELETE', url: '/api/smart_groups/not-an-id' });
    expect(r.statusCode).toBe(400);
  });
});

describe('end-to-end: create → list → detail → patch → delete', () => {
  let app: FastifyInstance;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const a = await makeApp();
    app = a.app;
    cleanup = a.cleanup;
  });

  afterEach(async () => {
    await cleanup();
  });

  it('full life-cycle works through the public route surface', async () => {
    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/smart_groups',
        payload: HAPPY_CREATE_BODY,
      })
    ).json() as { smart_group_id: string };
    const id = created.smart_group_id;

    const list1 = (await app.inject({ method: 'GET', url: '/api/smart_groups' })).json() as {
      rows: Array<{ id: string }>;
    };
    expect(list1.rows.map((r) => r.id)).toContain(id);

    const detail1 = await app.inject({ method: 'GET', url: `/api/smart_groups/${id}` });
    expect(detail1.statusCode).toBe(200);

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/smart_groups/${id}`,
      payload: { description: 'updated note', query: { text: 'Reppot' } },
    });
    expect(patched.statusCode).toBe(200);

    const detail2 = (await app.inject({
      method: 'GET',
      url: `/api/smart_groups/${id}`,
    })).json() as { description?: string; query: { text: string } };
    expect(detail2.description).toBe('updated note');
    expect(detail2.query.text).toBe('Reppot');

    const deleted = await app.inject({ method: 'DELETE', url: `/api/smart_groups/${id}` });
    expect(deleted.statusCode).toBe(200);

    const list2 = (await app.inject({ method: 'GET', url: '/api/smart_groups' })).json() as {
      total: number;
    };
    expect(list2.total).toBe(0);
  });
});

