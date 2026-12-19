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

async function createApprovedPerson(h: Harness, name: string): Promise<string> {
  const staged = await h.call('create_person', { display_name: name, _provenance: PROV });
  expect(staged.ok).toBe(true);
  const ok = await h.call('approve_staged_write', {
    staged_request_id: staged.body.request_id,
    human_reasoning: 'test setup',
  });
  expect(ok.ok, JSON.stringify(ok.body)).toBe(true);
  const q = await h.call('query', { type: 'person' });
  const row = (q.body.rows as Array<{ id: string; display_name?: string; title?: string }>).find(
    (r) => (r.display_name ?? r.title) === name,
  );
  expect(row, JSON.stringify(q.body)).toBeDefined();
  return row!.id;
}

describe('Story 20.3 — bulk approve / reject over MCP', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  it('approves a whole batch in one call, keeping every write to the same person', async () => {
    const pid = await createApprovedPerson(h, 'Walsh, Patrick');
    const batch = 'subtree-walsh';
    for (const body of ['First note', 'Second note', 'Third note']) {
      const r = await h.call('create_note', { target_id: pid, body, _provenance: PROV, _batch_id: batch });
      expect(r.ok, JSON.stringify(r.body)).toBe(true);
    }
    const res = await h.call('bulk_approve_staged_writes', { batch_id: batch, human_reasoning: 'drafted together' });
    expect(res.ok, JSON.stringify(res.body)).toBe(true);
    expect(res.body).toMatchObject({ batch_id: batch, total: 3, succeeded: 3, failed: 0 });

    const person = await h.call('get_entity', { id: pid });
    const body = JSON.stringify(person.body);
    // Before Story 20.3 the three notes shared one transaction and each
    // started from the on-disk body, so only the last one survived.
    expect(body).toContain('First note');
    expect(body).toContain('Second note');
    expect(body).toContain('Third note');
  });

  it('a retry of a batch approval finds nothing left to do', async () => {
    const pid = await createApprovedPerson(h, 'Walsh, Patrick');
    await h.call('create_note', { target_id: pid, body: 'A note', _provenance: PROV, _batch_id: 'b1' });
    await h.call('bulk_approve_staged_writes', { batch_id: 'b1', human_reasoning: 'ok' });
    const again = await h.call('bulk_approve_staged_writes', { batch_id: 'b1', human_reasoning: 'ok' });
    expect(again.ok).toBe(true);
    expect(again.body).toMatchObject({ total: 0, succeeded: 0 });
  });

  it('one failing write does not take the rest of its chunk down', async () => {
    const pid = await createApprovedPerson(h, 'Walsh, Patrick');
    const batch = 'mixed';
    const good1 = await h.call('create_note', { target_id: pid, body: 'Good one', _provenance: PROV, _batch_id: batch });
    const bad = await h.call('create_note', { target_id: pid, body: 'Doomed', _provenance: PROV, _batch_id: batch });
    const good2 = await h.call('create_note', { target_id: pid, body: 'Good two', _provenance: PROV, _batch_id: batch });
    // Break the middle proposal: point it at a person that does not exist.
    const { readFile, writeFile } = await import('node:fs/promises');
    const row = h.ctx.index.db
      .prepare<[string], { file_path: string }>('SELECT file_path FROM staged_writes WHERE request_id = ?')
      .get(bad.body.request_id as string)!;
    const file = path.join(h.ctx.dataRepoRoot, row.file_path);
    await writeFile(file, (await readFile(file, 'utf8')).replaceAll(pid, 'P-01JZZZZZZZZZZZZZZZZZZZZZZZ'));

    const res = await h.call('bulk_approve_staged_writes', { batch_id: batch, human_reasoning: 'try all' });
    expect(res.ok).toBe(true);
    expect(res.body).toMatchObject({ total: 3, succeeded: 2, failed: 1 });
    const items = res.body.per_item as Array<{ staged_request_id: string; status: string }>;
    const byId = Object.fromEntries(items.map((i) => [i.staged_request_id, i.status]));
    expect(byId[good1.body.request_id as string]).toBe('approved');
    expect(byId[good2.body.request_id as string]).toBe('approved');
    expect(byId[bad.body.request_id as string]).toBe('failed');
  });

  it('approves an explicit id list, and rejects a batch', async () => {
    const pid = await createApprovedPerson(h, 'Walsh, Patrick');
    const a = await h.call('create_note', { target_id: pid, body: 'Keep', _provenance: PROV });
    const ok = await h.call('bulk_approve_staged_writes', {
      staged_request_ids: [a.body.request_id],
      human_reasoning: 'ok',
      bulk_request_id: newRequestId(),
    });
    expect(ok.body).toMatchObject({ succeeded: 1 });

    await h.call('create_note', { target_id: pid, body: 'Drop', _provenance: PROV, _batch_id: 'nope' });
    const rej = await h.call('bulk_reject_staged_writes', { batch_id: 'nope', human_reasoning: 'wrong person' });
    expect(rej.ok, JSON.stringify(rej.body)).toBe(true);
    expect(rej.body).toMatchObject({ total: 1, succeeded: 1 });
    const left = await h.call('list_staged_writes', { status: 'proposed' });
    expect((left.body.rows as unknown[]).length).toBe(0);
  });

  it('needs exactly one of batch_id and staged_request_ids', async () => {
    const none = await h.call('bulk_approve_staged_writes', { human_reasoning: 'x' });
    expect(none.ok).toBe(false);
    const both = await h.call('bulk_approve_staged_writes', {
      batch_id: 'b',
      staged_request_ids: [newRequestId()],
      human_reasoning: 'x',
    });
    expect(both.ok).toBe(false);
    expect(String(both.body.detail)).toMatch(/exactly one/);
  });
});

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);

describe('Story 20.4 — upload_attachment over MCP', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  it('uploads a scan, then create_attachment with the returned fields stages and approves', async () => {
    const up = await h.call('upload_attachment', {
      filename: 'St Marien 1752 p14.png',
      content_base64: TINY_PNG.toString('base64'),
      _batch_id: 'scans-1752',
    });
    expect(up.ok, JSON.stringify(up.body)).toBe(true);
    expect(up.body).toMatchObject({ kind: 'img', mime: 'image/png', size_bytes: TINY_PNG.length, batch_id: 'scans-1752' });
    expect(String(up.body.local_path)).toMatch(/^attachments\/img\/.+-St_Marien_1752_p14\.png$/);
    const { createHash } = await import('node:crypto');
    expect(up.body.sha256).toBe(createHash('sha256').update(TINY_PNG).digest('hex'));

    const { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
    const staged = await h.call('create_attachment', {
      attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename,
      _provenance: PROV,
      _batch_id: 'scans-1752',
    });
    expect(staged.ok, JSON.stringify(staged.body)).toBe(true);
    const approved = await h.call('bulk_approve_staged_writes', { batch_id: 'scans-1752', human_reasoning: 'scan' });
    expect(approved.body).toMatchObject({ succeeded: 1 });
    const got = await h.call('get_entity', { id: attachment_id });
    expect(got.ok, JSON.stringify(got.body)).toBe(true);
  });

  it('accepts a matching declared mime and refuses a mismatching one', async () => {
    const ok = await h.call('upload_attachment', { filename: 'a.png', mime: 'image/png', content_base64: TINY_PNG.toString('base64') });
    expect(ok.ok).toBe(true);
    const bad = await h.call('upload_attachment', { filename: 'a.png', mime: 'image/jpeg', content_base64: TINY_PNG.toString('base64') });
    expect(bad.ok).toBe(false);
    expect(bad.body.status).toBe(415);
  });

  it('a png named .txt with no mime is stored as the png it is', async () => {
    const r = await h.call('upload_attachment', { filename: 'oops.txt', content_base64: TINY_PNG.toString('base64') });
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    expect(r.body).toMatchObject({ kind: 'img', mime: 'image/png' });
  });

  it('text files take their type from the extension', async () => {
    const r = await h.call('upload_attachment', {
      filename: 'read-log.md',
      content_base64: Buffer.from('# Read log\n\n1752: Taufen p. 14\n').toString('base64'),
    });
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    expect(r.body).toMatchObject({ kind: 'text', mime: 'text/markdown' });
  });

  it('rejects bad base64, a data: URL, unknown types and oversize files', async () => {
    const notB64 = await h.call('upload_attachment', { filename: 'a.png', content_base64: 'not base64!!' });
    expect(notB64.body.status).toBe(400);
    const dataUrl = await h.call('upload_attachment', {
      filename: 'a.png',
      content_base64: `data:image/png;base64,${TINY_PNG.toString('base64')}`,
    });
    expect(String(dataUrl.body.detail)).toMatch(/data:/);
    const unknown = await h.call('upload_attachment', {
      filename: 'blob.xyz',
      content_base64: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]).toString('base64'),
    });
    expect(unknown.body.status).toBe(415);
    const { MCP_UPLOAD_MAX_BYTES } = await import('./limits.js');
    const huge = await h.call('upload_attachment', {
      filename: 'huge.png',
      content_base64: 'A'.repeat(Math.ceil(((MCP_UPLOAD_MAX_BYTES + 1024) * 4) / 3)),
    });
    expect(huge.body.status).toBe(413);
    expect(String(huge.body.detail)).toMatch(/\/api\/upload_attachment/);
  });
});

describe('Story 20.5 — evidence cites attachments; regions name their scan and page', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  async function approvedSource(title: string): Promise<string> {
    const s = await h.call('create_source', { title, _provenance: PROV });
    expect(s.ok, JSON.stringify(s.body)).toBe(true);
    await h.call('approve_staged_write', { staged_request_id: s.body.request_id, human_reasoning: 'setup' });
    const q = await h.call('query', { type: 'source' });
    return (q.body.rows as Array<{ id: string }>)[0]!.id;
  }

  it('one batch: upload, attach, evidence citing the scan, a region on page 2 — approved together', async () => {
    const sid = await approvedSource('St Marien Taufen 1752');
    const batch = 'marien-1752';
    const up = await h.call('upload_attachment', {
      filename: 'taufen-1752.png',
      content_base64: TINY_PNG.toString('base64'),
      _batch_id: batch,
    });
    const at = up.body.attachment_id as string;
    const { kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
    expect((await h.call('create_attachment', { attachment_id: at, kind, mime, local_path, sha256, size_bytes, original_filename, _provenance: PROV, _batch_id: batch })).ok).toBe(true);
    expect((await h.call('attach_to_entity', { target_entity: sid, attachment_id: at, role: 'primary_scan', _provenance: PROV, _batch_id: batch })).ok).toBe(true);

    const evId = 'EV-01JCCCCCCCCCCCCCCCCCCCCCCC';
    const ev = await h.call('create_evidence', {
      target_source_id: sid,
      statement: 'Johann Rosenmeier baptised 3 March 1752',
      evidence_id: evId,
      attachment_ids: [at],
      _provenance: PROV,
      _batch_id: batch,
    });
    expect(ev.ok, JSON.stringify(ev.body)).toBe(true);
    const regions = await h.call('update_source_regions', {
      entity_id: sid,
      regions: [
        {
          id: 'REG-01JCCCCCCCCCCCCCCCCCCCCCCC',
          shape: { kind: 'rectangle', x: 0.1, y: 0.2, w: 0.3, h: 0.05 },
          attachment_id: at,
          page: 2,
          attachment: { kind: 'claim', evidence_id: evId },
          created: '2026-12-19T12:00:00.000Z',
          created_by: { kind: 'agent', ...PROV },
        },
      ],
      _provenance: PROV,
      _batch_id: batch,
    });
    expect(regions.ok, JSON.stringify(regions.body)).toBe(true);

    const res = await h.call('bulk_approve_staged_writes', { batch_id: batch, human_reasoning: 'register page read' });
    expect(res.body, JSON.stringify(res.body)).toMatchObject({ total: 4, succeeded: 4, failed: 0 });

    const src = (await h.call('get_entity', { id: sid })).body as { frontmatter?: Record<string, unknown> } & Record<string, unknown>;
    const fm = (src.frontmatter ?? (src as { data?: { frontmatter: Record<string, unknown> } }).data?.frontmatter) as Record<string, unknown>;
    expect(fm.attachments).toEqual([expect.objectContaining({ attachment_id: at })]);
    expect(fm.evidence).toEqual([expect.objectContaining({ id: evId, attachment_ids: [at] })]);
    expect(fm.regions).toEqual([expect.objectContaining({ attachment_id: at, page: 2 })]);
  });

  it('refuses an attachment the Source does not have', async () => {
    const sid = await approvedSource('Bürgerbuch');
    const stray = 'AT-01JDDDDDDDDDDDDDDDDDDDDDDD';
    const ev = await h.call('create_evidence', { target_source_id: sid, statement: 'x', attachment_ids: [stray], _provenance: PROV });
    expect(ev.ok).toBe(false);
    expect(String(ev.body.detail)).toMatch(/not attached to Source/);
    const reg = await h.call('update_source_regions', {
      entity_id: sid,
      regions: [{ id: 'REG-01JDDDDDDDDDDDDDDDDDDDDDDD', shape: { kind: 'rectangle', x: 0, y: 0, w: 0.5, h: 0.5 }, attachment_id: stray, created: '2026-12-19T12:00:00.000Z', created_by: { kind: 'human' } }],
      _provenance: PROV,
    });
    expect(reg.ok).toBe(false);
    expect(String(reg.body.detail)).toMatch(/not attached to Source/);
  });

  it('a page needs an attachment_id', async () => {
    const sid = await approvedSource('Bürgerbuch');
    const reg = await h.call('update_source_regions', {
      entity_id: sid,
      regions: [{ id: 'REG-01JDDDDDDDDDDDDDDDDDDDDDDD', shape: { kind: 'rectangle', x: 0, y: 0, w: 0.5, h: 0.5 }, page: 3, created: '2026-12-19T12:00:00.000Z', created_by: { kind: 'human' } }],
      _provenance: PROV,
    });
    expect(reg.ok).toBe(false);
    expect(String(reg.body.detail)).toMatch(/page needs attachment_id/);
  });
});
