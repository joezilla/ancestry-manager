import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  newAcquisitionRecordId,
  newArtifactId,
  newPersonId,
  newRelationId,
  SchemaValidator,
  BatchCommitBuffer,
  StagedWritesEventHub,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 4.1 — POST /api/update_artifact_metadata route tests.
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-reasoning-edit-v1',
};

async function makeCtxWithSeededArtifact(): Promise<{
  ctx: ServerContext;
  artifactId: string;
  personId: string;
  cleanup: () => Promise<void>;
}> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-update-artifact-md-test-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);

  const personId = newPersonId();
  const artifactId = newArtifactId();
  const peopleDir = path.join(dataRoot, 'people');
  const artifactsDir = path.join(dataRoot, 'artifacts');
  await mkdir(peopleDir, { recursive: true });
  await mkdir(artifactsDir, { recursive: true });

  await writeFile(
    path.join(peopleDir, `${personId}.md`),
    `---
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
`,
    'utf8',
  );

  await writeFile(
    path.join(artifactsDir, `${artifactId}.md`),
    `---
id: ${artifactId}
type: artifact
schema_version: 1
display_name: "Iron Cross"
description: "Iron Cross 2nd Class, ribbon present."
current_custodian_id: ${personId}
visibility: private
created: "2026-05-01T00:00:00.000Z"
updated: "2026-05-01T00:00:00.000Z"
created_by:
  kind: human
updated_by:
  kind: human
---

# Iron Cross

Iron Cross 2nd Class, ribbon present.
`,
    'utf8',
  );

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
    artifactId,
    personId,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

describe('POST /api/update_artifact_metadata (Story 4.1)', () => {
  let ctx: ServerContext;
  let artifactId: string;
  let personId: string;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtxWithSeededArtifact();
    ctx = r.ctx;
    artifactId = r.artifactId;
    personId = r.personId;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('happy path: single-field display_name edit stages', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { display_name: 'Iron Cross 2nd Class (Otto Reppot, WWI)' },
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { status: string };
    expect(body.status).toBe('staged');
  });

  it('happy path: condition_notes edit stages', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { condition_notes: 'Light surface oxidation on rim.' },
      },
    });
    expect(r.statusCode).toBe(200);
  });

  it('rejects empty patch', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { artifact_id: artifactId, frontmatter: {} },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects whitespace-only display_name (P7 lesson)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { artifact_id: artifactId, frontmatter: { display_name: '   ' } },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects non-Person current_custodian_id', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { current_custodian_id: 'S-01HXSOURCE0000000000000ABC' },
      },
    });
    expect(r.statusCode).toBe(400);
  });

  it('rejects non-editable system field', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { id: 'A-EVILEVILEVILEVILEVILEVIL00' },
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain("field 'id' is not editable");
  });

  it('happy path: current_custodian_id pointing at a different Person stages', async () => {
    const otherId = newPersonId();
    await writeFile(
      path.join(ctx.dataRepoRoot, 'people', `${otherId}.md`),
      `---
id: ${otherId}
type: person
schema_version: 1
display_name: "Maria Reppot"
visibility: private
created: "2026-05-01T00:00:00.000Z"
updated: "2026-05-01T00:00:00.000Z"
created_by:
  kind: human
updated_by:
  kind: human
---

(narrative)
`,
      'utf8',
    );
    void personId;
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { current_custodian_id: otherId },
      },
    });
    expect(r.statusCode).toBe(200);
  });

  // ── Story 4.2: custody_chain[] validation ──

  function makeChainEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: newRelationId(),
      kind: 'currently-held-by',
      person_id: personId,
      surety: 'medium',
      created: '2026-05-12T12:00:00.000Z',
      created_by: { kind: 'human' },
      ...overrides,
    };
  }

  it('Story 4.2: happy path — 3-entry custody_chain stages', async () => {
    const personA = newPersonId();
    const personB = newPersonId();
    const chain = [
      makeChainEntry({
        kind: 'made-by',
        person_id: personA,
        from: { precision: 'circa', value: '1914' },
      }),
      makeChainEntry({
        kind: 'inherited-by',
        person_id: personB,
        from: { precision: 'exact', value: '1962-04-01' },
        to: { precision: 'exact', value: '2010-06-15' },
      }),
      makeChainEntry({
        kind: 'currently-held-by',
        person_id: personId,
        from: { precision: 'exact', value: '2010-06-15' },
        evidence_refs: [
          // Crockford-base32 ULID alphabet (no I L O U): use only allowed chars.
          'S-01J0000000000000000000000A#EV-01J0000000000000000000000B',
        ],
      }),
    ];
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { artifact_id: artifactId, frontmatter: { custody_chain: chain } },
    });
    expect(r.statusCode).toBe(200);
  });

  it('Story 4.2: rejects bad kind enum', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { custody_chain: [makeChainEntry({ kind: 'borrowed-by' })] },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('custody_chain[0].kind');
  });

  it('Story 4.2: rejects malformed REL id', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          custody_chain: [makeChainEntry({ id: 'NOT-A-REL-ID' })],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('REL-');
  });

  it('Story 4.2: rejects non-Person person_id', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          custody_chain: [makeChainEntry({ person_id: 'S-01HXSOURCE0000000000000ABC' })],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('person_id');
  });

  it('Story 4.2: rejects inverted DateValue range (between.from > between.to)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          custody_chain: [
            makeChainEntry({
              from: { precision: 'between', from: '2010', to: '1990' },
            }),
          ],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('between.from');
  });

  it('Story 4.2: rejects duplicated REL id in the array', async () => {
    const sharedId = newRelationId();
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          custody_chain: [
            makeChainEntry({ id: sharedId, kind: 'made-by' }),
            makeChainEntry({ id: sharedId, kind: 'owned-by' }),
          ],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('duplicated');
  });

  it('Story 4.2: rejects malformed evidence_refs', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          custody_chain: [makeChainEntry({ evidence_refs: ['not-a-valid-ref'] })],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('evidence_refs');
  });

  it('Story 4.2: replace-semantics — saving empty chain clears prior chain', async () => {
    // First save a chain.
    await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { custody_chain: [makeChainEntry()] },
      },
    });
    // Then save an empty chain — must be accepted.
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { artifact_id: artifactId, frontmatter: { custody_chain: [] } },
    });
    expect(r.statusCode).toBe(200);
  });

  // ── Story 4.3: acquisition_records[] validation ──

  function makeAcqRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: newAcquisitionRecordId(),
      method: 'inheritance',
      created: '2026-05-12T12:00:00.000Z',
      created_by: { kind: 'human' },
      ...overrides,
    };
  }

  it('Story 4.3: happy path — 2-record acquisition_records stages', async () => {
    const relId = newRelationId();
    const records = [
      makeAcqRecord({
        method: 'purchase',
        from_person_id: newPersonId(),
        date: { precision: 'exact', value: '1962-04-01' },
        location: 'Berlin estate sale',
        price: '£12 in 1962',
        backstory: 'Bought at the estate sale of [[person:P-01HXEXAMPLEEXAMPLEEXAMPLE]].',
      }),
      makeAcqRecord({
        method: 'gift',
        date: { precision: 'circa', value: '1980' },
        custody_chain_link: relId,
      }),
    ];
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: { artifact_id: artifactId, frontmatter: { acquisition_records: records } },
    });
    expect(r.statusCode).toBe(200);
  });

  it('Story 4.3: rejects bad method enum', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { acquisition_records: [makeAcqRecord({ method: 'theft' })] },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('acquisition_records[0].method');
  });

  it('Story 4.3: rejects oversized backstory', async () => {
    const huge = 'a'.repeat(10_001);
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { acquisition_records: [makeAcqRecord({ backstory: huge })] },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('backstory');
  });

  it('Story 4.3: rejects malformed custody_chain_link (non-REL)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          acquisition_records: [makeAcqRecord({ custody_chain_link: 'P-01HXEXAMPLE000000000000ABC' })],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('custody_chain_link');
  });

  it('Story 4.3: rejects malformed ACQ id', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { acquisition_records: [makeAcqRecord({ id: 'NOT-AN-ACQ' })] },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('ACQ-');
  });

  // ── Cluster-A patches: tightened validators ──

  it('Story 4.2 patch: rejects currently-held-by entry with a `to` date', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          custody_chain: [
            makeChainEntry({
              kind: 'currently-held-by',
              to: { precision: 'exact', value: '2099-01-01' },
            }),
          ],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('currently-held-by');
  });

  it('Story 4.2 patch: rejects inverted entry-level from > to (cross-field)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          custody_chain: [
            makeChainEntry({
              kind: 'owned-by',
              from: { precision: 'exact', value: '2010-06-15' },
              to: { precision: 'exact', value: '1980-01-01' },
            }),
          ],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toMatch(/from must be ≤ to/);
  });

  it('Story 4.2 patch: rejects whitespace-only person_name_freeform', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          custody_chain: [makeChainEntry({ person_name_freeform: '   ' })],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('person_name_freeform');
  });

  it('Story 4.3 patch: rejects acquisition_records.custody_chain_link that does not resolve in the same patch', async () => {
    const orphanLink = newRelationId();
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          custody_chain: [makeChainEntry()],
          acquisition_records: [makeAcqRecord({ custody_chain_link: orphanLink })],
        },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('does not resolve');
  });

  it('Story 4.3 patch: accepts valid within-patch custody_chain_link', async () => {
    const chainEntry = makeChainEntry({ kind: 'inherited-by' });
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: {
          custody_chain: [chainEntry],
          acquisition_records: [
            makeAcqRecord({ custody_chain_link: chainEntry.id as string }),
          ],
        },
      },
    });
    expect(r.statusCode).toBe(200);
  });

  // Story 12.7 review patch — attachment_id field for artifact photos.
  it('Story 12.7: accepts a valid attachment_id basename', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { attachment_id: '01HX2YZ3AB04-bible.jpg' },
      },
    });
    expect(r.statusCode).toBe(200);
  });

  it('Story 12.7: rejects attachment_id with a slash (path-traversal guard)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_artifact_metadata',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        artifact_id: artifactId,
        frontmatter: { attachment_id: 'attachments/img/foo.jpg' },
      },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { detail: string }).detail).toContain('attachment_id');
  });
});
