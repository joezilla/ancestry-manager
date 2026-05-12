import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  newArtifactId,
  newPersonId,
  SchemaValidator,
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
});
