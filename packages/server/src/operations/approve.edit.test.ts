import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  list,
  newRequestId,
  readStagedWriteAnyStatus,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from './index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 7.4 — server-side `edit_payload` validation + forwarding tests.
 *
 * Covers AC8:
 *   - Bare validation (`edit_payload` non-object → 400 validation problem).
 *   - Op-level validation via `op.parseArgs` (`create_evidence` with
 *     `surety: 'certain'` → op's own Problem-Details).
 *   - Happy path: edit-approve a staged `create_source`; response is
 *     `{ status: 'approved' }`; canonical store + staging file both reflect
 *     the edited fields.
 *   - Idempotency: replay with same `approval_request_id` returns the
 *     original response without re-applying the edit.
 *
 * Mirrors the `server.integration.test.ts` setup (real ephemeral repo +
 * Fastify `inject()` — never bind a real port, never mock git).
 */

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT_HEADERS = {
  'x-ai-model': 'claude-sonnet-4-7',
  'x-ai-version': '2026-04-30',
  'x-ai-prompt-template-id': 'research-v1',
};

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-server-edit-approve-'));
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
      const ms = String(nowCounter).padStart(3, '0');
      return `2026-05-13T12:00:00.${ms}Z`;
    },
  };
  return {
    ctx,
    cleanup: async () => {
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    },
  };
}

describe('Story 7.4: approve_staged_write with edit_payload', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeAll(async () => {
    const a = await makeCtx();
    ctx = a.ctx;
    cleanup = a.cleanup;
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  });

  afterAll(async () => {
    await app.close();
    await cleanup();
  });

  async function stageCreateSource(title: string): Promise<string> {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title, source_type: 'document' },
    });
    expect(r.statusCode).toBe(200);
    return (r.json() as { request_id: string }).request_id;
  }

  it('rejects edit_payload that is not a plain object (array)', async () => {
    const stagedRequestId = await stageCreateSource('reject-array-edit');
    const r = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_id: stagedRequestId,
        human_reasoning: 'try with array',
        edit_payload: ['not', 'an', 'object'],
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string; detail: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    expect(body.detail).toMatch(/edit_payload must be a plain object/);
  });

  it('rejects edit_payload that is null', async () => {
    const stagedRequestId = await stageCreateSource('reject-null-edit');
    const r = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_id: stagedRequestId,
        human_reasoning: 'try with null',
        edit_payload: null,
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string; detail: string };
    expect(body.detail).toMatch(/edit_payload must be a plain object/);
  });

  it('rejects edit_payload that fails op.parseArgs (create_evidence with surety: certain)', async () => {
    // Stage a source then approve it so we have a target.
    const sourceStaged = await stageCreateSource('host-source-for-evidence');
    await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_id: sourceStaged, human_reasoning: 'ok' },
    });
    const sourceListing = await app.inject({
      method: 'GET',
      url: '/api/query?type=source',
      headers: {},
    });
    const sourceRows = (
      sourceListing.json() as { rows: Array<{ id: string; display_name: string }> }
    ).rows;
    const hostSource = sourceRows.find((r) => r.display_name === 'host-source-for-evidence');
    expect(hostSource).toBeDefined();

    // Stage create_evidence with surety: 'medium'.
    const evResp = await app.inject({
      method: 'POST',
      url: '/api/create_evidence',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: {
        target_source_id: hostSource!.id,
        statement: 'a claim about something',
        surety: 'medium',
      },
    });
    expect(evResp.statusCode).toBe(200);
    const evStaged = (evResp.json() as { request_id: string }).request_id;

    // Try to edit-approve with surety: 'certain'. The dialog only submits
    // editable fields (no target_source_id — that's carried server-side
    // from the staged payload); op.parseArgs runs on the merged result
    // and rejects per FR44.
    const r = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_id: evStaged,
        human_reasoning: 'try elevating to certain',
        edit_payload: {
          surety: 'certain',
        },
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string; detail: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    expect(body.detail).toMatch(/certain/);
  });

  it('happy path: edit-approve substitutes edited fields in BOTH canonical store and staging file', async () => {
    const stagedRequestId = await stageCreateSource('original-title-edit');
    const approvalRequestId = newRequestId();
    const r = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_id: stagedRequestId,
        approval_request_id: approvalRequestId,
        human_reasoning: 'edited then approved',
        edit_payload: {
          title: 'edited-title-final',
          source_type: 'photo',
        },
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { status: string; request_id: string; commit_sha: string };
    expect(body.status).toBe('approved');
    expect(body.request_id).toBe(approvalRequestId);

    // Staging file frontmatter.payload reflects the merged shape: edited
    // title + system fields (created_by, source_id, created_at) preserved.
    const stagedRow = list(ctx.index, { status: 'approved' }).rows.find(
      (row) => row.request_id === stagedRequestId,
    );
    expect(stagedRow).toBeDefined();
    // Story 26.9: the decided file is read back from git history.
    const fm = (await readStagedWriteAnyStatus(ctx.dataRepoRoot, stagedRow!.file_path))!.frontmatter;
    expect(fm.status).toBe('approved');
    expect(fm.human_decision).toBe('approve');
    expect(fm.human_reasoning).toBe('edited then approved');
    const payload = fm.payload as {
      title: string;
      source_type: string;
      source_id: string;
      created_by: { kind: string };
    };
    expect(payload.title).toBe('edited-title-final');
    expect(payload.source_type).toBe('photo');
    // System fields preserved across the edit.
    expect(payload.source_id).toMatch(/^S-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(payload.created_by.kind).toBe('agent');

    // Canonical store reflects the EDITED title — read the entity file
    // directly using the source_id from the (merged) payload.
    const entityFile = await readFile(
      path.join(ctx.dataRepoRoot, 'sources', `${payload.source_id}.md`),
      'utf8',
    );
    expect(entityFile).toMatch(/title:\s*edited-title-final/);
    expect(entityFile).toMatch(/source_type:\s*photo/);
    expect(entityFile).not.toMatch(/title:\s*original-title-edit/);
  });

  it('idempotent: replay with same approval_request_id returns original response without re-applying', async () => {
    const stagedRequestId = await stageCreateSource('idempotent-edit-source');
    const approvalRequestId = newRequestId();

    const first = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_id: stagedRequestId,
        approval_request_id: approvalRequestId,
        human_reasoning: 'first edit',
        edit_payload: { title: 'first-edit-title' },
      },
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json() as { commit_sha: string };

    // Replay with the same approval_request_id but a DIFFERENT edit_payload.
    // Per AC8 + Open Question #2: the original write already committed; the
    // replay is a no-op that returns the original response (only the FIRST
    // edit took effect — correct semantics for double-submit prevention).
    const second = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_id: stagedRequestId,
        approval_request_id: approvalRequestId,
        human_reasoning: 'second edit (should be ignored)',
        edit_payload: { title: 'second-edit-title' },
      },
    });
    expect(second.statusCode).toBe(200);
    const secondBody = second.json() as { commit_sha: string; status: string };
    expect(secondBody.status).toBe('approved');
    expect(secondBody.commit_sha).toBe(firstBody.commit_sha);

    // Canonical store still shows the FIRST edit (not the second). Read the
    // entity file directly so we sidestep any index-listing quirks.
    const stagedRow = list(ctx.index, { status: 'approved' }).rows.find(
      (row) => row.request_id === stagedRequestId,
    );
    expect(stagedRow).toBeDefined();
    // Story 26.9: the decided file is read back from git history.
    const fm = (await readStagedWriteAnyStatus(ctx.dataRepoRoot, stagedRow!.file_path))!.frontmatter;
    const payload = fm.payload as { title: string; source_id: string };
    expect(payload.title).toBe('first-edit-title');
    const entityFile = await readFile(
      path.join(ctx.dataRepoRoot, 'sources', `${payload.source_id}.md`),
      'utf8',
    );
    expect(entityFile).toMatch(/title:\s*first-edit-title/);
    expect(entityFile).not.toMatch(/title:\s*second-edit-title/);
  });

  // Round-2 review patch #4 — happy-path coverage for the envelope and
  // multi-arg flat handlers that the original critical-fix added but
  // didn't exercise end-to-end. One test per handler shape.

  it('happy path (flat, multi-arg): edit-approve create_evidence updates statement + reasoning_note', async () => {
    // First, approve a source so we have a target.
    const sourceStaged = await stageCreateSource('host-for-evidence-edit');
    const sourceApproveResp = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_id: sourceStaged, human_reasoning: 'ok' },
    });
    expect(sourceApproveResp.statusCode).toBe(200);
    const sourceListing = await app.inject({
      method: 'GET',
      url: '/api/query?type=source',
      headers: {},
    });
    const hostSource = (
      sourceListing.json() as { rows: Array<{ id: string; display_name: string }> }
    ).rows.find((r) => r.display_name === 'host-for-evidence-edit');
    expect(hostSource).toBeDefined();

    const evResp = await app.inject({
      method: 'POST',
      url: '/api/create_evidence',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: {
        target_source_id: hostSource!.id,
        statement: 'original-evidence-statement',
        surety: 'low',
        reasoning_note: 'original-reasoning',
      },
    });
    expect(evResp.statusCode).toBe(200);
    const evStagedId = (evResp.json() as { request_id: string }).request_id;

    // Edit-approve: change statement + surety; leave reasoning_note alone.
    const editResp = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_id: evStagedId,
        human_reasoning: 'edited then approved',
        edit_payload: {
          statement: 'edited-evidence-statement',
          surety: 'high',
        },
      },
    });
    expect(editResp.statusCode).toBe(200);

    const stagedRow = list(ctx.index, { status: 'approved' }).rows.find(
      (row) => row.request_id === evStagedId,
    );
    expect(stagedRow).toBeDefined();
    // Story 26.9: the decided file is read back from git history.
    const fm = (await readStagedWriteAnyStatus(ctx.dataRepoRoot, stagedRow!.file_path))!.frontmatter;
    const payload = fm.payload as {
      statement: string;
      surety: string;
      reasoning_note: string;
      target_source_id: string;
      evidence_id: string;
    };
    expect(payload.statement).toBe('edited-evidence-statement');
    expect(payload.surety).toBe('high');
    // Untouched fields preserved.
    expect(payload.reasoning_note).toBe('original-reasoning');
    expect(payload.target_source_id).toBe(hostSource!.id);
    expect(payload.evidence_id).toMatch(/^EV-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('happy path (envelope): edit-approve update_source_metadata patches frontmatter.title', async () => {
    // Approve a source first.
    const sourceStaged = await stageCreateSource('source-pre-rename');
    await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_id: sourceStaged, human_reasoning: 'ok' },
    });
    const sourceListing = await app.inject({ method: 'GET', url: '/api/query?type=source' });
    const sourceRow = (
      sourceListing.json() as { rows: Array<{ id: string; display_name: string }> }
    ).rows.find((r) => r.display_name === 'source-pre-rename');
    expect(sourceRow).toBeDefined();

    // Stage an update_source_metadata changing title.
    const updResp = await app.inject({
      method: 'POST',
      url: '/api/update_source_metadata',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: {
        source_id: sourceRow!.id,
        frontmatter: { title: 'staged-rename' },
      },
    });
    expect(updResp.statusCode).toBe(200);
    const updStagedId = (updResp.json() as { request_id: string }).request_id;

    // Edit-approve: change title further.
    const editResp = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_id: updStagedId,
        human_reasoning: 'edited then approved',
        edit_payload: { title: 'final-edited-title' },
      },
    });
    expect(editResp.statusCode).toBe(200);

    // Staging-file frontmatter.payload is envelope-shaped; the title now
    // lives at payload.frontmatter.title and reflects the edit.
    const stagedRow = list(ctx.index, { status: 'approved' }).rows.find(
      (row) => row.request_id === updStagedId,
    );
    expect(stagedRow).toBeDefined();
    // Story 26.9: the decided file is read back from git history.
    const fm = (await readStagedWriteAnyStatus(ctx.dataRepoRoot, stagedRow!.file_path))!.frontmatter;
    const stagedPayload = fm.payload as {
      source_id: string;
      frontmatter: { title: string };
    };
    expect(stagedPayload.source_id).toBe(sourceRow!.id);
    expect(stagedPayload.frontmatter.title).toBe('final-edited-title');

    // Canonical store reflects the edited title (the envelope handler patches
    // the entity frontmatter atomically with the approval commit).
    const entityFile = await readFile(
      path.join(ctx.dataRepoRoot, 'sources', `${sourceRow!.id}.md`),
      'utf8',
    );
    expect(entityFile).toMatch(/title:\s*final-edited-title/);
    expect(entityFile).not.toMatch(/title:\s*staged-rename/);
    expect(entityFile).not.toMatch(/title:\s*source-pre-rename/);
  });

  // Note on `update_conclusion` happy-path coverage: the flat-with-system-id
  // handler shape is exercised by the `create_evidence` test above
  // (`target_source_id` and `evidence_id` are system fields carried from
  // staged + merged with the editable subset before `op.parseArgs`). A
  // dedicated `update_conclusion` test would require a `create_person` /
  // `create_conclusion` HTTP fixture that this server doesn't expose;
  // omitting rather than silently-skipping keeps the suite honest.
});
