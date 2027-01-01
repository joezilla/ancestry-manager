import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { git, newRequestId } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { HTTP_PERMISSIONS } from '../auth/permissions.js';
import { MCP_SERVER_INSTRUCTIONS } from '../mcp-text-format.js';

/** Story 29.8 — hypothesis branches: open, work, compare a person, promote or abandon (invented names only). */
type Body = Record<string, unknown>;
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-test-v1' };
const AGENT = { 'x-ai-model': 'claude-test', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'hypo-v1' };

describe('hypotheses (Story 29.8)', () => {
  let h: Harness;
  let app: FastifyInstance;
  const http = async (method: 'GET' | 'POST', url: string, payload?: Body, headers: Record<string, string> = UI) => {
    const r = await app.inject({ method, url, headers: { 'x-request-id': newRequestId(), ...headers }, ...(payload ? { payload } : {}) });
    return { status: r.statusCode, body: r.json() as Body };
  };
  const on = (branch: string) => ({ ...UI, 'x-rootline-branch': encodeURIComponent(branch) });
  const createPerson = async (name: string, headers: Record<string, string> = UI) => {
    const r = await http('POST', '/api/create_person', { display_name: name, direct_execute: true }, headers);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.person_id as string;
  };
  const rename = async (id: string, name: string, headers: Record<string, string>) => {
    const r = await http('POST', '/api/update_person_metadata', { entity_id: id, frontmatter: { display_name: name }, direct_execute: true }, headers);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body;
  };
  const open = async (title: string, extra: Body = {}) => {
    const r = await http('POST', '/api/branches', { title, kind: 'hypo', ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.name as string;
  };
  const listed = async () => (await http('GET', '/api/branches')).body.branches as Body[];

  beforeEach(async () => {
    h = await makeHarness();
    await git(h.ctx.dataRepoRoot, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'start']);
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('a person opens a hypothesis: hypo/<slug>, kind hypo in the list; names and kinds are checked', async () => {
    const made = await http('POST', '/api/branches', { title: 'Anna’s father is the Bremen Hartmut', purpose: 'The 1871 letter names him', kind: 'hypo' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ name: 'hypo/anna-s-father-is-the-bremen-hartmut', kind: 'hypo', status: 'opened', opened_by: 'owner' });
    expect((await listed()).find((b) => b.name === made.body.name)).toMatchObject({ kind: 'hypo', title: 'Anna’s father is the Bremen Hartmut', purpose: 'The 1871 letter names him', yours: true });
    // again: the same hypothesis
    expect((await http('POST', '/api/branches', { title: 'Anna’s father is the Bremen Hartmut', kind: 'hypo' })).status).toBe(200);
    // hypo/ names are for hypotheses; a hypothesis' name is under hypo/
    expect((await http('POST', '/api/branches', { name: 'hypo/x' })).body).toMatchObject({ code: 'invalid_branch' });
    expect((await http('POST', '/api/branches', { title: 'x', name: 'x', kind: 'hypo' })).body).toMatchObject({ code: 'invalid_branch' });
    // work needs accounts (local mode: invalid_kind, Story 29.9); ai is for agents
    expect((await http('POST', '/api/branches', { title: 'x', kind: 'work' })).body).toMatchObject({ code: 'invalid_kind' });
    expect((await http('POST', '/api/branches', { title: 'x', kind: 'ai' })).body).toMatchObject({ code: 'invalid_kind' });
    // an agent doesn't open hypotheses (D1)
    const agent = await http('POST', '/api/branches', { title: 'Try the Bremen line', kind: 'hypo' }, AGENT);
    expect(agent.status).toBe(403);
    expect(agent.body).toMatchObject({ code: 'not_your_branch' });
  });

  it('writes on a hypothesis stay there; a person compares side by side; promote merges it into main and closes it', async () => {
    const id = await createPerson('Hartmut Keller');
    const name = await open('Hartmut was born in Bremen');
    await rename(id, 'Hartmut Keller of Bremen', on(name));
    // an agent works on it (writes apply at once on a branch)
    const applied = await h.call('create_person', { display_name: 'Greta Keller', _provenance: PROV, branch: name });
    expect(applied.body, JSON.stringify(applied.body)).toMatchObject({ status: 'applied', branch: name });

    // compare a person: main → the hypothesis
    const diff = await http('GET', `/api/diff?id=${id}&from=main&to=${encodeURIComponent(name)}`);
    expect(diff.status, JSON.stringify(diff.body)).toBe(200);
    expect(diff.body.change).toMatchObject({ id, change: 'modified', fields: [expect.objectContaining({ path: '/display_name', before: 'Hartmut Keller', after: 'Hartmut Keller of Bremen' })] });
    const mcpDiff = await h.call('diff_entity', { id, from: 'main', to: name });
    expect(mcpDiff.body.change).toMatchObject({ change: 'modified' });
    // main untouched
    expect(((await http('GET', '/api/query?type=person')).body.rows as Body[]).map((r) => r.display_name)).toEqual(['Hartmut Keller']);

    // promote = the 29.6 merge, branch closed
    const plan = await http('GET', `/api/branches/merge-plan?name=${encodeURIComponent(name)}`);
    expect(plan.status, JSON.stringify(plan.body)).toBe(200);
    const merged = await http('POST', '/api/branches/merge', { name, all: 'approve', reasoning: 'The 1871 letter holds', tip: plan.body.tip, main: plan.body.main });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect(merged.body).toMatchObject({ status: 'merged', branch_deleted: true });
    expect(String(merged.body.merged_tag)).toMatch(/^merged\/hypo\/hartmut-was-born-in-bremen\//);
    expect((await listed()).map((b) => b.name)).toEqual(['main']);
    const msg = await git(h.ctx.dataRepoRoot, ['log', '-1', '--format=%B', 'main']);
    expect(msg).toContain(`merged_from: refs/heads/${name}@`);
    expect(msg).toContain('The 1871 letter holds');
    expect((await git(h.ctx.dataRepoRoot, ['rev-list', '--min-parents=2', 'main'])).trim()).toBe('');
  });

  it('abandon = discard with the reasoning in the tag; the discarded list shows it; a person compares against the abandoned tip', async () => {
    const id = await createPerson('Hartmut Keller');
    const name = await open('Hartmut died in Hamburg');
    await rename(id, 'Hartmut Keller of Hamburg', on(name));
    const d = await http('POST', '/api/branches/discard', { name, reasoning: 'The Hamburg burial is another Hartmut' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    const tag = d.body.discarded_tag as string;
    expect(tag).toMatch(/^discarded\/hypo\/hartmut-died-in-hamburg\//);
    const msg = await git(h.ctx.dataRepoRoot, ['tag', '-l', '--format=%(contents)', tag]);
    expect(msg).toContain('reasoning: |\n  The Hamburg burial is another Hartmut');
    expect(msg).toContain('branch_kind: hypo');

    await http('POST', '/api/branches', { name: 'dev' });
    await http('POST', '/api/branches/discard', { name: 'dev', reasoning: 'test' });
    const all = await http('GET', '/api/branches/discarded');
    expect(all.status).toBe(200);
    expect((all.body.discarded as Body[]).length).toBe(2);
    const hypos = await http('GET', '/api/branches/discarded?kind=hypo');
    expect(hypos.body.discarded).toEqual([expect.objectContaining({ tag, branch: name, title: 'Hartmut died in Hamburg', kind: 'hypo', reasoning: 'The Hamburg burial is another Hartmut', discarded_by: 'owner' })]);
    expect((await http('GET', '/api/branches/discarded?limit=1')).body.discarded).toHaveLength(1);
    expect((await http('GET', '/api/branches/discarded?kind=odd')).status).toBe(400);
    expect((await http('GET', '/api/branches/discarded?limit=0')).status).toBe(400);
    expect((await http('GET', '/api/branches/discarded?limit=201')).status).toBe(400);
    expect((await http('GET', '/api/branches/discarded?other=1')).status).toBe(400);

    const diff = await http('GET', `/api/diff?id=${id}&from=main&to=${encodeURIComponent(tag)}`);
    expect(diff.status, JSON.stringify(diff.body)).toBe(200);
    expect(diff.body.change).toMatchObject({ change: 'modified' });

    // Review 29.8 — one tag by name (a deep link); a name that is not a discarded tag is refused
    const one = await http('GET', `/api/branches/discarded?tag=${encodeURIComponent(tag)}`);
    expect(one.body.discarded).toEqual([expect.objectContaining({ tag, title: 'Hartmut died in Hamburg', promoted_before: null })]);
    expect((await http('GET', `/api/branches/discarded?tag=${encodeURIComponent(`${tag}x`)}`)).body.discarded).toEqual([]);
    expect((await http('GET', '/api/branches/discarded?tag=snap%2Fx')).status).toBe(400);
    expect((await http('GET', '/api/branches/discarded?branch=x')).status).toBe(400);
    // Review 29.8 — what the abandoned hypothesis changed, over HTTP (its page's list); MCP's get_branch_changes stays branches only
    const changes = await http('GET', `/api/branches/changes?name=${encodeURIComponent(tag)}`);
    expect(changes.status, JSON.stringify(changes.body)).toBe(200);
    expect((changes.body.changes as Body[]).map((c) => c.id)).toEqual([id]);
    const viaMcp = await h.call('get_branch_changes', { name: tag });
    expect(viaMcp.body).toMatchObject({ code: 'invalid_ref' });
  });

  it('review 29.8: a reasoning with control characters is refused; plain names under Hypo/ in any case and the bare hypo are refused', async () => {
    const name = await open('Greta came from Lübeck');
    const bad = await http('POST', '/api/branches/discard', { name, reasoning: 'bad\u0007reason' });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ code: 'invalid_reasoning' });
    expect((await listed()).some((b) => b.name === name)).toBe(true);
    expect((await http('POST', '/api/branches', { name: 'Hypo/x' })).body).toMatchObject({ code: 'invalid_branch' });
    expect((await http('POST', '/api/branches', { name: 'hypo' })).body).toMatchObject({ code: 'invalid_branch' });
  });

  it('the route is read-only and listed; the MCP instructions explain hypotheses', () => {
    expect(HTTP_PERMISSIONS['GET /api/branches/discarded']).toBe('read');
    expect(MCP_SERVER_INSTRUCTIONS).toContain('A hypothesis branch (hypo/<slug>, opened by the researcher to try one alternative)');
  });
});
