import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { git, newRequestId, stage, type BranchError, type Principal } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildMcpServer } from '../mcp.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { MCP_SERVER_INSTRUCTIONS } from '../mcp-text-format.js';
import { runAs } from '../auth/acting.js';
import { assertNoPendingProposals, executeOpenBranch } from './branches.js';

/** Story 29.5 (git-refs-spec §4, §6, §11, §13) — an agent works on its own branch. */
type Body = Record<string, unknown>;
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-test-v1' };
const AGENT_HEADERS = { 'x-ai-model': PROV.model, 'x-ai-version': PROV.version, 'x-ai-prompt-template-id': PROV.prompt_template_id };
const token = (scopes: Array<'read' | 'write' | 'approve'>, tokenName = 'Claude Desktop'): Principal => ({
  kind: 'token',
  tokenId: 'TK-1',
  tokenName,
  scopes,
  userId: 'U-1',
  username: 'anna',
  role: 'editor',
  commitEmail: 'anna@example.invalid',
  displayName: 'Anna Test',
});

describe('AI works on a branch (Story 29.5)', () => {
  let h: Harness;
  let app: FastifyInstance;
  const registry = buildDefaultRegistry();
  const http = async (method: 'GET' | 'POST', url: string, payload?: Body, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
    return { status: r.statusCode, body: r.json() as Body };
  };
  const on = (branch: string) => ({ 'x-rootline-branch': encodeURIComponent(branch) });
  const branchOf = async (name: string) => ((await http('GET', '/api/branches')).body.branches as Body[]).find((b) => b.name === name);
  const people = async (headers: Record<string, string> = {}) => ((await http('GET', '/api/query?type=person', undefined, headers)).body.rows as Body[]).length;

  /** One MCP tool call as `principal` (the harness client is `local`). */
  const callAs = async (principal: Principal, name: string, args: Body): Promise<{ ok: boolean; body: Body }> => {
    const server = await buildMcpServer({ ctx: h.ctx, registry });
    const [serverT, clientT] = InMemoryTransport.createLinkedPair();
    await server.connect(serverT);
    await clientT.start();
    try {
      const res = await new Promise<{ content: Array<{ text: string }>; isError?: boolean }>((resolve, reject) => {
        clientT.onmessage = (m) => {
          const msg = m as { id?: number; result?: unknown; error?: unknown };
          if (msg.id !== 7) return;
          if (msg.error) reject(new Error(JSON.stringify(msg.error)));
          else resolve(msg.result as { content: Array<{ text: string }>; isError?: boolean });
        };
        void clientT.send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }, { authInfo: { token: 't', clientId: 'c', scopes: [], extra: { principal } } });
      });
      return { ok: !res.isError, body: JSON.parse(res.content[0]!.text) as Body };
    } finally {
      await server.close();
    }
  };

  beforeEach(async () => {
    h = await makeHarness();
    await git(h.ctx.dataRepoRoot, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'start']);
    app = await buildApp({ ctx: h.ctx, registry });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('open_branch names the branch ai/<principal>/<slug> with the open commit; an agent cannot pick a name or kind', async () => {
    const opened = await h.call('open_branch', { title: 'Smith letters import', purpose: 'The 1890s letters', _provenance: PROV });
    expect(opened.ok, JSON.stringify(opened.body)).toBe(true);
    expect(opened.body).toMatchObject({ name: 'ai/owner/smith-letters-import', kind: 'ai', opened_by: 'owner', status: 'opened' });
    const msg = await git(h.ctx.dataRepoRoot, ['log', '-1', '--format=%B', 'refs/heads/ai/owner/smith-letters-import']);
    expect(msg).toContain('branch(open): Smith letters import');
    expect(msg).toContain('provenance:\n  kind: agent\n  model: claude-test');

    // A token acts as its token name.
    const asToken = await callAs(token(['read', 'write']), 'open_branch', { title: 'Müller line', _provenance: PROV });
    expect(asToken.body).toMatchObject({ name: 'ai/claude-desktop/muller-line', opened_by: 'Claude Desktop' });
    // No name, no other kind, for an agent.
    const named = await h.call('open_branch', { title: 'x', name: 'dev', _provenance: PROV });
    expect(named.ok).toBe(false);
    const viaHttp = await runAs(token(['read', 'write']), () => executeOpenBranch(h.ctx, newRequestId(), { title: 'y', kind: 'plain' }, { kind: 'agent', ...PROV }, { agent: true }));
    expect(viaHttp).toMatchObject({ status: 403, code: 'not_your_branch' });
    const asName = await runAs(token(['read', 'write']), () => executeOpenBranch(h.ctx, newRequestId(), { name: 'dev' }, { kind: 'agent', ...PROV }, { agent: true }));
    expect(asName).toMatchObject({ status: 403, code: 'not_your_branch' });
    // Same title again: the same branch.
    expect((await h.call('open_branch', { title: 'Smith letters import', _provenance: PROV })).body).toMatchObject({ status: 'exists', name: 'ai/owner/smith-letters-import' });
    // list_branches carries what the open commit says.
    const listed = ((await h.call('list_branches', {})).body.branches as Body[]).find((b) => b.name === 'ai/owner/smith-letters-import');
    expect(listed).toMatchObject({ title: 'Smith letters import', purpose: 'The 1890s letters', kind: 'ai', opened_by: 'owner', ahead: 0, review: null, pending_proposals: 0 });
  });

  it('writes on a branch apply at once with full provenance; nothing is staged; main is untouched', async () => {
    const name = String((await h.call('open_branch', { title: 'Import', _provenance: PROV })).body.name);
    const mainHead = (await git(h.ctx.dataRepoRoot, ['rev-parse', 'main'])).trim();
    const w = await h.call('create_person', { display_name: 'Brandt, Karl', _provenance: PROV, branch: name });
    expect(w.body).toMatchObject({ status: 'applied', branch: name });
    expect(String(w.body.person_id)).toMatch(/^P-/);
    expect(await people(on(name))).toBe(1);
    expect(await people()).toBe(0);
    expect(((await h.call('list_staged_writes', { status: 'proposed', branch: name })).body.rows as unknown[]).length).toBe(0);
    expect((await git(h.ctx.dataRepoRoot, ['rev-parse', 'main'])).trim()).toBe(mainHead);
    const msg = await git(h.ctx.dataRepoRoot, ['log', '-1', '--format=%B', `refs/heads/${name}`]);
    expect(msg).toContain(`create_person: ${String(w.body.person_id)}`);
    expect(msg).toContain(`provenance: agent:${PROV.model}@${PROV.version}/${PROV.prompt_template_id}`);
    expect(msg).toContain(`request_id: ${String(w.body.request_id)}`);
    expect(await branchOf(name)).toMatchObject({ ahead: 1 });
  });

  it('HTTP writes on a branch apply too: an agent token’s as the agent, the web’s human-ui shim as the person', async () => {
    const name = String((await h.call('open_branch', { title: 'Http', _provenance: PROV })).body.name);
    const agent = await http('POST', '/api/create_source', { title: 'Letter, 1912', source_type: 'letter' }, { ...AGENT_HEADERS, ...on(name) });
    expect(agent.status, JSON.stringify(agent.body)).toBe(200);
    expect(agent.body).toMatchObject({ status: 'applied', branch: name });
    expect(await git(h.ctx.dataRepoRoot, ['log', '-1', '--format=%B', `refs/heads/${name}`])).toContain('provenance: agent:claude-test@');
    const web = await http('POST', '/api/create_source', { title: 'Card, 1920', source_type: 'letter' }, { ...UI, ...on(name) });
    expect(web.body).toMatchObject({ status: 'applied' });
    expect(await git(h.ctx.dataRepoRoot, ['log', '-1', '--format=%B', `refs/heads/${name}`])).toContain('provenance: human');
    // On main the same call still stages (routing rule, spec §4).
    expect((await http('POST', '/api/create_source', { title: 'Main', source_type: 'letter' }, AGENT_HEADERS)).body).toMatchObject({ status: 'staged' });
  });

  it('start_batch { branch } groups applied writes on the branch and keeps it open until end_batch', async () => {
    const name = String((await h.call('open_branch', { title: 'Batch', _provenance: PROV })).body.name);
    const started = await h.call('start_batch', { description: 'import', _provenance: PROV, branch: name });
    const batch = String(started.body.batch_id);
    for (const n of ['A, Anna', 'B, Bert']) {
      expect((await h.call('create_person', { display_name: n, _provenance: PROV, _batch_id: batch, branch: name })).body).toMatchObject({ status: 'applied' });
    }
    expect((await h.ctx.branches!.close(name))).toBe('busy'); // pinned by the open batch
    const ended = await h.call('end_batch', { batch_id: batch, _provenance: PROV, branch: name });
    expect(ended.body).toMatchObject({ total_writes: 2 });
    expect(await people(on(name))).toBe(2);
    const bc = h.ctx.branches!.get(name)!;
    expect((await git(bc.root, ['status', '--porcelain'])).trim()).toBe('');
    expect(await git(h.ctx.dataRepoRoot, ['log', '-1', '--format=%B', `refs/heads/${name}`])).toContain(`batch_id: ${batch}`);
  });

  it('retries: the same request id and arguments answer the first result; other arguments or another branch are 409 request_id_reused', async () => {
    const name = String((await h.call('open_branch', { title: 'Retry', _provenance: PROV })).body.name);
    const rid = newRequestId();
    const first = await h.call('create_person', { display_name: 'C, Carl', _provenance: PROV, _request_id: rid, branch: name });
    const again = await h.call('create_person', { display_name: 'C, Carl', _provenance: PROV, _request_id: rid, branch: name });
    expect(again.body).toEqual(first.body);
    expect(await people(on(name))).toBe(1);
    const other = await h.call('create_person', { display_name: 'D, Dora', _provenance: PROV, _request_id: rid, branch: name });
    expect(other.body).toMatchObject({ status: 409, code: 'request_id_reused' });
    const onMain = await h.call('create_person', { display_name: 'C, Carl', _provenance: PROV, _request_id: rid });
    expect(onMain.body).toMatchObject({ status: 409, code: 'request_id_reused' });
    // And the other way round: an id used on main is refused on a branch (HTTP too).
    const mainId = newRequestId();
    await h.call('create_person', { display_name: 'E, Emil', _provenance: PROV, _request_id: mainId });
    expect((await h.call('create_person', { display_name: 'E, Emil', _provenance: PROV, _request_id: mainId, branch: name })).body).toMatchObject({ code: 'request_id_reused' });
    const r = await app.inject({ method: 'POST', url: '/api/create_person', headers: { ...AGENT_HEADERS, ...on(name), 'x-request-id': mainId }, payload: { display_name: 'E, Emil' } });
    if (r.statusCode === 409) expect(r.json()).toMatchObject({ code: 'request_id_reused' });
    // The ledger row of the branch write lives in main's index with the branch.
    const row = h.ctx.main!.index.db.prepare('SELECT branch FROM processed_requests WHERE request_id = ?').get(rid) as { branch: string };
    expect(row.branch).toBe(name);
  });

  it('request_branch_review marks the branch until the next write; discard is for your own branch unless you may approve', async () => {
    const name = String((await h.call('open_branch', { title: 'Review me', _provenance: PROV })).body.name);
    await h.call('create_person', { display_name: 'F, Frida', _provenance: PROV, branch: name });
    const asked = await h.call('request_branch_review', { summary: 'One person\nfrom a letter', _provenance: PROV, branch: name });
    expect(asked.body).toMatchObject({ name });
    expect((await branchOf(name))?.review).toMatchObject({ requested: true, summary: 'One person\nfrom a letter', by: 'owner' });
    expect(await branchOf(name)).toMatchObject({ ahead: 1 });
    await h.call('create_person', { display_name: 'G, Gerd', _provenance: PROV, branch: name });
    expect((await branchOf(name))?.review).toMatchObject({ requested: false });
    expect((await h.call('request_branch_review', { summary: 'x', _provenance: PROV })).body).toMatchObject({ code: 'invalid_branch' });

    // A write-only token: its own branch yes, the owner's no.
    const mine = String((await callAs(token(['read', 'write']), 'open_branch', { title: 'Mine', _provenance: PROV })).body.name);
    await http('POST', '/api/branches', { name: 'dev' });
    const refused = await callAs(token(['read', 'write']), 'discard_branch', { name: 'dev', reasoning: 'not mine', _provenance: PROV });
    expect(refused.body).toMatchObject({ status: 403, code: 'not_your_branch' });
    const reviewRefused = await callAs(token(['read', 'write']), 'request_branch_review', { name: 'dev', summary: 'x', _provenance: PROV });
    expect(reviewRefused.body).toMatchObject({ code: 'not_your_branch' });
    expect((await callAs(token(['read', 'write']), 'request_branch_review', { summary: 'done', _provenance: PROV, branch: mine })).ok).toBe(true);
    const own = await callAs(token(['read', 'write']), 'discard_branch', { name: mine, reasoning: 'a test run', _provenance: PROV });
    expect(own.body).toMatchObject({ discarded_tag: expect.stringMatching(/^discarded\/ai\/claude-desktop\/mine\//) });
    // With approve, anyone's.
    expect((await callAs(token(['read', 'write', 'approve']), 'discard_branch', { name: 'dev', reasoning: 'cleanup', _provenance: PROV })).ok).toBe(true);
  });

  it('proposals made on a branch before 29.5 stay decidable, and block a merge until decided', async () => {
    await http('POST', '/api/branches', { name: 'old' });
    const bc = await h.ctx.branches!.open('old');
    // A proposal staged on the branch the 29.4 way (core stage in the branch's checkout).
    const op = registry.get('create_album')!;
    const rid = newRequestId();
    const parsed = op.parseArgs({ title: 'Proposed earlier' }, rid);
    const payload = op.buildPayload(parsed, { ctx: h.ctx, requestId: rid, provenance: { kind: 'agent', ...PROV }, batchId: 'batch-old', principal: { kind: 'local' } });
    const staged = await stage({ dataRepoRoot: bc.root, index: bc.index, validator: h.ctx.validator, identity: h.ctx.identity!, args: { requestId: rid, batchId: 'batch-old', proposedBy: { kind: 'agent', ...PROV }, targetEntity: null, operation: 'create_album', payload } });
    expect(staged.ok, JSON.stringify(staged.errors)).toBe(true);
    expect(await branchOf('old')).toMatchObject({ pending_proposals: 1 });
    await expect(assertNoPendingProposals(h.ctx, 'old')).rejects.toMatchObject({ status: 409, code: 'branch_has_pending_proposals' } satisfies Partial<BranchError>);
    const approved = await h.call('approve_staged_write', { staged_request_id: rid, human_reasoning: 'fine', branch: 'old' });
    expect(approved.ok, JSON.stringify(approved.body)).toBe(true);
    expect(await branchOf('old')).toMatchObject({ pending_proposals: 0 });
    await expect(assertNoPendingProposals(h.ctx, 'old')).resolves.toBeUndefined();
  });

  it('the MCP instructions say when to open a branch (spec §4)', () => {
    expect(MCP_SERVER_INSTRUCTIONS).toContain(
      'For bulk or coherent work (an import, a family line, more than about 20 writes), open a branch first (`open_branch`), pass `branch` on every call, and call `request_branch_review` when done.',
    );
    expect(MCP_SERVER_INSTRUCTIONS).not.toContain('staged on that branch');
  });
});
