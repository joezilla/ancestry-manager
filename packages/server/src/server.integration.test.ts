import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  SchemaValidator,
  BatchCommitBuffer,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  list,
  newRequestId,
  parseStagingFile,
} from '@otlet/core';
import { buildInfo } from './build-info.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import type { FastifyInstance } from 'fastify';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';

import { buildApp } from './app.js';
import { buildMcpServer } from './mcp.js';
import { buildDefaultRegistry } from './operations/index.js';
import type { ServerContext } from './context.js';

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT_HEADERS = {
  'x-ai-model': 'claude-sonnet-4-7',
  'x-ai-version': '2026-04-30',
  'x-ai-prompt-template-id': 'research-v1',
};

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-server-int-'));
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
      // Deterministic monotonic timestamps so withTransaction's structured
      // commit metadata round-trips cleanly.
      const ms = String(nowCounter).padStart(3, '0');
      return `2026-05-11T12:00:00.${ms}Z`;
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

describe('server integration: HTTP + MCP convergence (AC10)', () => {
  let httpCtx: ServerContext;
  let httpCleanup: () => Promise<void>;
  let mcpCtx: ServerContext;
  let mcpCleanup: () => Promise<void>;
  let app: FastifyInstance;
  let mcpServer: Server;
  let client: Client;
  let clientTransport: InMemoryTransport;

  beforeAll(async () => {
    // HTTP-side fixtures
    const a = await makeCtx();
    httpCtx = a.ctx;
    httpCleanup = a.cleanup;
    const regA = buildDefaultRegistry();
    app = await buildApp({ ctx: httpCtx, registry: regA });

    // MCP-side fixtures (separate data repo so the staging files don't collide)
    const b = await makeCtx();
    mcpCtx = b.ctx;
    mcpCleanup = b.cleanup;
    const regB = buildDefaultRegistry();
    mcpServer = await buildMcpServer({ ctx: mcpCtx, registry: regB });
    const [serverTransport, clientT] = InMemoryTransport.createLinkedPair();
    clientTransport = clientT;
    await mcpServer.connect(serverTransport);
    client = new Client({ name: 'test-client', version: '0.0.1' });
    await client.connect(clientTransport);
  });

  afterAll(async () => {
    await app.close();
    await mcpServer.close();
    await client.close();
    await httpCleanup();
    await mcpCleanup();
  });

  it('introduces itself as otlet with the app version, and its instructions say Otlet', () => {
    const info = client.getServerVersion();
    expect(info?.name).toBe('otlet');
    expect(info?.version).toBe(buildInfo().version);
    expect(client.getInstructions()).toMatch(/^Otlet: a personal genealogy archive/);
  });

  it('lists exactly the expected tools via MCP tools/list (the full surface is pinned in mcp-tools/__snapshots__/tools-list.json)', async () => {
    const result = await client.listTools();
    const names = result.tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        'approve_staged_write',
        'attach_portrait_to_person', // Story 12.4
        'add_todo', // Story 22.1
        'attach_to_entity',
        'audit_blobs', // Story 26.4 — read-only (no delete over MCP)
        'bulk_approve_staged_writes', // Story 20.3
        'bulk_reject_staged_writes', // Story 20.3
        'create_album', // Epic 24
        'create_collection', // collections
        'create_artifact', // Story 4.1
        'create_attachment', // Story 13.4
        'create_conclusion', // Story 12.4
        'create_evidence',
        'create_note',
        'create_person', // Story 12.4
        'create_photo', // Epic 24
        'create_source',
        'delete_conclusion', // Story 21.7
        'end_batch', // Story 7.1 — lifecycle (write, requires _provenance)
        'export_gedcom_7', // Story 7.7 — direct-execute export, no _provenance
        'find_photos', // Epic 24
        'find_unreferenced_attachments', // Story 26.4 — read-only
        'get_album', // Epic 24
        'get_collection', // collections
        'get_attachment_translation',
        'get_entity',
        'get_photo', // Epic 24
        'get_source_people', // people on sources
        'get_tree_quality', // Epic 23
        'list_albums', // Epic 24
        'list_collections', // collections
        'list_batches', // Story 7.1 — read tool (no _provenance)
        'list_branches', // Story 29.4
        'diff_entity', // Story 29.3
        'get_branch_changes', // Story 29.3
        'list_snapshots', // Story 29.2
        'create_snapshot', // Story 29.2
        'open_branch', // Story 29.5
        'request_branch_review', // Story 29.5
        'discard_branch', // Story 29.5
        'merge_branch', // Story 29.6
        'update_branch_from_main', // Story 29.6
        'undo_merge', // Story 29.6
        'list_merges', // Story 29.6
        'list_staged_writes',
        'list_todos', // Story 22.1
        'mark_disambiguation_relation', // Story 5.3
        'query',
        'reject_staged_write',
        'search',
        'start_batch', // Story 7.1 — lifecycle (write, requires _provenance)
        'update_album', // Epic 24
        'update_album_items', // Epic 24
        'update_artifact_metadata', // Story 4.1
        'update_collection', // collections
        'update_collection_items', // collections
        'update_attachment_transcription', // document transcriptions
        'update_attachment_translation',
        'update_conclusion', // Story 2.6
        'update_evidence_attachments',
        'update_person_attachments', // Story 21.6
        'update_person_metadata', // Story 12.4
        'update_person_relations', // Story 12.4
        'update_photo', // Epic 24
        'update_place_metadata', // Story 5.1
        'update_source_metadata', // Story 3.4
        'update_source_attachments',
        'update_source_people', // people on sources
        'update_source_regions', // Story 3.2
        'update_todo', // Story 22.1
        'upload_attachment', // Story 20.4 — binary upload, not staged
        // Story 6.3 AC9 deviation (captured in Completion Notes): the spec
        // said update_staged_payload should be registered as BOTH an HTTP
        // route and an MCP tool. Implementation ships HTTP-only — the route
        // mutates a still-`proposed` staging row synchronously WITHOUT going
        // through staging itself (a second-approval round-trip on an action
        // the human is already approving by clicking Apply is the wrong UX,
        // FR60 notwithstanding). AI peers that want to bulk-tag should do so
        // before staging, via create_source.tags. If a future story rejudges
        // this trade-off, exposing the route as an MCP tool is mechanical.
      ].sort(),
    );
    // Every tool publishes a JSON Schema 2020-12 inputSchema (AC2).
    for (const tool of result.tools) {
      expect(tool.inputSchema).toBeDefined();
      expect((tool.inputSchema as { type?: string }).type).toBe('object');
    }
    // Write tools require `_provenance` in their schema (AC3).
    const writeNames = [
      'create_source',
      'create_evidence',
      'create_note',
      'attach_to_entity',
      'create_attachment', // Story 13.4 — also a write tool
      'update_conclusion', // Story 2.6 — also a write tool
      'delete_conclusion', // Story 21.7 — also a write tool
      'update_source_regions', // Story 3.2 — also a write tool
      'update_source_metadata', // Story 3.4 — also a write tool
      'update_place_metadata', // Story 5.1 — also a write tool
      'mark_disambiguation_relation', // Story 5.3 — also a write tool
      'create_artifact', // Story 4.1 — also a write tool
      'update_artifact_metadata', // Story 4.1 — also a write tool
      'start_batch', // Story 7.1 — lifecycle (mutates batches table)
      'end_batch', // Story 7.1 — lifecycle
      'create_person', // Story 12.4 — also a write tool
      'update_person_metadata', // Story 12.4
      'create_conclusion', // Story 12.4
      'update_person_relations', // Story 12.4
      'attach_portrait_to_person', // Story 12.4
    ];
    for (const wn of writeNames) {
      const tool = result.tools.find((t) => t.name === wn);
      expect(tool).toBeDefined();
      const schema = tool!.inputSchema as { required?: string[] };
      expect(schema.required ?? []).toContain('_provenance');
    }

    // Story 7.5 AC16 kept bulk operations HTTP-only; reversed by the user on
    // 2026-12-19 (Story 20.3): agents may approve whole batches. Like the
    // single approve/reject tools, they take no _provenance envelope.
    for (const n of ['bulk_approve_staged_writes', 'bulk_reject_staged_writes']) {
      const tool = result.tools.find((t) => t.name === n);
      expect(tool, n).toBeDefined();
      expect((tool!.inputSchema as { required?: string[] }).required ?? []).not.toContain('_provenance');
    }
  });

  it('Story 7.5 / 20.3: bulk-approve/reject are reachable over HTTP and, since Story 20.3, over MCP', async () => {
    // Smoke-check the HTTP routes exist by hitting them with bad payloads —
    // we expect 400 validation Problem-Details (route registered, parser
    // ran) rather than 404 (route not found).
    const badApprove = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(badApprove.statusCode).toBe(400);

    const badReject = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(badReject.statusCode).toBe(400);

    // Story 7.5 AC16 kept the bulk operations off MCP. The user reversed
    // that on 2026-12-19 (agents may approve whole batches): Story 20.3.
    const mcpTools = await client.listTools();
    const mcpNames = mcpTools.tools.map((t) => t.name);
    expect(mcpNames).toContain('bulk_approve_staged_writes');
    expect(mcpNames).toContain('bulk_reject_staged_writes');

    // Canary against accidental growth of the MCP surface: 30 tools
    // (Story 12.4 added 5 Person-editing ops; Story 13.3-13.7 added
    // create_attachment; Story 20.3 the two bulk tools; 20.4 upload_attachment;
    // 21.6 update_person_attachments; 21.7 delete_conclusion; 22.1 to-dos;
    // 23 get_tree_quality; 24 albums and photos; 26.4 audit_blobs and
    // find_unreferenced_attachments; collections: 4 writes, 3 reads).
    expect(mcpTools.tools).toHaveLength(71); // 29.6: merge_branch, update_branch_from_main, undo_merge, list_merges; 29.5: open_branch, request_branch_review, discard_branch; 29.4: list_branches; 29.3: diff_entity, get_branch_changes; 29.2: list_snapshots, create_snapshot
  });

  it('Story 7.7: export_gedcom_7 MCP tool returns a valid GEDCOM 7 result for an empty store', async () => {
    const result = await client.callTool({
      name: 'export_gedcom_7',
      arguments: {},
    });
    // The MCP tool response wraps the JSON payload in a `content[0].text`
    // field per the SDK convention (see formatToolResult in mcp-tools/register.ts).
    expect(result.isError).toBeFalsy();
    expect(Array.isArray(result.content)).toBe(true);
    const content = result.content as Array<{ type: string; text: string }>;
    const parsed = JSON.parse(content[0].text) as {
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
    expect(parsed.ok).toBe(true);
    expect(parsed.gedcom_file_path).toMatch(/^exports\/.*\.ged$/);
    expect(parsed.fidelity_report_path).toMatch(/^reports\/.*\.md$/);
    expect(parsed.commit_sha).toMatch(/^[0-9a-f]{40}$/);
    expect(parsed.entities_emitted.persons).toBe(0);
    expect(parsed.entities_emitted.sources).toBe(0);
    expect(parsed.entities_emitted.artifacts).toBe(0);
    expect(parsed.entities_emitted.places).toBe(0);
    expect(parsed.entities_emitted.events).toBe(0);
    expect(parsed.replayed).toBe(false);
  });

  it('MCP start_batch returns a valid batch handle sub-second (regression for stdio write-deadlock)', async () => {
    // Regression test for the Claude Desktop "MCP can read but not write —
    // start_batch timed out" failure: a second MCP process attached to the
    // same data repo silently blocked on the SQLite reserved lock. The fix
    // (PID lockfile in buildServerContext) prevents that at bootstrap.
    // This test guards the happy path — a single MCP client calling
    // start_batch must complete sub-second and return the expected shape.
    const t0 = Date.now();
    const result = await client.callTool({
      name: 'start_batch',
      arguments: {
        _provenance: {
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        },
        _request_id: newRequestId(),
        description: 'lockfile regression smoke',
      },
    });
    const elapsedMs = Date.now() - t0;
    expect(result.isError).toBeFalsy();
    const content = result.content as Array<{ type: string; text: string }>;
    const parsed = JSON.parse(content[0].text) as {
      batch_id: string;
      started_at: string;
      description: string;
    };
    expect(parsed.batch_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(parsed.started_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(parsed.description).toBe('lockfile regression smoke');
    // Sub-second on the in-memory transport — anything slower means we've
    // regressed back into a lock-contention class of bug.
    expect(elapsedMs).toBeLessThan(1000);
  });

  it('produces identical staging-file frontmatter for HTTP vs MCP create_source (AC10)', async () => {
    // HTTP create_source
    const httpRequestId = newRequestId();
    const httpResponse = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: {
        'content-type': 'application/json',
        'x-request-id': httpRequestId,
        ...AGENT_HEADERS,
      },
      payload: {
        title: 'Cologne Parish Baptism Register, 1857',
        source_type: 'baptismal_record',
      },
    });
    expect(httpResponse.statusCode).toBe(200);
    const httpBody = httpResponse.json() as { request_id: string; status: string };
    expect(httpBody.status).toBe('staged');
    expect(httpBody.request_id).toBe(httpRequestId);

    // MCP create_source
    const mcpRequestId = newRequestId();
    const mcpResult = await client.callTool({
      name: 'create_source',
      arguments: {
        _provenance: {
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        },
        _request_id: mcpRequestId,
        title: 'Cologne Parish Baptism Register, 1857',
        source_type: 'baptismal_record',
      },
    });
    const mcpBody = JSON.parse(
      (mcpResult.content as Array<{ text: string }>)[0].text,
    ) as { request_id: string; status: string };
    expect(mcpBody.status).toBe('staged');
    expect(mcpBody.request_id).toBe(mcpRequestId);

    // Load the staging files from both repos and compare key frontmatter fields.
    const httpRows = list(httpCtx.index, {}).rows;
    expect(httpRows).toHaveLength(1);
    const httpStagingPath = path.join(httpCtx.dataRepoRoot, httpRows[0].file_path);
    const httpFm = parseStagingFile(await readFile(httpStagingPath, 'utf8')).frontmatter;

    const mcpRows = list(mcpCtx.index, {}).rows;
    expect(mcpRows).toHaveLength(1);
    const mcpStagingPath = path.join(mcpCtx.dataRepoRoot, mcpRows[0].file_path);
    const mcpFm = parseStagingFile(await readFile(mcpStagingPath, 'utf8')).frontmatter;

    // Same operation, target_entity shape, proposed_by shape — modulo request_id,
    // proposed_at, batch_id, and the payload's server-minted source_id.
    expect(httpFm.operation).toBe(mcpFm.operation);
    expect(httpFm.operation).toBe('create_source');
    expect(httpFm.target_entity).toBe(mcpFm.target_entity);
    expect(httpFm.target_entity).toBe(null);
    expect(httpFm.status).toBe('proposed');
    expect(mcpFm.status).toBe('proposed');
    expect(httpFm.proposed_by.kind).toBe('agent');
    expect(mcpFm.proposed_by.kind).toBe('agent');
    expect(httpFm.proposed_by.model).toBe(mcpFm.proposed_by.model);
    expect(httpFm.proposed_by.version).toBe(mcpFm.proposed_by.version);
    expect(httpFm.proposed_by.prompt_template_id).toBe(mcpFm.proposed_by.prompt_template_id);

    // Payload fields — title and source_type are identical between the two
    // transports' staged writes; only the server-minted source_id differs.
    const httpPayload = httpFm.payload as Record<string, unknown>;
    const mcpPayload = mcpFm.payload as Record<string, unknown>;
    expect(httpPayload.title).toBe(mcpPayload.title);
    expect(httpPayload.source_type).toBe(mcpPayload.source_type);
  });

  it('AC3: HTTP create_source returns Problem-Details when AI provenance headers are missing', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json' }, // NO x-ai-* headers
      payload: { title: 'will fail' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.headers['content-type']).toContain('application/problem+json');
    const body = response.json() as { type: string; title: string; status: number };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/provenance-required');
    expect(body.status).toBe(400);
  });

  it('AC3: MCP create_source returns isError Problem-Details when _provenance is missing', async () => {
    const result = await client.callTool({
      name: 'create_source',
      arguments: { title: 'will fail' },
    });
    expect(result.isError).toBe(true);
    const pd = JSON.parse(
      (result.content as Array<{ text: string }>)[0].text,
    ) as { type: string; status: number };
    expect(pd.type).toBe('https://ancestry-manager.dev/errors/provenance-required');
    expect(pd.status).toBe(400);
  });

  it('AC4: create_evidence defaults surety to "medium" when not supplied', async () => {
    // First stage a Source to host the Evidence.
    const sourceResponse = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: 'Test Source' },
    });
    const sourceBody = sourceResponse.json() as { request_id: string };

    // Approve the Source so it exists in the canonical store.
    const approveResp = await app.inject({
      method: 'POST',
      url: '/api/approve_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_id: sourceBody.request_id,
        human_reasoning: 'looks good',
      },
    });
    expect(approveResp.statusCode).toBe(200);

    // Now find the source_id that landed.
    const sourceListing = await app.inject({
      method: 'GET',
      url: '/api/query?type=source',
      headers: {},
    });
    const sourceRows = (sourceListing.json() as { rows: Array<{ id: string }>; total: number }).rows;
    expect(sourceRows.length).toBeGreaterThanOrEqual(1);
    const sourceId = sourceRows[0].id;

    // Stage create_evidence WITHOUT surety.
    const evResponse = await app.inject({
      method: 'POST',
      url: '/api/create_evidence',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: {
        target_source_id: sourceId,
        statement: 'Otto Reppot, age 43, born Cologne',
      },
    });
    expect(evResponse.statusCode).toBe(200);
    const evBody = evResponse.json() as { request_id: string };

    // Inspect the staging row's payload — surety must default to 'medium'.
    const rows = list(httpCtx.index, { status: 'proposed' }).rows;
    const evRow = rows.find((r) => r.request_id === evBody.request_id);
    expect(evRow).toBeDefined();
    const fm = parseStagingFile(
      await readFile(path.join(httpCtx.dataRepoRoot, evRow!.file_path), 'utf8'),
    ).frontmatter;
    const payload = fm.payload as { surety: string };
    expect(payload.surety).toBe('medium');
  });

  it('AC4: create_evidence rejects surety: "certain" (AI cannot self-elevate to Conclusion-level)', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/create_evidence',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: {
        target_source_id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
        statement: 'forbidden',
        surety: 'certain',
      },
    });
    expect(response.statusCode).toBe(400);
    const body = response.json() as { type: string; detail: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    expect(body.detail).toMatch(/certain/);
  });

  it('Story 6.4 review P7: create_evidence rejects statement > 5000 characters', async () => {
    // The SPA's PromoteToEvidenceDialog enforces 1000 via maxLength, but
    // non-SPA callers (MCP, curl, future tooling) bypass that. Server
    // must hold the cap independently.
    const tooLong = 'x'.repeat(5001);
    const response = await app.inject({
      method: 'POST',
      url: '/api/create_evidence',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: {
        target_source_id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
        statement: tooLong,
      },
    });
    expect(response.statusCode).toBe(400);
    const body = response.json() as { type: string; detail: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    expect(body.detail).toMatch(/statement exceeds/);
  });

  it('AC8: response echoes x-request-id header', async () => {
    const supplied = newRequestId();
    const response = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: {
        'content-type': 'application/json',
        'x-request-id': supplied,
        ...AGENT_HEADERS,
      },
      payload: { title: 'Echo Test' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['x-request-id']).toBe(supplied);
    const body = response.json() as { request_id: string };
    expect(body.request_id).toBe(supplied);
  });

  it('AC9: approve_staged_write on a staged create_source lands the canonical entity (verified by minted source_id, not "rows >= 1")', async () => {
    // Stage create_source over MCP — uniquely-titled so we can verify it.
    const uniqueTitle = `AC9 Approval Source ${Date.now()}-${Math.random()}`;
    const stageResult = await client.callTool({
      name: 'create_source',
      arguments: {
        _provenance: {
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        },
        title: uniqueTitle,
      },
    });
    const stageBody = JSON.parse(
      (stageResult.content as Array<{ text: string }>)[0].text,
    ) as { request_id: string };

    // Capture the minted source_id from the staging payload (the source_id
    // is generated in `buildPayload` and only lives in the staging file).
    const stagedRows = list(mcpCtx.index, { status: 'proposed' }).rows;
    const ourRow = stagedRows.find((r) => r.request_id === stageBody.request_id);
    expect(ourRow).toBeDefined();
    const fm = parseStagingFile(
      await readFile(path.join(mcpCtx.dataRepoRoot, ourRow!.file_path), 'utf8'),
    ).frontmatter;
    const stagedSourceId = (fm.payload as { source_id: string }).source_id;
    expect(stagedSourceId).toMatch(/^S-[0-9A-HJKMNP-TV-Z]{26}$/);

    // Approve over MCP
    const approveResult = await client.callTool({
      name: 'approve_staged_write',
      arguments: {
        staged_request_id: stageBody.request_id,
        human_reasoning: 'verified for the test',
      },
    });
    const approveBody = JSON.parse(
      (approveResult.content as Array<{ text: string }>)[0].text,
    ) as { status: string; commit_sha?: string };
    expect(approveBody.status).toBe('approved');
    expect(approveBody.commit_sha).toMatch(/^[0-9a-f]{40}$/);

    // The CANONICAL source with the minted ID now exists. This assertion
    // would have failed under the pre-patch "async apply silently
    // un-awaited" bug — the entity was never written.
    const fetched = (await client.callTool({
      name: 'get_entity',
      arguments: { id: stagedSourceId },
    })) as { content: Array<{ text: string }> };
    const fetchedBody = JSON.parse(fetched.content[0].text) as {
      frontmatter: { id: string; title: string };
    };
    expect(fetchedBody.frontmatter.id).toBe(stagedSourceId);
    expect(fetchedBody.frontmatter.title).toBe(uniqueTitle);
  });

  it('AC9 (async apply path): approve a staged create_note actually appends to the target body (would have caught the un-awaited Promise bug)', async () => {
    // First: stage + approve a Source so we have a target entity.
    const stageSource = await client.callTool({
      name: 'create_source',
      arguments: {
        _provenance: {
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        },
        title: 'Target Source for Note',
      },
    });
    const stageSourceBody = JSON.parse(
      (stageSource.content as Array<{ text: string }>)[0].text,
    ) as { request_id: string };
    const sourceRows = list(mcpCtx.index, { status: 'proposed' }).rows.filter(
      (r) => r.request_id === stageSourceBody.request_id,
    );
    const sourceFm = parseStagingFile(
      await readFile(path.join(mcpCtx.dataRepoRoot, sourceRows[0].file_path), 'utf8'),
    ).frontmatter;
    const sourceId = (sourceFm.payload as { source_id: string }).source_id;
    await client.callTool({
      name: 'approve_staged_write',
      arguments: { staged_request_id: stageSourceBody.request_id, human_reasoning: 'seed' },
    });

    // Now: stage a create_note targeting that Source. create_note's apply()
    // is async (await readEntity → tx.writeEntity).
    const noteText = `Important note ${Date.now()}-${Math.random()}`;
    const stageNote = await client.callTool({
      name: 'create_note',
      arguments: {
        _provenance: {
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        },
        target_id: sourceId,
        body: noteText,
      },
    });
    const stageNoteBody = JSON.parse(
      (stageNote.content as Array<{ text: string }>)[0].text,
    ) as { request_id: string };

    // Approve. With the un-awaited bug, this would land a commit but the
    // Source's body would be unchanged.
    await client.callTool({
      name: 'approve_staged_write',
      arguments: { staged_request_id: stageNoteBody.request_id, human_reasoning: 'good note' },
    });

    // Re-fetch the Source and verify the note appears in the body.
    const fetched = (await client.callTool({
      name: 'get_entity',
      arguments: { id: sourceId },
    })) as { content: Array<{ text: string }> };
    const fetchedBody = JSON.parse(fetched.content[0].text) as {
      frontmatter: { id: string };
      body: string;
    };
    expect(fetchedBody.body).toContain(noteText);
    expect(fetchedBody.body).toMatch(/## Note \(/);
  });

  it('Story 2.3: GET /api/query response includes both rows and total (unpaginated count)', async () => {
    // Multiple sources already staged by prior tests in this describe. Query
    // with limit=1; rows should be 1, total should reflect ALL sources in
    // the canonical store (unpaginated count).
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?type=source&limit=1',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: Array<{ id: string }>; total: number };
    expect(body.rows).toHaveLength(1);
    expect(typeof body.total).toBe('number');
    expect(body.total).toBeGreaterThanOrEqual(body.rows.length);
  });

  it('Story 2.3: GET /api/query accepts the new display_name_asc order_by and returns case-insensitively-sorted rows', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?type=source&order_by=display_name_asc',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: Array<{ display_name: string | null }>; total: number };
    // Assert case-insensitive ascending order among rows that have a display_name.
    // (NULL-last behavior is guaranteed by the core test
    // `queryEntities orderBy display_name_asc sorts case-insensitively with NULLs last`
    // — we don't re-prove it here because none of the rows the prior tests seeded
    // have a NULL display_name, so this branch would be unreachable.)
    const lower = body.rows
      .map((r) => r.display_name)
      .filter((n): n is string => n !== null)
      .map((n) => n.toLowerCase());
    for (let i = 1; i < lower.length; i++) {
      expect(lower[i]!.localeCompare(lower[i - 1]!)).toBeGreaterThanOrEqual(0);
    }
  });

  it('Story 2.3: GET /api/query rejects unknown order_by with validation Problem-Details', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?order_by=invented_sort',
    });
    expect(r.statusCode).toBe(400);
    expect(r.headers['content-type']).toContain('application/problem+json');
    const body = r.json() as { type: string; status: number };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    expect(body.status).toBe(400);
  });

  // Story 7.3 review patch P12 — server-side filter validation tests.
  // The story explicitly called for tests that each new filter is accepted
  // (200) and that malformed values yield 400. These also lock in FR44
  // (`surety=certain` cannot be selected via the SPA).
  describe('Story 7.3: /api/list_staged_writes filter validation (P12)', () => {
    it('accepts valid entity_type, surety, proposed_by_agent on GET', async () => {
      const r = await app.inject({
        method: 'GET',
        url: '/api/list_staged_writes?entity_type=source&surety=high&proposed_by_agent=claude',
      });
      expect(r.statusCode).toBe(200);
      const body = r.json() as { rows: unknown[]; total: number };
      expect(Array.isArray(body.rows)).toBe(true);
      expect(typeof body.total).toBe('number');
    });

    it('rejects entity_type=banana with 400 + validation Problem-Details', async () => {
      const r = await app.inject({
        method: 'GET',
        url: '/api/list_staged_writes?entity_type=banana',
      });
      expect(r.statusCode).toBe(400);
      expect(r.headers['content-type']).toContain('application/problem+json');
      const body = r.json() as { type: string };
      expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    });

    it('rejects surety=certain with 400 per FR44 (AI cannot self-elevate)', async () => {
      const r = await app.inject({
        method: 'GET',
        url: '/api/list_staged_writes?surety=certain',
      });
      expect(r.statusCode).toBe(400);
      const body = r.json() as { detail?: string };
      // The detail message names the 4 valid sureties (no 'certain').
      expect(body.detail).toContain('negligible');
      expect(body.detail).toContain('high');
      expect(body.detail).not.toContain('certain');
    });

    it('rejects surety=bogus with 400', async () => {
      const r = await app.inject({
        method: 'GET',
        url: '/api/list_staged_writes?surety=bogus',
      });
      expect(r.statusCode).toBe(400);
    });

    it('rejects proposed_by_agent as a non-string body value on POST', async () => {
      const r = await app.inject({
        method: 'POST',
        url: '/api/list_staged_writes',
        headers: { 'content-type': 'application/json' },
        payload: { proposed_by_agent: 12345 },
      });
      expect(r.statusCode).toBe(400);
      const body = r.json() as { detail?: string };
      expect(body.detail).toContain('proposed_by_agent');
    });

    it('accepts entity_type filter and round-trips a staged row by prefix', async () => {
      // Stage a fresh source so we have at least one row.
      const stage = await app.inject({
        method: 'POST',
        url: '/api/create_source',
        headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
        payload: { title: 'P12 row' },
      });
      expect(stage.statusCode).toBe(200);

      const r = await app.inject({
        method: 'GET',
        url: '/api/list_staged_writes?entity_type=source',
      });
      expect(r.statusCode).toBe(200);
      const body = r.json() as {
        rows: Array<{ target_entity: string | null }>;
        total: number;
      };
      // Every returned row should target an S- entity (because of the
      // GLOB prefix). Allow nulls for create_* operations that have not
      // yet minted an entity ID — they should NOT appear in this filter
      // by design (they have target_entity = NULL until approve).
      for (const row of body.rows) {
        expect(row.target_entity === null || row.target_entity.startsWith('S-')).toBe(true);
      }
    });
  });
});

describe('server unit: provenance + Problem-Details', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const a = await makeCtx();
    ctx = a.ctx;
    cleanup = a.cleanup;
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('rejects invalid x-request-id and substitutes a fresh ULID', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: {
        'content-type': 'application/json',
        'x-request-id': 'definitely-not-a-ulid',
        ...AGENT_HEADERS,
      },
      payload: { title: 'Replaced' },
    });
    expect(response.statusCode).toBe(200);
    // Header is set to a fresh ULID (not the malformed input).
    const echoed = response.headers['x-request-id'];
    expect(typeof echoed).toBe('string');
    expect(echoed).not.toBe('definitely-not-a-ulid');
    expect(echoed).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('reject_staged_write does NOT require AI provenance (human-initiated)', async () => {
    // Stage something first.
    const stage1 = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: 'To Reject' },
    });
    const stageBody = stage1.json() as { request_id: string };

    // Reject WITHOUT any x-ai-* headers — must succeed (humans approve/reject).
    const reject = await app.inject({
      method: 'POST',
      url: '/api/reject_staged_write',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_id: stageBody.request_id,
        human_reasoning: 'not relevant',
      },
    });
    expect(reject.statusCode).toBe(200);
    const rejectBody = reject.json() as { status: string };
    expect(rejectBody.status).toBe('rejected');
  });

  it('get_entity returns Problem-Details not-found for an unknown ID', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/get_entity?id=P-99999999999999999999999999',
    });
    expect(response.statusCode).toBe(404);
    const body = response.json() as { type: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/not-found');
  });
});

describe('stdio MCP transport hygiene: logs must NOT write to stdout', () => {
  // Why this test exists: the MCP stdio transport uses stdout exclusively for
  // JSON-RPC frames. Any other byte there corrupts the protocol stream and
  // Claude Desktop rejects every message. Story 1.9 originally let Pino
  // default to stdout — Claude Desktop produced parse errors at startup.
  // This regression guard runs the actual built server, captures both
  // streams, and asserts stdout is silent.

  // Budget the readiness wait once and derive everything else from it. A cold
  // `node` spawn + ESM module-graph load competes with the rest of the vitest
  // workspace under parallel test load; under load the wait measures ~7.5s,
  // so 15s leaves comfortable headroom. The vitest test timeout is derived
  // from these constants so the two cannot drift apart.
  // Story 6.1 added @fastify/multipart, which lengthens the cold node+ESM
  // module-graph load enough that the previous 15s budget started clipping
  // under full parallel-workspace test load. Bumping to 25s — the test will
  // still fail loudly if the server truly never reaches readiness.
  const READINESS_TIMEOUT_MS = 25_000;
  const SHUTDOWN_TIMEOUT_MS = 2_000;
  const TEST_TIMEOUT_MS = READINESS_TIMEOUT_MS + SHUTDOWN_TIMEOUT_MS + 3_000;
  const READINESS_MARKER = 'mcp server attached';

  it('the built server, when spawned, emits Pino logs to stderr and nothing to stdout', async () => {
    const { spawn } = await import('node:child_process');
    const { once } = await import('node:events');
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-stdio-hygiene-'));
    await initializeDataRepo(dataRoot);
    // git init so withTransaction's eventual usage doesn't fail; not strictly
    // needed for the bootstrap-log assertion but keeps the smoke real.
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    await promisify(execFile)('git', ['init', '-b', 'main'], { cwd: dataRoot });

    const serverEntry = path.resolve(__dirname, '..', 'dist', 'index.js');

    const child = spawn('node', [serverEntry], {
      env: {
        ...process.env,
        OTLET_DATA_REPO_ROOT: dataRoot,
        // PORT=0 → OS-assigned ephemeral port; no collision with parallel runs.
        PORT: '0',
      },
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    // Event-driven readiness: resolve as soon as the marker appears on
    // stderr; reject distinctly on early child exit (crashed boot) vs.
    // timeout. Replaces a 50ms busy-poll that couldn't tell crash from slow
    // boot and would otherwise burn the full timeout.
    let readinessTimer: NodeJS.Timeout | undefined;
    const readiness = new Promise<void>((resolve, reject) => {
      const settle = (fn: () => void): void => {
        child.stderr.off('data', onData);
        child.off('exit', onExit);
        if (readinessTimer) clearTimeout(readinessTimer);
        fn();
      };
      const onData = (): void => {
        if (stderrBuf.includes(READINESS_MARKER)) settle(resolve);
      };
      const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
        settle(() =>
          reject(
            new Error(
              `server exited before logging "${READINESS_MARKER}" (code=${code}, signal=${signal}); stderr=${stderrBuf}`,
            ),
          ),
        );
      };
      readinessTimer = setTimeout(() => {
        settle(() =>
          reject(
            new Error(
              `timed out after ${READINESS_TIMEOUT_MS}ms waiting for "${READINESS_MARKER}"; stderr=${stderrBuf}`,
            ),
          ),
        );
      }, READINESS_TIMEOUT_MS);
      child.stderr.on('data', onData);
      child.on('exit', onExit);
      // The marker may already be buffered if data arrived before we
      // subscribed (unlikely but cheap to handle).
      if (stderrBuf.includes(READINESS_MARKER)) settle(resolve);
    });

    let readinessError: Error | undefined;
    try {
      await readiness;
    } catch (err) {
      readinessError = err as Error;
    }

    // Graceful shutdown — only signal if the child is still alive, and
    // await actual exit (with a SIGKILL fallback) so stdout capture is
    // complete before the silence assertion. The previous 100ms blind
    // sleep could race with a slow shutdown under load.
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      const killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, SHUTDOWN_TIMEOUT_MS);
      try {
        await once(child, 'exit');
      } finally {
        clearTimeout(killTimer);
      }
    }

    await rm(dataRoot, { recursive: true, force: true });

    if (readinessError) throw readinessError;

    expect(stderrBuf).toContain('http server listening on 127.0.0.1');
    expect(stderrBuf).toContain(READINESS_MARKER);
    // The critical assertion — nothing on stdout. Even a single byte breaks
    // the stdio MCP protocol.
    expect(stdoutBuf).toBe('');
  }, TEST_TIMEOUT_MS);
});
