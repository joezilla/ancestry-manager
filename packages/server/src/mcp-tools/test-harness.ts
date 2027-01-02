import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  git,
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
  /** The test clock's counter (each `ctx.now()` adds one). */
  clock: () => number;
  close: () => Promise<void>;
}

/**
 * A seeded starting state, built once per file with {@link makeHarnessTemplate}:
 * the data repo folder, the index image and the clock, so each test's harness
 * starts there without replaying the writes.
 */
export interface HarnessTemplate {
  dir: string;
  index: Buffer;
  clock: number;
  dispose: () => Promise<void>;
}

/**
 * Story 26.4 — `blobStore` gives the ctx a blob store (uploads then go to it).
 * `template` starts from a copy of a seeded state.
 */
export async function makeHarness(opts: { blobStore?: BlobStore; template?: HarnessTemplate } = {}): Promise<Harness> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-epic20-'));
  let index: IndexDatabase;
  if (opts.template) {
    await cp(opts.template.dir, dataRepoRoot, { recursive: true, verbatimSymlinks: true });
    index = await IndexDatabase.openInMemoryFrom(opts.template.index);
  } else {
    await initializeDataRepo(dataRepoRoot);
    await gitInit(dataRepoRoot);
    index = await IndexDatabase.openInMemory();
  }
  const validator = new SchemaValidator();
  await validator.init();
  let n = opts.template?.clock ?? 0;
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
    clock: () => n,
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


/**
 * Build a {@link HarnessTemplate}: a harness seeded by `seed` (through the
 * real tools), then copied with everything in the folder (uploaded files
 * too). The seed must leave every write committed (no open batch): the
 * template refuses changed tracked files.
 */
export async function makeHarnessTemplate(seed: (h: Harness) => Promise<void>): Promise<HarnessTemplate> {
  const h = await makeHarness();
  try {
    await seed(h);
    const dirty = (await git(h.ctx.dataRepoRoot, ['status', '--porcelain', '--untracked-files=no'])).trim();
    if (dirty !== '') throw new Error(`harness template: the seed left uncommitted changes:\n${dirty}`);
    const dir = await mkdtemp(path.join(tmpdir(), 'ancestry-harness-template-'));
    await cp(h.ctx.dataRepoRoot, dir, { recursive: true, verbatimSymlinks: true });
    return { dir, index: h.ctx.index.snapshot(), clock: h.clock(), dispose: () => rm(dir, { recursive: true, force: true }) };
  } finally {
    await h.close();
  }
}
