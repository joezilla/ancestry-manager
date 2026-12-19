import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  newRequestId,
} from '@ancestry-manager/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';

import { buildMcpServer } from '../mcp.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Epic 20 — MCP connector feedback from a large AI-assisted import.
 * End-to-end through a real MCP client against an in-memory transport.
 */

export const PROV = {
  model: 'claude-test',
  version: '2026-12-19',
  prompt_template_id: 'connector-feedback',
};

export interface Harness {
  ctx: ServerContext;
  client: Client;
  call: (name: string, args: Record<string, unknown>) => Promise<{ ok: boolean; body: Record<string, unknown> }>;
  close: () => Promise<void>;
}

export async function makeHarness(): Promise<Harness> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-epic20-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
  const index = await IndexDatabase.openInMemory();
  const validator = new SchemaValidator();
  await validator.init();
  let n = 0;
  const ctx: ServerContext = {
    dataRepoRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino({ level: 'silent' }),
    identity: { name: 'Test User', email: 'test@example.com' },
    port: 0,
    now: () => {
      n += 1;
      return `2026-12-19T12:00:${String(Math.floor(n / 1000)).padStart(2, '0')}.${String(n % 1000).padStart(3, '0')}Z`;
    },
  };
  const server: Server = await buildMcpServer({ ctx, registry: buildDefaultRegistry() });
  const [serverT, clientT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: 'epic20', version: '0.0.1' });
  await client.connect(clientT);
  return {
    ctx,
    client,
    async call(name, args) {
      const res = (await client.callTool({ name, arguments: args })) as {
        content: Array<{ text: string }>;
        isError?: boolean;
      };
      return { ok: !res.isError, body: JSON.parse(res.content[0]!.text) as Record<string, unknown> };
    },
    async close() {
      await client.close();
      await server.close();
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    },
  };
}

describe('Story 20.1 — safe retries for MCP writes', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  it('publishes _request_id on every write tool schema', async () => {
    const { tools } = await h.client.listTools();
    const writes = tools.filter((t) =>
      ((t.inputSchema as { required?: string[] }).required ?? []).includes('_provenance') &&
      t.name !== 'start_batch' &&
      t.name !== 'end_batch',
    );
    expect(writes.length).toBeGreaterThan(10);
    for (const t of writes) {
      const props = (t.inputSchema as { properties: Record<string, unknown> }).properties;
      expect(props._request_id, t.name).toBeDefined();
    }
  });

  it('a retry with the same _request_id and arguments stages exactly one write', async () => {
    const id = newRequestId();
    const args = { display_name: 'Walsh, Patrick', _provenance: PROV, _request_id: id };
    const first = await h.call('create_person', args);
    const second = await h.call('create_person', { ...args });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(second.body.request_id).toBe(id);
    const list = await h.call('list_staged_writes', { status: 'proposed' });
    expect((list.body.rows as unknown[]).length).toBe(1);
  });

  it('argument key order does not matter for a retry', async () => {
    const id = newRequestId();
    await h.call('create_person', { display_name: 'Walsh, Patrick', sex: 'male', _provenance: PROV, _request_id: id });
    const again = await h.call('create_person', { sex: 'male', _request_id: id, _provenance: PROV, display_name: 'Walsh, Patrick' });
    expect(again.ok).toBe(true);
  });

  it('reusing a _request_id with different arguments is refused with 409', async () => {
    const id = newRequestId();
    await h.call('create_person', { display_name: 'Walsh, Patrick', _provenance: PROV, _request_id: id });
    const clash = await h.call('create_person', { display_name: 'Walsh, Mary', _provenance: PROV, _request_id: id });
    expect(clash.ok).toBe(false);
    expect(clash.body.status).toBe(409);
    expect(String(clash.body.detail)).toMatch(/different arguments/);
  });

  it('reusing a _request_id for a different operation is refused with 409', async () => {
    const id = newRequestId();
    await h.call('create_person', { display_name: 'Walsh, Patrick', _provenance: PROV, _request_id: id });
    const clash = await h.call('create_source', { title: 'Parish register', _provenance: PROV, _request_id: id });
    expect(clash.ok).toBe(false);
    expect(clash.body.status).toBe(409);
  });

  it('a malformed _request_id is rejected instead of silently ignored', async () => {
    const res = await h.call('create_person', { display_name: 'Walsh, Patrick', _provenance: PROV, _request_id: 'retry-1' });
    expect(res.ok).toBe(false);
    expect(res.body.status).toBe(400);
    expect(String(res.body.detail)).toMatch(/_request_id/);
  });
});
