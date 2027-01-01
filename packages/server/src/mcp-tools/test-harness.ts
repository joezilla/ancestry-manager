import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  type BlobStore,
} from '@ancestry-manager/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { buildMcpServer } from '../mcp.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { enableBranches, type ServerContext } from '../context.js';

/**
 * Test harness: a real data repo + in-memory index and an MCP client wired
 * to the server over an in-memory transport. Shared by the Epic 20/21 tests.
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

/** Story 26.4 — `blobStore` gives the ctx a blob store (uploads then go to it). */
export async function makeHarness(opts: { blobStore?: BlobStore } = {}): Promise<Harness> {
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
    ...(opts.blobStore ? { blobStore: opts.blobStore } : {}),
    now: () => {
      n += 1;
      return `2026-12-19T12:00:${String(Math.floor(n / 1000)).padStart(2, '0')}.${String(n % 1000).padStart(3, '0')}Z`;
    },
  };
  enableBranches(ctx);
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
      ctx.branches?.closeAll();
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    },
  };
}

