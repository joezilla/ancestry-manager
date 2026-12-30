import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import type { FastifyInstance } from 'fastify';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  newPersonId,
  rebuildIndex,
} from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { escapeFts5Query } from './search.js';

/**
 * Story 8.1 — `POST /api/search` + `GET /api/search` route tests.
 *
 * Each test seeds three Person markdown files into an ephemeral data repo,
 * rebuilds the FTS5 index, and exercises one query case. The bodies are
 * chosen to exercise phrase, AND/NOT, prefix, and disjoint-result paths
 * with the smallest possible corpus.
 */

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
// Crockford-base32 ULIDs (no I, L, O, U). 26 chars exactly so the
// request-id plugin's ULID_PATTERN accepts them and echoes them back.
const REQUEST_ID_OTTO = '01HXSEARCHAAAAAAAAAAAAAAAA';
const REQUEST_ID_JOHN = '01HXSEARCHBBBBBBBBBBBBBBBB';
const REQUEST_ID_MARIA = '01HXSEARCHCCCCCCCCCCCCCCCC';
const NUL = String.fromCharCode(0);

async function writePersonFile(
  dataRoot: string,
  displayName: string,
  body: string,
): Promise<string> {
  const personId = newPersonId();
  const peopleDir = path.join(dataRoot, 'people');
  await mkdir(peopleDir, { recursive: true });
  // YAML parses unquoted ISO 8601 timestamps as Date objects, which
  // better-sqlite3 cannot bind. Quote them to keep the value as a string.
  const md = `---
id: ${personId}
type: person
schema_version: 1
display_name: ${displayName}
visibility: private
created: "2026-05-01T00:00:00.000Z"
updated: "2026-05-01T00:00:00.000Z"
created_by:
  kind: human
updated_by:
  kind: human
---

${body}
`;
  await writeFile(path.join(peopleDir, `${personId}.md`), md, 'utf8');
  return personId;
}

interface Seeded {
  app: FastifyInstance;
  ctx: ServerContext;
  otto: string;
  john: string;
  maria: string;
  cleanup: () => Promise<void>;
}

async function makeAppWithSeeds(): Promise<Seeded> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-search-test-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
  const index = await IndexDatabase.openInMemory();

  // Otto's body mentions BOTH john (his brother) and maria so that the
  // `john AND maria` boolean test has a single both-mentioned hit.
  const otto = await writePersonFile(
    dataRepoRoot,
    'Reppot, Otto',
    'Otto Reppot was born in Cologne. Brother of John. Married Maria.',
  );
  const john = await writePersonFile(
    dataRepoRoot,
    'Reppot, John',
    'John Reppot worked in Cologne. No marriage record.',
  );
  const maria = await writePersonFile(
    dataRepoRoot,
    'Schmidt, Maria',
    'Maria Schmidt lived in Berlin.',
  );

  await rebuildIndex(index, dataRepoRoot);

  const validator = new SchemaValidator();
  await validator.init();
  const ctx: ServerContext = {
    dataRepoRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino({ level: 'silent' }, process.stderr),
    identity: TEST_IDENTITY,
    port: 0,
    now: () => '2026-05-14T15:00:00.000Z',
  };
  const app = await buildApp({ ctx, registry: buildDefaultRegistry() });

  return {
    app,
    ctx,
    otto,
    john,
    maria,
    cleanup: async () => {
      await app.close();
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    },
  };
}

interface SearchHitWire {
  id: string;
  type: string;
  displayName: string | null;
  snippet: string;
  rank: number;
}

describe('POST /api/search', () => {
  let seeded: Seeded;
  beforeEach(async () => {
    seeded = await makeAppWithSeeds();
  });
  afterEach(async () => {
    await seeded.cleanup();
  });

  it('returns hits with the documented shape for a single-word query', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: {
        'content-type': 'application/json',
        'x-request-id': REQUEST_ID_OTTO,
      },
      payload: { text: 'john', limit: 50 },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    expect(Array.isArray(body.hits)).toBe(true);
    expect(body.hits.length).toBeGreaterThan(0);
    const hit = body.hits[0]!;
    expect(typeof hit.id).toBe('string');
    expect(typeof hit.type).toBe('string');
    expect(typeof hit.snippet).toBe('string');
    expect(typeof hit.rank).toBe('number');
    expect(body.hits.some((h) => /<mark>/.test(h.snippet))).toBe(true);
  });

  it('phrase match: `"john reppot"` returns only the John row', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: '"john reppot"', limit: 50 },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    const ids = body.hits.map((h) => h.id);
    expect(ids).toContain(seeded.john);
    expect(ids).not.toContain(seeded.maria);
  });

  it('boolean AND: `john AND maria` returns only Otto (mentions both names)', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: 'john AND maria', limit: 50 },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    const ids = body.hits.map((h) => h.id);
    expect(ids).toContain(seeded.otto);
    expect(ids).not.toContain(seeded.john);
    expect(ids).not.toContain(seeded.maria);
  });

  it('prefix match: `joh*` matches John (but excludes the maria-only row)', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: 'joh*', limit: 50 },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    const ids = body.hits.map((h) => h.id);
    expect(ids).toContain(seeded.john);
    expect(ids).not.toContain(seeded.maria);
  });

  it('400 ProblemDetails on empty text', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: '' },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string; status: number; detail: string };
    expect(body.status).toBe(400);
    expect(body.detail).toMatch(/text is required/);
  });

  it('400 ProblemDetails on whitespace-only text', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: '   ' },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/text is required/);
  });

  it('400 ProblemDetails when text contains a NUL byte', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: `john${NUL}maria` },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/NUL byte/);
  });

  it('400 ProblemDetails when text exceeds 1024 chars', async () => {
    const longText = 'a'.repeat(2000);
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: longText },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/1024 chars or fewer/);
  });

  it('degrades to phrase mode for unbalanced quotes (does not throw FTS5 syntax error)', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: '"unclosed' },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    expect(Array.isArray(body.hits)).toBe(true);
  });

  it('400 ProblemDetails on FTS5 syntax error (and never leaks SqliteError)', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: '((' },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/invalid FTS5 query syntax/);
    expect(body.detail).not.toMatch(/SqliteError/);
    expect(body.detail).not.toMatch(/better-sqlite3/);
  });

  it('GET form: /api/search?text=…&limit=… returns the same shape', async () => {
    const r = await seeded.app.inject({
      method: 'GET',
      url: '/api/search?text=john&limit=10',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    expect(Array.isArray(body.hits)).toBe(true);
    expect(body.hits.length).toBeLessThanOrEqual(10);
  });

  it('echoes a client-supplied x-request-id back in the response header', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: {
        'content-type': 'application/json',
        'x-request-id': REQUEST_ID_MARIA,
      },
      payload: { text: 'maria', limit: 50 },
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['x-request-id']).toBe(REQUEST_ID_MARIA);
  });

  describe('structured logs (AC19)', () => {
    it('emits a `search` info log with field whitelist (no raw query text)', async () => {
      const infoSpy = vi.spyOn(seeded.ctx.logger, 'info');
      const queryText = 'maria';
      const r = await seeded.app.inject({
        method: 'POST',
        url: '/api/search',
        headers: {
          'content-type': 'application/json',
          'x-request-id': REQUEST_ID_JOHN,
        },
        payload: { text: queryText, limit: 50 },
      });
      expect(r.statusCode).toBe(200);
      const found = infoSpy.mock.calls.find(
        (call) =>
          typeof call[0] === 'object' &&
          call[0] !== null &&
          (call[0] as { msg?: string }).msg === 'search',
      );
      expect(found).toBeDefined();
      const fields = found![0] as Record<string, unknown>;
      expect(fields.request_id).toBe(REQUEST_ID_JOHN);
      expect(fields.text_length).toBe(queryText.length);
      expect(typeof fields.hit_count).toBe('number');
      expect(typeof fields.duration_ms).toBe('number');
      const serialized = JSON.stringify(fields);
      expect(serialized.includes(queryText)).toBe(false);
    });

    it('emits a `search_invalid_query` warn log with error_class=fts5_syntax on FTS5 error', async () => {
      const warnSpy = vi.spyOn(seeded.ctx.logger, 'warn');
      const badQuery = '((';
      const r = await seeded.app.inject({
        method: 'POST',
        url: '/api/search',
        headers: { 'content-type': 'application/json' },
        payload: { text: badQuery },
      });
      expect(r.statusCode).toBe(400);
      const found = warnSpy.mock.calls.find(
        (call) =>
          typeof call[0] === 'object' &&
          call[0] !== null &&
          (call[0] as { msg?: string }).msg === 'search_invalid_query',
      );
      expect(found).toBeDefined();
      const fields = found![0] as Record<string, unknown>;
      expect(fields.error_class).toBe('fts5_syntax');
      expect(fields.text_length).toBe(badQuery.length);
      const serialized = JSON.stringify(fields);
      expect(serialized.includes(badQuery)).toBe(false);
    });
  });
});

// Story 14.6 — `/api/search` extension with `include_attachments` flag.
describe('POST /api/search — Story 14.6 attachment hits', () => {
  let seeded: Seeded;
  beforeEach(async () => {
    seeded = await makeAppWithSeeds();
  });
  afterEach(async () => {
    await seeded.cleanup();
  });

  /**
   * Seed a real Attachment entity + `attachment_text` FTS row + bind it
   * to a Source via entity_attachment_refs. Returns the AT- id.
   */
  async function seedAttachment(opts: {
    attachment_id: string;
    parent_entity_id: string;
    parent_type: 'source' | 'artifact' | 'person' | 'event';
    pages_with_text: Array<{ page_number: number; content: string }>;
    role?: string;
    filename?: string;
    kind?: 'doc' | 'text';
    mime?: string;
  }): Promise<void> {
    const ctx = seeded.ctx;
    const kind = opts.kind ?? 'doc';
    const mime = opts.mime ?? 'application/pdf';
    const filename = opts.filename ?? 'register.pdf';
    // 1. Write the Attachment entity markdown.
    const recordsDir = path.join(ctx.dataRepoRoot, 'attachment-records');
    await mkdir(recordsDir, { recursive: true });
    const fm = [
      '---',
      `id: ${opts.attachment_id}`,
      'type: attachment',
      'schema_version: 1',
      'visibility: private',
      "created: '2026-05-22T12:00:00.000Z'",
      "updated: '2026-05-22T12:00:00.000Z'",
      'created_by:',
      '  kind: human',
      'updated_by:',
      '  kind: human',
      `kind: ${kind}`,
      `mime: ${mime}`,
      `local_path: attachments/${kind}/${opts.attachment_id}-${filename}`,
      `sha256: ${'a'.repeat(64)}`,
      'size_bytes: 12345',
      `original_filename: ${filename}`,
      `page_count: ${opts.pages_with_text.length}`,
      'extraction_status: succeeded',
      `extracted_text_sha256: ${'b'.repeat(64)}`,
      '---',
      '',
    ].join('\n');
    await writeFile(path.join(recordsDir, `${opts.attachment_id}.md`), fm);

    // 2. Insert FTS5 rows directly (Story 14.3's pipeline would normally
    //    do this via tx.upsertAttachmentText — for this test we bypass).
    const insertFts = ctx.index.db.prepare(
      'INSERT INTO attachment_text (attachment_id, page_number, content, sha256_of_content) VALUES (?, ?, ?, ?)',
    );
    for (const p of opts.pages_with_text) {
      insertFts.run(opts.attachment_id, p.page_number, p.content, 'b'.repeat(64));
    }

    // 3. Insert the parent-entity ref directly. Real flow goes through
    //    upsertEntity from `frontmatter.attachments[]`, but we want to test
    //    the route-layer independently of upsert.
    ctx.index.db
      .prepare(
        'INSERT INTO entity_attachment_refs (entity_id, attachment_id, role) VALUES (?, ?, ?)',
      )
      .run(opts.parent_entity_id, opts.attachment_id, opts.role ?? 'primary_scan');
  }

  it("AC #1: include_attachments=false (default) → no attachmentHits key in response", async () => {
    await seedAttachment({
      attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A',
      parent_entity_id: seeded.otto,
      parent_type: 'person',
      pages_with_text: [{ page_number: 1, content: 'Königsberg parish baptism' }],
    });

    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: 'Königsberg' }, // no include_attachments flag
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as Record<string, unknown>;
    expect(body).toHaveProperty('hits');
    expect(body).not.toHaveProperty('attachmentHits');
  });

  it('AC #1 + #5: include_attachments=true → response carries enriched AttachmentHitWithParent[]', async () => {
    await seedAttachment({
      attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A',
      parent_entity_id: seeded.otto,
      parent_type: 'person',
      pages_with_text: [
        { page_number: 1, content: 'Königsberg parish baptism record from 1857' },
      ],
      role: 'primary_scan',
      filename: 'parish.pdf',
    });

    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: 'Königsberg', include_attachments: true },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as {
      hits: unknown[];
      attachmentHits: Array<{
        attachment_id: string;
        page_number: number;
        snippet: string;
        parents: Array<{ entity_id: string; entity_type: string; display_name: string; role: string }>;
        attachment_filename: string;
        attachment_kind: string;
      }>;
    };
    expect(Array.isArray(body.attachmentHits)).toBe(true);
    expect(body.attachmentHits).toHaveLength(1);
    const hit = body.attachmentHits[0]!;
    expect(hit.attachment_id).toBe('AT-01HX5K3J9P0E2VKQ8M2NWNZA0A');
    expect(hit.page_number).toBe(1);
    expect(hit.snippet).toContain('<mark>');
    expect(hit.attachment_filename).toBe('parish.pdf');
    expect(hit.attachment_kind).toBe('doc');
    expect(hit.parents).toHaveLength(1);
    expect(hit.parents[0]?.entity_id).toBe(seeded.otto);
    expect(hit.parents[0]?.entity_type).toBe('person');
    expect(hit.parents[0]?.role).toBe('primary_scan');
  });

  it('AC #5: dedup caps per-attachment hits at 3 (200-page-PDF flood guard)', async () => {
    // Seed 10 pages all matching the search term — only top 3 should surface.
    const pages = Array.from({ length: 10 }, (_, i) => ({
      page_number: i + 1,
      content: `Königsberg page ${i + 1} content`,
    }));
    await seedAttachment({
      attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A',
      parent_entity_id: seeded.otto,
      parent_type: 'person',
      pages_with_text: pages,
    });

    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: 'Königsberg', include_attachments: true },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { attachmentHits: unknown[] };
    expect(body.attachmentHits).toHaveLength(3);
  });

  it('AC #5: orphan FTS row (Attachment entity gone) silently skipped + info-logged', async () => {
    // Seed the FTS row + parent ref but NOT the entity markdown.
    const ctx = seeded.ctx;
    ctx.index.db
      .prepare(
        'INSERT INTO attachment_text (attachment_id, page_number, content, sha256_of_content) VALUES (?, ?, ?, ?)',
      )
      .run('AT-01HX5K3J9P0E2VKQ8M2NWNZAZZ', 1, 'orphan content matching', 'c'.repeat(64));
    ctx.index.db
      .prepare(
        'INSERT INTO entity_attachment_refs (entity_id, attachment_id, role) VALUES (?, ?, ?)',
      )
      .run(seeded.otto, 'AT-01HX5K3J9P0E2VKQ8M2NWNZAZZ', 'primary_scan');

    const infoSpy = vi.spyOn(ctx.logger, 'info');

    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: 'orphan', include_attachments: true },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { attachmentHits: unknown[] };
    expect(body.attachmentHits).toEqual([]); // silently skipped

    const orphanLog = infoSpy.mock.calls.find(
      (call) =>
        typeof call[0] === 'object' &&
        call[0] !== null &&
        (call[0] as { msg?: string }).msg === 'orphan_attachment_fts',
    );
    expect(orphanLog).toBeDefined();
  });

  it("GET query string with include_attachments=true also works", async () => {
    await seedAttachment({
      attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A',
      parent_entity_id: seeded.otto,
      parent_type: 'person',
      pages_with_text: [{ page_number: 1, content: 'Königsberg' }],
    });
    const r = await seeded.app.inject({
      method: 'GET',
      url: '/api/search?text=Königsberg&include_attachments=true',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { attachmentHits: unknown[] };
    expect(body.attachmentHits).toHaveLength(1);
  });
});

describe('escapeFts5Query', () => {
  it('keeps FTS5 syntax: phrases, AND/OR/NOT, prefix, grouping, NEAR', () => {
    for (const q of ['john', '"john reppot"', 'john AND maria', 'john OR NOT maria', 'joh*', '(john OR maria) AND cologne', 'NEAR(john maria)', '"col"*']) {
      expect(escapeFts5Query(q)).toBe(q);
    }
  });

  it('quotes words holding characters FTS5 reads as syntax', () => {
    expect(escapeFts5Query('S-01ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe('"S-01ARZ3NDEKTSV4RRFFQ69G5FAV"');
    expect(escapeFts5Query('Weber-Lindqvist')).toBe('"Weber-Lindqvist"');
    expect(escapeFts5Query('1890-05-12')).toBe('"1890-05-12"');
    expect(escapeFts5Query('letters in:Hamburg')).toBe('letters "in:Hamburg"');
    expect(escapeFts5Query("O'Brien")).toBe('"O\'Brien"');
    expect(escapeFts5Query('Weber-Lind*')).toBe('"Weber-Lind"*');
    expect(escapeFts5Query('(Weber-Lindqvist OR john)')).toBe('("Weber-Lindqvist" OR john)');
    expect(escapeFts5Query('Müller')).toBe('Müller');
  });
});

describe('POST /api/search — ids and punctuation', () => {
  let seeded: Seeded;
  beforeEach(async () => {
    seeded = await makeAppWithSeeds();
  });
  afterEach(async () => {
    await seeded.cleanup();
  });

  const searchFor = (text: string) =>
    seeded.app.inject({ method: 'POST', url: '/api/search', headers: { 'content-type': 'application/json' }, payload: { text } });

  it('an exact id finds that record first (ids are not full-text indexed), then the records citing it', async () => {
    // A record whose body cites John's id: found by the escaped phrase.
    await writePersonFile(seeded.ctx.dataRepoRoot, 'Lindqvist, Edda', `Edda Lindqvist, niece of ${seeded.john}.`);
    await rebuildIndex(seeded.ctx.index, seeded.ctx.dataRepoRoot);
    const r = await searchFor(seeded.john);
    expect(r.statusCode).toBe(200);
    const hits = (r.json() as { hits: SearchHitWire[] }).hits;
    expect(hits[0]!.id).toBe(seeded.john);
    expect(hits.filter((h) => h.id === seeded.john)).toHaveLength(1);
    expect(hits.some((h) => h.displayName === 'Lindqvist, Edda')).toBe(true);
    // Lower-case input finds it too.
    const lower = (await searchFor(seeded.john.toLowerCase())).json() as { hits: SearchHitWire[] };
    expect(lower.hits[0]!.id).toBe(seeded.john);
  });

  it('an id that matches no record answers 200 with no hits, not 500', async () => {
    const r = await searchFor('S-01ARZ3NDEKTSV4RRFFQ69G5FAV');
    expect(r.statusCode).toBe(200);
    expect((r.json() as { hits: SearchHitWire[] }).hits).toEqual([]);
  });

  it('hyphens, colons, dates and apostrophes answer 200', async () => {
    for (const text of ['Weber-Lindqvist', 'letters in:Hamburg', '1890-05-12', "O'Brien", 'Reppot-Schmidt*']) {
      const r = await searchFor(text);
      expect(r.statusCode, text).toBe(200);
    }
  });
});
