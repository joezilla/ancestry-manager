/**
 * The MCP server tells clients how free text is rendered: in its instructions
 * (initialize result) and on the fields that become Markdown in the app.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import { BatchCommitBuffer, IndexDatabase, SchemaValidator, StagedWritesEventHub, initializeDataRepo } from '@ancestry-manager/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildMcpServer } from './mcp.js';
import { buildDefaultRegistry } from './operations/index.js';
import type { ServerContext } from './context.js';
import { MARKDOWN_SUPPORT } from './mcp-text-format.js';

describe('MCP text-format guidance', () => {
  let root: string;
  let ctx: ServerContext;
  let client: Client;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-mcp-format-'));
    await initializeDataRepo(root);
    const validator = new SchemaValidator();
    await validator.init();
    ctx = {
      dataRepoRoot: root,
      index: await IndexDatabase.openInMemory(),
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      logger: pino({ level: 'silent' }),
      port: 0,
      now: () => '2026-12-19T12:00:00.000Z',
    };
    const server = await buildMcpServer({ ctx, registry: buildDefaultRegistry() });
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'format-test', version: '1' });
    await Promise.all([server.connect(a), client.connect(b)]);
  });
  afterEach(async () => {
    await client.close();
    ctx.index.close();
    await rm(root, { recursive: true, force: true });
  });

  it('server instructions describe the archive, staged writes and Markdown + citation support', () => {
    const text = client.getInstructions() ?? '';
    expect(text).toMatch(/genealogy archive/);
    expect(text).toMatch(/Review queue/);
    expect(text).toMatch(/_provenance/);
    expect(text).toContain('GitHub-flavored Markdown');
    expect(text).toContain('[[person:P-…|Otto]]');
    expect(text).toMatch(/"## Note \(".*reserved/);
  });

  it('Story 29.8: the instructions explain hypothesis branches (work on one, compare a person, promote or abandon)', () => {
    const text = client.getInstructions() ?? '';
    expect(text).toContain('A hypothesis branch (hypo/<slug>, opened by the researcher to try one alternative) takes writes like any branch');
    expect(text).toContain('compare a person with diff_entity from main to it');
    expect(text).toContain('it is promoted with merge_branch or abandoned with discard_branch and the reasons');
  });

  it('Story 29.9: the instructions explain workspaces (whose they are, review, a workspace user and main)', () => {
    const text = client.getInstructions() ?? '';
    expect(text).toContain("A branch named work/<user>/… is that person's workspace: only they (and their own tokens) and the owner write on it");
    expect(text).toContain('(anyone else gets 403 not_your_branch); it is reviewed and merged into main like any branch');
    expect(text).toContain("A person with a workspace can't change main directly: their writes there stay proposals, and approving, merging and to-dos on main are refused (403 workspace_only)");
  });

  it('create_note and create_artifact describe their Markdown fields', async () => {
    const tools = (await client.listTools()).tools;
    const note = tools.find((t) => t.name === 'create_note')!;
    const noteBody = (note.inputSchema.properties as Record<string, { description?: string }>).body!;
    expect(note.description).toMatch(/GitHub-flavored Markdown/);
    expect(noteBody.description).toContain(MARKDOWN_SUPPORT);
    expect(noteBody.description).toMatch(/## Note \(/);
    const artifact = tools.find((t) => t.name === 'create_artifact')!;
    const desc = (artifact.inputSchema.properties as Record<string, { description?: string }>).description!;
    expect(desc.description).toContain(MARKDOWN_SUPPORT);
  });

  it('the stated rules match the renderer (tables, task lists, no raw HTML, citations)', () => {
    for (const s of ['tables', 'task lists', 'Raw HTML is not rendered', '[[source:S-…#EV-…]]', 'line break']) {
      expect(MARKDOWN_SUPPORT).toContain(s);
    }
  });
});
