import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { git, newRequestId, stage, type Principal } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildMcpServer } from '../mcp.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { MCP_SERVER_INSTRUCTIONS } from '../mcp-text-format.js';
import { allowed, capabilityFor } from '../auth/permissions.js';

/** Story 29.6 — merge per record over HTTP and MCP (invented names only). */
type Body = Record<string, unknown>;
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-test-v1' };
const token = (scopes: Array<'read' | 'write' | 'approve'>, tokenName = 'Claude Desktop', tokenId = 'TK-1'): Principal => ({
  kind: 'token',
  tokenId,
  tokenName,
  scopes,
  userId: 'U-1',
  username: 'anna',
  role: 'editor',
  commitEmail: 'anna@example.invalid',
  displayName: 'Anna Test',
});

describe('merge a branch per record (Story 29.6)', () => {
  let h: Harness;
  let app: FastifyInstance;
  const registry = buildDefaultRegistry();
  const http = async (method: 'GET' | 'POST', url: string, payload?: Body, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method, url, headers: { ...UI, 'x-request-id': newRequestId(), ...headers }, ...(payload ? { payload } : {}) });
    return { status: r.statusCode, body: r.json() as Body };
  };
  const on = (branch: string) => ({ 'x-rootline-branch': encodeURIComponent(branch) });
  const createPerson = async (name: string, headers: Record<string, string> = {}) => {
    const r = await http('POST', '/api/create_person', { display_name: name, direct_execute: true }, headers);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.person_id as string;
  };
  const rename = async (id: string, name: string, headers: Record<string, string> = {}) => {
    const r = await http('POST', '/api/update_person_metadata', { entity_id: id, frontmatter: { display_name: name }, direct_execute: true }, headers);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // on main an update is staged (no direct route): approve it
    if (r.body.status === 'staged') {
      const ok = await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
      expect(ok.ok, JSON.stringify(ok.body)).toBe(true);
    }
  };
  const peopleOnMain = async () => ((await http('GET', '/api/query?type=person')).body.rows as Body[]).map((r) => r.display_name).sort();
  const tipOf = async (name: string) => (await git(h.ctx.dataRepoRoot, ['rev-parse', `refs/heads/${name}`])).trim();
  const branchNames = async () => ((await http('GET', '/api/branches')).body.branches as Body[]).map((b) => b.name);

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

  it('HTTP: dry run, merge with the tip, the merges list with names, undo one record', async () => {
    expect((await http('POST', '/api/branches', { name: 'dev' })).status).toBe(201);
    const id = await createPerson('Greta Lindqvist', on('dev'));
    const plan = await http('POST', '/api/branches/merge', { name: 'dev', dry_run: true });
    expect(plan.status, JSON.stringify(plan.body)).toBe(200);
    expect(plan.body).toMatchObject({ status: 'preview', counts: { total: 1, with_conflicts: 0, added: 1 } });
    expect(plan.body.entries).toEqual([expect.objectContaining({ id, type: 'person', name: 'Greta Lindqvist', change: 'added', conflicts: [] })]);
    expect((await http('POST', '/api/branches/merge', { name: 'dev', all: 'approve' })).body).toMatchObject({ code: 'reasoning_required' });

    const merged = await http('POST', '/api/branches/merge', { name: 'dev', all: 'approve', reasoning: 'New cousin, sourced', tip: plan.body.tip });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect(merged.body).toMatchObject({ status: 'merged', approved: [id], branch_deleted: true });
    expect(await peopleOnMain()).toEqual(['Greta Lindqvist']);
    expect(await branchNames()).toEqual(['main']);
    expect((await git(h.ctx.dataRepoRoot, ['rev-list', '--min-parents=2', 'main'])).trim()).toBe('');

    const list = await http('GET', '/api/branches/merges');
    expect(list.status).toBe(200);
    expect(list.body.merges).toEqual([expect.objectContaining({ branch: 'dev', commit: merged.body.merge_commit, decided_by: 'owner', reasoning: 'New cousin, sourced', names: { [id]: 'Greta Lindqvist' }, undone_ids: [] })]);

    const undo = await http('POST', '/api/branches/undo-merge', { commit: merged.body.merge_commit, id, reasoning: 'Wrong family' });
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    expect(await peopleOnMain()).toEqual([]);
    expect(((await http('GET', '/api/branches/merges')).body.merges as Body[])[0]).toMatchObject({ undone_ids: [id] });
  });

  it('HTTP: a conflict answers 409 merge_conflicts with the paths; a resolution settles it', async () => {
    const id = await createPerson('Ole Brandt');
    expect((await http('POST', '/api/branches', { name: 'dev' })).status).toBe(201);
    await rename(id, 'Ole Brandt (main)');
    await rename(id, 'Ole Brandt (dev)', on('dev'));
    const tip = await tipOf('dev');
    // all: "approve" covers only records without conflicts (AC3): the conflicted one is undecided
    const undecided = await http('POST', '/api/branches/merge', { name: 'dev', all: 'approve', reasoning: 'x', tip });
    expect(undecided.status, JSON.stringify(undecided.body)).toBe(400);
    expect(undecided.body).toMatchObject({ code: 'decisions_incomplete', ids: [id], conflicts: [{ id, paths: ['/display_name'] }] });
    const refused = await http('POST', '/api/branches/merge', { name: 'dev', reasoning: 'x', tip, decisions: [{ id, decision: 'approve' }] });
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body).toMatchObject({ code: 'merge_conflicts', conflicts: [{ id, paths: ['/display_name'] }] });
    const unknownPath = await http('POST', '/api/branches/merge', { name: 'dev', reasoning: 'x', tip, decisions: [{ id, decision: 'approve', resolutions: { '/display_name': 'branch', '/nickname': 'main' } }] });
    expect(unknownPath.status).toBe(400);
    expect(unknownPath.body).toMatchObject({ code: 'invalid_resolution', resolutions: [{ id, paths: ['/nickname'] }] });
    // no tip: refused (nothing reaches main unreviewed)
    expect((await http('POST', '/api/branches/merge', { name: 'dev', reasoning: 'x', decisions: [{ id, decision: 'reject' }] })).body).toMatchObject({ code: 'tip_required' });
    const ok = await http('POST', '/api/branches/merge', { name: 'dev', reasoning: 'dev has the baptism spelling', tip, decisions: [{ id, decision: 'approve', resolutions: { '/display_name': 'branch' } }] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await peopleOnMain()).toEqual(['Ole Brandt (dev)']);
  });

  it('HTTP: update from main brings main in with a two-parent commit on the branch', async () => {
    expect((await http('POST', '/api/branches', { name: 'dev' })).status).toBe(201);
    await createPerson('Ida Holm', on('dev'));
    await createPerson('Karl Holm');
    const up = await http('POST', '/api/branches/update', { name: 'dev' });
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body).toMatchObject({ status: 'updated' });
    const parents = (await git(h.ctx.dataRepoRoot, ['rev-list', '--parents', '-n', '1', 'refs/heads/dev'])).trim().split(' ');
    expect(parents).toHaveLength(3);
    const onDev = ((await http('GET', '/api/query?type=person', undefined, on('dev'))).body.rows as Body[]).map((r) => r.display_name).sort();
    expect(onDev).toEqual(['Ida Holm', 'Karl Holm']);
    expect(((await http('GET', '/api/branches')).body.branches as Body[]).find((b) => b.name === 'dev')).toMatchObject({ behind: 0 });
    expect((await http('POST', '/api/branches/update', { name: 'dev' })).body).toMatchObject({ status: 'up_to_date' });
  });

  it('review 35.9: an update pinned to its dry run refuses a moved main (same conflict path, new value) and a bad tip', async () => {
    const id = await createPerson('Ole Brandt');
    expect((await http('POST', '/api/branches', { name: 'dev' })).status).toBe(201);
    await rename(id, 'Ole Brandt (main)');
    await rename(id, 'Ole Brandt (dev)', on('dev'));
    const plan = await http('POST', '/api/branches/update', { name: 'dev', dry_run: true });
    expect(plan.body.entries).toEqual([expect.objectContaining({ id, conflicts: [expect.objectContaining({ path: '/display_name', main: 'Ole Brandt (main)' })] })]);
    // main changes the same field again: the path set is the same, the value is not
    await rename(id, 'Ole Brandt (main, later)');
    const stale = await http('POST', '/api/branches/update', { name: 'dev', resolutions: { [id]: { '/display_name': 'main' } }, tip: plan.body.tip, main: plan.body.main });
    expect(stale.status, JSON.stringify(stale.body)).toBe(409);
    expect(stale.body).toMatchObject({ code: 'main_moved' });
    expect((await http('POST', '/api/branches/update', { name: 'dev', tip: 'not-a-sha' })).status).toBe(400);
    const fresh = await http('POST', '/api/branches/update', { name: 'dev', dry_run: true });
    const ok = await http('POST', '/api/branches/update', { name: 'dev', resolutions: { [id]: { '/display_name': 'main' } }, tip: fresh.body.tip, main: fresh.body.main });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const onDev = ((await http('GET', '/api/query?type=person', undefined, on('dev'))).body.rows as Body[]).map((r) => r.display_name);
    expect(onDev).toEqual(['Ole Brandt (main, later)']);
  });

  it('MCP: merging needs approve; an agent updates its own branch; a retry answers the first result', async () => {
    const opened = await callAs(token(['read', 'write']), 'open_branch', { title: 'Holm letters', _provenance: PROV });
    expect(opened.ok, JSON.stringify(opened.body)).toBe(true);
    const name = opened.body.name as string;
    const made = await callAs(token(['read', 'write']), 'create_person', { display_name: 'Lene Holm', _provenance: PROV, branch: name });
    expect(made.body).toMatchObject({ status: 'applied' });

    const denied = await callAs(token(['read', 'write']), 'merge_branch', { name, dry_run: true, _provenance: PROV });
    expect(denied.ok).toBe(false);
    expect(denied.body.status).toBe(403);

    await createPerson('Karl Holm');
    const up = await callAs(token(['read', 'write']), 'update_branch_from_main', { name, _provenance: PROV });
    expect(up.ok, JSON.stringify(up.body)).toBe(true);
    expect(up.body).toMatchObject({ status: 'updated' });

    const wrongArg = await h.call('merge_branch', { name, branch: 'other', dry_run: true, _provenance: PROV });
    expect(wrongArg.ok).toBe(false);
    expect(wrongArg.body.code).toBe('invalid_branch');

    const rid = newRequestId();
    const args = { name, all: 'approve', reasoning: 'Lene is sourced', tip: await tipOf(name), _provenance: PROV, _request_id: rid };
    const first = await callAs(token(['read', 'write', 'approve']), 'merge_branch', args);
    expect(first.ok, JSON.stringify(first.body)).toBe(true);
    expect(first.body).toMatchObject({ status: 'merged', branch_deleted: true });
    const again = await callAs(token(['read', 'write', 'approve']), 'merge_branch', args);
    expect(again.body).toEqual(first.body);
    const msg = await git(h.ctx.dataRepoRoot, ['show', '-s', '--format=%B', first.body.merge_commit as string]);
    expect(msg).toContain('decided_by: Claude Desktop');
    expect(msg).toContain('provenance: agent');

    const listed = await h.call('list_merges', {});
    expect(listed.ok).toBe(true);
    expect((listed.body.merges as Body[])[0]).toMatchObject({ branch: name, decided_by: 'Claude Desktop' });
  });

  it('refusals: pending proposals 409, an open batch 409, a broken archive 422 with problems, another agent’s branch 403', async () => {
    // a proposal waiting on the branch (staged the 29.4 way)
    expect((await http('POST', '/api/branches', { name: 'old' })).status).toBe(201);
    const bc = await h.ctx.branches!.open('old');
    const op = registry.get('create_album')!;
    const rid = newRequestId();
    const payload = op.buildPayload(op.parseArgs({ title: 'Proposed earlier' }, rid), { ctx: h.ctx, requestId: rid, provenance: { kind: 'agent', ...PROV }, batchId: 'batch-old', principal: { kind: 'local' } });
    const staged = await stage({ dataRepoRoot: bc.root, index: bc.index, validator: h.ctx.validator, identity: h.ctx.identity!, args: { requestId: rid, batchId: 'batch-old', proposedBy: { kind: 'agent', ...PROV }, targetEntity: null, operation: 'create_album', payload } });
    expect(staged.ok).toBe(true);
    const pending = await http('POST', '/api/branches/merge', { name: 'old', all: 'approve', reasoning: 'x', tip: await tipOf('old') });
    expect(pending.status).toBe(409);
    expect(pending.body.code).toBe('branch_has_pending_proposals');
    // review 29.6 — an update from main refuses the same way
    const pendingUp = await http('POST', '/api/branches/update', { name: 'old' });
    expect(pendingUp.status, JSON.stringify(pendingUp.body)).toBe(409);
    expect(pendingUp.body.code).toBe('branch_has_pending_proposals');

    // an open batch on the branch
    expect((await http('POST', '/api/branches', { name: 'batchy' })).status).toBe(201);
    await createPerson('Nils Berg', on('batchy'));
    const batch = await h.call('start_batch', { description: 'x', _provenance: PROV, branch: 'batchy' });
    expect(batch.ok, JSON.stringify(batch.body)).toBe(true);
    const busy = await http('POST', '/api/branches/merge', { name: 'batchy', all: 'approve', reasoning: 'x', keep_branch: true, tip: await tipOf('batchy') });
    expect(busy.status).toBe(409);
    expect(busy.body.code).toBe('branch_busy');
    const busyUp = await http('POST', '/api/branches/update', { name: 'batchy' });
    expect(busyUp.status).toBe(409);
    expect(busyUp.body.code).toBe('branch_busy');

    // the branch deletes a person main still refers to
    const a = await createPerson('Anna Berg');
    const t = await createPerson('Tove Berg');
    const rel = await h.call('update_person_relations', { entity_id: t, action: 'add', kind: 'sibling', other_id: a, surety: 'high', _provenance: PROV });
    expect(rel.ok, JSON.stringify(rel.body)).toBe(true);
    const relOk = await h.call('approve_staged_write', { staged_request_id: rel.body.request_id, human_reasoning: 'ok' });
    expect(relOk.ok, JSON.stringify(relOk.body)).toBe(true);
    expect((await http('POST', '/api/branches', { name: 'cut' })).status).toBe(201);
    const bcut = await h.ctx.branches!.open('cut');
    await git(bcut.root, ['rm', '-q', '--', `people/${a}.md`]);
    await git(bcut.root, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'delete by hand']);
    const invalid = await http('POST', '/api/branches/merge', { name: 'cut', all: 'approve', reasoning: 'x', tip: await tipOf('cut') });
    expect(invalid.status, JSON.stringify(invalid.body)).toBe(422);
    expect(invalid.body).toMatchObject({ code: 'merge_invalid', problems: [expect.objectContaining({ code: 'dangling_ref', id: a })] });

    // another agent's ai/ branch: update needs approve
    const opened = await callAs(token(['read', 'write']), 'open_branch', { title: 'Berg letters', _provenance: PROV });
    const name = opened.body.name as string;
    const other = await callAs(token(['read', 'write'], 'Other Agent', 'TK-2'), 'update_branch_from_main', { name, _provenance: PROV });
    expect(other.ok).toBe(false);
    expect(other.body).toMatchObject({ status: 403, code: 'not_your_branch' });
    // the branch argument names the branch when name is left out
    const own = await callAs(token(['read', 'write']), 'update_branch_from_main', { branch: name, dry_run: true, _provenance: PROV });
    expect(own.ok, JSON.stringify(own.body)).toBe(true);
    expect(own.body).toMatchObject({ status: 'preview', branch: name });
  });

  it('Story 29.7: branches waiting for review are listed (HTTP and MCP) and an agent decides one record by record', async () => {
    const agent = token(['read', 'write', 'approve']);
    const shared = await createPerson('Anna Keller');
    const opened = await callAs(agent, 'open_branch', { title: 'Keller letters', _provenance: PROV });
    expect(opened.ok, JSON.stringify(opened.body)).toBe(true);
    const name = opened.body.name as string;
    const kept = await callAs(agent, 'create_person', { display_name: 'Emil Keller', _provenance: PROV, branch: name });
    const dropped = await callAs(agent, 'create_person', { display_name: 'Keller, unsure', _provenance: PROV, branch: name });
    expect(kept.body).toMatchObject({ status: 'applied' });
    const keptId = kept.body.person_id as string;
    const droppedId = dropped.body.person_id as string;
    // the same field changed on both sides: a conflict
    await rename(shared, 'Anna Keller (main)');
    const renamed = await callAs(agent, 'update_person_metadata', { entity_id: shared, frontmatter: { display_name: 'Anna Keller (letters)' }, _provenance: PROV, branch: name });
    expect(renamed.body, JSON.stringify(renamed.body)).toMatchObject({ status: 'applied' });

    // not listed before the review request
    expect((await http('GET', '/api/branches?review_requested=true')).body).toEqual({ branches: [] });
    const asked = await callAs(agent, 'request_branch_review', { name, summary: 'Three Keller records from the letters', _provenance: PROV });
    expect(asked.ok, JSON.stringify(asked.body)).toBe(true);

    const waiting = await http('GET', '/api/branches?review_requested=true');
    expect((waiting.body.branches as Body[]).map((b) => b.name)).toEqual([name]);
    expect((waiting.body.branches as Body[])[0]).toMatchObject({ title: 'Keller letters', review: { requested: true, summary: 'Three Keller records from the letters' } });
    // review 29.7 — main is never a review item: left out of a filtered answer
    expect((await http('GET', '/api/branches?review_requested=false')).body).toEqual({ branches: [] });
    expect((await http('GET', '/api/branches?review_requested=yes')).status).toBe(400);
    const listed = await callAs(agent, 'list_branches', { review_requested: true });
    expect(((listed.body.branches as Body[]) ?? []).map((b) => b.name)).toEqual([name]);
    // review 29.7 — a value that is not true or false is refused over MCP too, not ignored
    const wrongType = await callAs(agent, 'list_branches', { review_requested: 'true' });
    expect(wrongType.ok).toBe(false);
    expect(JSON.stringify(wrongType.body)).toContain('review_requested must be true or false');
    // review 29.7 — the plan alone, for every reader (GET, read)
    const readPlan = await http('GET', `/api/branches/merge-plan?name=${encodeURIComponent(name)}`);
    expect(readPlan.status, JSON.stringify(readPlan.body)).toBe(200);
    expect(readPlan.body).toMatchObject({ status: 'preview', counts: { total: 3, with_conflicts: 1 } });
    expect((await http('GET', '/api/branches/merge-plan?name=main')).status).toBe(400);
    expect((await http('GET', `/api/branches/merge-plan?name=${encodeURIComponent(name)}&all=approve`)).status).toBe(400);

    // the agent decides per record: approve with an edited value, approve, reject
    const plan = await callAs(agent, 'merge_branch', { name, dry_run: true, _provenance: PROV });
    expect(plan.ok, JSON.stringify(plan.body)).toBe(true);
    expect(plan.body.counts).toMatchObject({ total: 3, with_conflicts: 1 });
    const merged = await callAs(agent, 'merge_branch', {
      name,
      reasoning: 'Emil is in the letters; the unsure one is not',
      tip: plan.body.tip,
      main: plan.body.main,
      decisions: [
        { id: shared, decision: 'approve', resolutions: { '/display_name': { value: 'Anna Keller' } } },
        { id: keptId, decision: 'approve', reasoning: 'Named in the 1921 letter' },
        { id: droppedId, decision: 'reject', reasoning: 'No source' },
      ],
      _provenance: PROV,
    });
    expect(merged.ok, JSON.stringify(merged.body)).toBe(true);
    expect(merged.body).toMatchObject({ status: 'merged', rejected: [droppedId] });
    expect(await peopleOnMain()).toEqual(['Anna Keller', 'Emil Keller']);
    // merged and gone: nothing waits any more
    expect((await http('GET', '/api/branches?review_requested=true')).body).toEqual({ branches: [] });
  });

  it('review 29.7: a decision main took away since the dry run answers main_moved, not invalid_decision', async () => {
    expect((await http('POST', '/api/branches', { name: 'dev' })).status).toBe(201);
    const id = await createPerson('Ida Lund', on('dev'));
    const plan = await http('POST', '/api/branches/merge', { name: 'dev', dry_run: true });
    expect(plan.status).toBe(200);
    // main gets the same record by another merge (keep the branch): the reviewed plan's record is gone from the plan
    const first = await http('POST', '/api/branches/merge', { name: 'dev', all: 'approve', reasoning: 'first', keep_branch: true, tip: plan.body.tip, main: plan.body.main });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const again = await http('POST', '/api/branches/merge', { name: 'dev', reasoning: 'second', tip: plan.body.tip, main: plan.body.main, decisions: [{ id, decision: 'approve' }] });
    expect(again.status, JSON.stringify(again.body)).toBe(409);
    expect(again.body).toMatchObject({ code: 'main_moved', ids: [id] });
  });

  it('review 29.7: viewers read the merge plan but may not merge', () => {
    const viewer: Principal = { kind: 'user', userId: 'U-1', username: 'v', role: 'viewer', commitEmail: 'v@x.test', displayName: 'V' };
    expect(allowed(viewer, capabilityFor('GET', '/api/branches/merge-plan')!)).toBe(true);
    expect(allowed(viewer, capabilityFor('POST', '/api/branches/merge')!)).toBe(false);
  });

  it('a branch written to after its review request is no longer waiting', async () => {
    expect((await http('POST', '/api/branches', { name: 'dev' })).status).toBe(201);
    await createPerson('Mia Holm', on('dev'));
    expect((await http('POST', '/api/branches/review', { name: 'dev', summary: 'One person' })).status).toBe(200);
    expect(((await http('GET', '/api/branches?review_requested=true')).body.branches as Body[]).map((b) => b.name)).toEqual(['dev']);
    await createPerson('Jon Holm', on('dev'));
    expect((await http('GET', '/api/branches?review_requested=true')).body).toEqual({ branches: [] });
  });

  it('MCP instructions say where branch reviews appear (Story 29.7)', () => {
    expect(MCP_SERVER_INSTRUCTIONS).toContain("branches waiting for review appear in the researcher's review queue beside proposals, and list_branches with review_requested: true lists them");
  });

  it('MCP instructions say who merges and how (AC11)', () => {
    expect(MCP_SERVER_INSTRUCTIONS).toContain('The owner (or an agent that may approve) merges a branch into main record by record with merge_branch');
    expect(MCP_SERVER_INSTRUCTIONS).toContain("dry_run: true for the plan and its conflicts, then the dry run's tip");
    expect(MCP_SERVER_INSTRUCTIONS).toContain("update_branch_from_main brings main's newer changes into your branch");
    expect(MCP_SERVER_INSTRUCTIONS).toContain('list_merges lists the merges and undo_merge puts one back');
    expect(MCP_SERVER_INSTRUCTIONS).not.toContain('merge only when the researcher asks');
  });
});
