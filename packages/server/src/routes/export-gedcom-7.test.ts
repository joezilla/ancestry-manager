import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  newPersonId,
  newRequestId,
  newSourceId,
  newFrontmatterBase,
  writeEntityFile,
  parseGedcomFile,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 7.7 — `POST /api/export_gedcom_7` route tests.
 *
 * Each test seeds an ephemeral data repo with a tiny canonical store, posts
 * to the route, and asserts shape + git side effects. Never mocks git (Top-10
 * Rule 1 + project-context testing rule).
 */

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

async function makeApp(): Promise<{
  app: FastifyInstance;
  ctx: ServerContext;
  cleanup: () => Promise<void>;
}> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-server-export-gedcom-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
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
      return `2026-05-14T15:00:${(nowCounter % 60).toString().padStart(2, '0')}.${(nowCounter % 1000).toString().padStart(3, '0')}Z`;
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

async function seedOnePerson(dataRoot: string, now: string): Promise<string> {
  const personId = newPersonId();
  await writeEntityFile(dataRoot, 'person', personId, {
    frontmatter: {
      ...newFrontmatterBase({
        id: personId,
        type: 'person',
        schemaVersion: 1,
        now,
        by: { kind: 'human' },
      }),
      display_name: 'Otto Reppot',
      sex: 'male',
    },
    body: '',
  });
  return personId;
}

async function seedOneSource(dataRoot: string, now: string): Promise<string> {
  const sourceId = newSourceId();
  await writeEntityFile(dataRoot, 'source', sourceId, {
    frontmatter: {
      ...newFrontmatterBase({
        id: sourceId,
        type: 'source',
        schemaVersion: 1,
        now,
        by: { kind: 'human' },
      }),
      title: '1900 Census',
    },
    body: '',
  });
  return sourceId;
}

describe('POST /api/export_gedcom_7', () => {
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

  // ── Happy path ────────────────────────────────────────────────────────

  it('returns 200 with the documented shape on a tiny canonical store', async () => {
    const seedNow = '2026-05-14T14:00:00.000Z';
    const personId = await seedOnePerson(ctx.dataRepoRoot, seedNow);
    await seedOneSource(ctx.dataRepoRoot, seedNow);

    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as {
      ok: true;
      gedcom_file_path: string;
      fidelity_report_path: string;
      commit_sha: string;
      entities_emitted: {
        persons: number;
        sources: number;
        artifacts: number;
        places: number;
        events: number;
      };
      fidelity_summary: Record<string, number>;
      replayed: boolean;
    };
    expect(body.ok).toBe(true);
    expect(body.entities_emitted.persons).toBe(1);
    expect(body.entities_emitted.sources).toBe(1);
    expect(body.entities_emitted.artifacts).toBe(0);
    expect(body.gedcom_file_path).toMatch(/^exports\/ancestry-manager-.*\.ged$/);
    expect(body.fidelity_report_path).toMatch(/^reports\/gedcom-export-.*\.md$/);
    expect(body.commit_sha).toMatch(/^[0-9a-f]{40}$/);
    expect(body.replayed).toBe(false);
    // Files exist on disk.
    const ged = await readFile(path.join(ctx.dataRepoRoot, body.gedcom_file_path), 'utf8');
    expect(ged).toContain('0 HEAD');
    expect(ged).toContain('2 VERS 7.0');
    expect(ged).toContain(personId.slice(2)); // ULID body appears in xref
    expect(ged).toContain('0 TRLR');
    const report = await readFile(
      path.join(ctx.dataRepoRoot, body.fidelity_report_path),
      'utf8',
    );
    expect(report).toContain('# GEDCOM 7 Export Fidelity Report');
  });

  it('commits the .ged file and the fidelity report in ONE git commit', async () => {
    await seedOnePerson(ctx.dataRepoRoot, '2026-05-14T14:00:00.000Z');

    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { commit_sha: string; gedcom_file_path: string; fidelity_report_path: string };

    // Verify ONE commit contains BOTH files.
    const filesInCommit = execSync(
      `git show --name-only --format= ${body.commit_sha}`,
      { cwd: ctx.dataRepoRoot, encoding: 'utf8' },
    )
      .split('\n')
      .filter((s) => s.length > 0);
    expect(filesInCommit).toContain(body.gedcom_file_path);
    expect(filesInCommit).toContain(body.fidelity_report_path);

    // Commit message follows the documented format.
    const msg = execSync(`git log -1 --format=%s ${body.commit_sha}`, {
      cwd: ctx.dataRepoRoot,
      encoding: 'utf8',
    }).trim();
    expect(msg).toMatch(/^export_gedcom_7\(reports\): Export GEDCOM 7 \(\d+ persons, \d+ sources\)$/);
  });

  it('round-trips: exported xrefs match the canonical person ID (AC6)', async () => {
    const personId = await seedOnePerson(ctx.dataRepoRoot, '2026-05-14T14:00:00.000Z');
    const ulidBody = personId.slice(personId.indexOf('-') + 1);

    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { gedcom_file_path: string };

    // Re-parse the exported .ged through the importer (in a SEPARATE
    // tmpdir so we don't collide with the source canonical store) and
    // assert the xref reverse-maps to the original ULID body.
    const ged = await readFile(path.join(ctx.dataRepoRoot, body.gedcom_file_path), 'utf8');
    const xrefMatch = /0 (@P[0-9A-Z]{26}@) INDI/.exec(ged);
    expect(xrefMatch).not.toBeNull();
    const xref = xrefMatch![1];
    // Strip @ delimiters and prefix; remaining 26 chars must equal the body.
    expect(xref.slice(2, -1)).toBe(ulidBody);

    // Sanity-check that parser-551 can also re-parse the file shape
    // (rebuilds Person + assigns the xref-derived id back).
    const parseRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-export-roundtrip-'));
    try {
      await initializeDataRepo(parseRoot);
      await gitInit(parseRoot);
      const parseIdx = await IndexDatabase.openInMemory();
      const parseValidator = new SchemaValidator();
      await parseValidator.init();
      try {
        const stage = path.join(parseRoot, 'in.ged');
        await writeFile(stage, ged, 'utf8');
        const parsed = await parseGedcomFile({
          dataRepoRoot: parseRoot,
          index: parseIdx,
          validator: parseValidator,
          gedcomFilePath: stage,
          requestId: newRequestId(),
          identity: TEST_IDENTITY,
          now: () => '2026-05-14T16:00:00.000Z',
        });
        expect(parsed.ok).toBe(true);
      } finally {
        parseIdx.close();
      }
    } finally {
      await rm(parseRoot, { recursive: true, force: true });
    }
  });

  // ── Idempotency ────────────────────────────────────────────────────────

  it('returns replayed:true on retry with the same x-request-id (AC8)', async () => {
    await seedOnePerson(ctx.dataRepoRoot, '2026-05-14T14:00:00.000Z');
    const requestId = newRequestId();

    const first = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json', 'x-request-id': requestId },
      payload: {},
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json() as { commit_sha: string; replayed: boolean };
    expect(firstBody.replayed).toBe(false);

    const second = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json', 'x-request-id': requestId },
      payload: {},
    });
    expect(second.statusCode).toBe(200);
    const secondBody = second.json() as { commit_sha: string; replayed: boolean };
    expect(secondBody.replayed).toBe(true);
    expect(secondBody.commit_sha).toBe(firstBody.commit_sha);

    // Only ONE export commit appears in git log.
    const exportCommits = execSync(
      'git log --format=%s --grep="^export_gedcom_7"',
      { cwd: ctx.dataRepoRoot, encoding: 'utf8' },
    )
      .split('\n')
      .filter((s) => s.length > 0);
    expect(exportCommits).toHaveLength(1);
  });

  // ── Validation matrix ────────────────────────────────────────────────

  it('400 when output_relative_path is a traversal path (..)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: { output_relative_path: 'exports/../escape.ged' },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { type: string }).type).toMatch(/validation/);
    expect((r.json() as { detail: string }).detail).toMatch(/\.\./);
  });

  it('400 when output_relative_path is an absolute path', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: { output_relative_path: '/abs/path.ged' },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toMatch(/absolute/);
  });

  it('400 when the request body is a non-object scalar', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: '"hello"',
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toMatch(/args must be an object/);
  });

  it('400 when output_relative_path is missing the .ged suffix (review patch — HTTP/MCP parity)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: { output_relative_path: 'exports/foo.txt' },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toMatch(/\.ged/);
  });

  it('400 when output_relative_path basename is just ".ged" with no stem (review patch)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: { output_relative_path: 'exports/.ged' },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toMatch(/\.ged/);
  });

  it('400 when output_relative_path has trailing whitespace/newline (review patch)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: { output_relative_path: 'exports/foo.ged\n' },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toMatch(/whitespace|newline/);
  });

  // ── Error surfacing ────────────────────────────────────────────────────

  it('returns 500 ProblemDetails when emitGedcom7 throws (AC9)', async () => {
    // Inject a logger spy + replace ctx.dataRepoRoot with an unreadable path
    // by closing the index and pointing dataRepoRoot somewhere unreadable.
    // Simpler: nuke the data repo directory mid-test so the emitter's
    // filesystem walk throws.
    await rm(ctx.dataRepoRoot, { recursive: true, force: true });

    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(r.statusCode).toBe(500);
    const body = r.json() as { type: string; status: number; detail: string };
    expect(body.type).toMatch(/internal/);
    expect(body.status).toBe(500);
    // Detail must not leak the absolute dataRepoRoot path *anywhere* — fs
    // errors (ENOENT etc.) routinely embed absolute paths mid-string, so a
    // `startsWith` check is too narrow. The route's catch block strips the
    // dataRepoRoot prefix; verify here.
    expect(body.detail.includes(tmpdir())).toBe(false);
    expect(body.detail.includes(ctx.dataRepoRoot)).toBe(false);
  });

  it('emits the expected structured success log line (AC10)', async () => {
    await seedOnePerson(ctx.dataRepoRoot, '2026-05-14T14:00:00.000Z');
    const infoSpy = vi.spyOn(ctx.logger, 'info');
    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(r.statusCode).toBe(200);
    const found = infoSpy.mock.calls.find(
      (call) =>
        typeof call[0] === 'object' &&
        call[0] !== null &&
        (call[0] as { msg?: string }).msg === 'export_gedcom_7',
    );
    expect(found).toBeDefined();
    const fields = found![0] as Record<string, unknown>;
    expect(fields.request_id).toBeTypeOf('string');
    expect(fields.entities_processed).toBe(1);
    expect(fields.commit_sha).toMatch(/^[0-9a-f]{40}$/);
    expect(fields.duration_ms).toBeTypeOf('number');
    expect(fields.replayed).toBe(false);
  });

  // Story 8.2 AC24 review patch: confirm Smart Groups are NOT exported as
  // GEDCOM records. The exclusion is structural (no `loadEntitiesOfType('smart_group')`
  // in emitter-7.ts), but the test guards against a future regression.
  it('does NOT emit Smart Group entities into the .ged output (Story 8.2 AC24)', async () => {
    const seedNow = '2026-05-14T14:00:00.000Z';
    await seedOnePerson(ctx.dataRepoRoot, seedNow);
    // Seed a smart_group file directly (the canonical-store writer doesn't
    // know about types not in ENTITY_DIRECTORIES, but `smart_group` IS now
    // there post-Story-8.2). Using newFrontmatterBase + writeEntityFile is
    // the standard path — same as seedOnePerson.
    const { newSmartGroupId, writeEntityFile, newFrontmatterBase } = await import(
      '@ancestry-manager/core'
    );
    const sgId = newSmartGroupId();
    await writeEntityFile(ctx.dataRepoRoot, 'smart_group', sgId, {
      frontmatter: {
        ...newFrontmatterBase({
          id: sgId,
          type: 'smart_group',
          schemaVersion: 1,
          now: seedNow,
          by: { kind: 'human' },
        }),
        name: 'Cologne Reppots',
        query: { text: 'Reppot AND Cologne' },
      },
      body: '',
    });

    const r = await app.inject({
      method: 'POST',
      url: '/api/export_gedcom_7',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { gedcom_file_path: string };
    const ged = await readFile(path.join(ctx.dataRepoRoot, body.gedcom_file_path), 'utf8');
    // The Smart Group's id (ULID body) must NOT appear in any xref or record.
    const ulidBody = sgId.slice(sgId.indexOf('-') + 1);
    expect(ged).not.toContain(ulidBody);
    // The name must not appear as a TEXT/NOTE either.
    expect(ged).not.toContain('Cologne Reppots');
  });
});
