import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import type { FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  AuthStore,
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  git,
  gitInit,
  hashPassword,
  initializeDataRepo,
  issueToken,
  newRequestId,
  parseStagingFile,
} from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { enableBranches, type ServerContext } from '../context.js';
import { createAuthRuntime, SESSION_COOKIE } from '../auth/plugin.js';
import { resolveAuthMode } from '../auth/mode.js';
import { resolveHttpExposure } from '../transport/http-exposure.js';
import { McpHttpSettings } from '../settings/mcp-http-settings.js';
import { capabilityForTool, HTTP_PERMISSIONS } from '../auth/permissions.js';
import { HTTP_WRITE_POLICY, MCP_WRITE_POLICY } from '../auth/branch-write-policy.js';

/**
 * Story 29.9 — per-person workspaces (git-refs-spec §2, §6, §11): the owner
 * turns a workspace on for an editor; that editor's changes go to
 * work/<username>/main; only they and the owner change it; nothing of theirs
 * reaches main except through someone else's review. Invented names only.
 */

const ORIGIN = 'http://localhost:80';
const PW = 'workspace test phrase 1';
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-test-v1' };
const PROV = { model: 'claude-test', version: '1', prompt_template_id: 'ws-v1' };
type Body = Record<string, unknown>;

describe('workspaces (Story 29.9)', () => {
  let app: FastifyInstance;
  let repo: string;
  let store: AuthStore;
  let index: IndexDatabase;
  let url: string;
  const ids: Record<string, string> = {};
  const sessions: Record<string, { cookie: string; csrf: string }> = {};
  const clients: Client[] = [];

  const login = async (u: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN }, payload: { username: u, password: PW } });
    expect(r.statusCode, r.body).toBe(200);
    return { cookie: r.cookies.find((c) => c.name === SESSION_COOKIE)!.value, csrf: (r.json() as { csrf_token: string }).csrf_token };
  };
  const as = async (u: string, method: 'GET' | 'POST' | 'PATCH', target: string, payload?: Body, branch?: string, extra: Record<string, string> = {}) => {
    sessions[u] ??= await login(u);
    const s = sessions[u]!;
    const r = await app.inject({
      method,
      url: target,
      headers: {
        cookie: `${SESSION_COOKIE}=${s.cookie}`,
        origin: ORIGIN,
        'x-csrf-token': s.csrf,
        'x-request-id': newRequestId(),
        ...UI,
        ...(branch ? { 'x-rootline-branch': encodeURIComponent(branch) } : {}),
        ...extra,
      },
      ...(payload ? { payload } : {}),
    });
    return { status: r.statusCode, body: (r.body ? r.json() : {}) as Body };
  };
  const createPerson = (u: string, name: string, branch?: string) => as(u, 'POST', '/api/create_person', { display_name: name, direct_execute: true }, branch);
  const mcpAs = async (u: string, scopes: Array<'read' | 'write' | 'approve'>) => {
    const tok = issueToken(store, { userId: ids[u]!, name: `${u} MCP`, scopes, expiresDays: null });
    const client = new Client({ name: 'ws-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${tok.plain}` } } }));
    clients.push(client);
    return {
      token: tok.plain,
      call: async (name: string, args: Body) => {
        const res = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
        return { ok: !res.isError, body: JSON.parse(res.content[0]!.text) as Body };
      },
    };
  };
  const enableWorkspace = async (u: string) => {
    const r = await as('olive', 'PATCH', `/api/users/${ids[u]}`, { default_branch: `work/${u}/main` });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  };
  const branchExists = async (name: string) => (await git(repo, ['for-each-ref', `refs/heads/${name}`])).trim() !== '';
  const personOnMain = async (name: string) => (await git(repo, ['log', '--format=%s', 'main'])).includes(name) || (await git(repo, ['grep', '-l', name, 'main', '--']).catch(() => '')) !== '';

  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-ws-'));
    await initializeDataRepo(repo);
    await gitInit(repo);
    await git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'start']);
    index = await IndexDatabase.openInMemory();
    const validator = new SchemaValidator();
    await validator.init();
    const logger = pino({ level: 'silent' });
    const ctx: ServerContext = {
      dataRepoRoot: repo,
      index,
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      logger,
      identity: { name: 'Configured', email: 'configured@example.test' },
      port: 0,
      now: () => new Date().toISOString(),
    };
    enableBranches(ctx);
    store = AuthStore.openInMemory();
    for (const [u, role, dn] of [['olive', 'owner', 'Olive Keller'], ['anna', 'editor', 'Anna Keller'], ['eddie', 'editor', 'Eddie Brandt'], ['vera', 'viewer', 'Vera Lind']] as const) {
      ids[u] = store.createUser({ username: u, display_name: dn, role, commit_email: `${u}@example.test`, password_hash: await hashPassword(PW) }).id;
    }
    const rt = createAuthRuntime({ store, mode: resolveAuthMode({ ANCESTRY_AUTH: 'on' }), logger, setupCode: () => null });
    const exposure = resolveHttpExposure({ MCP_TRANSPORT: 'streamable-http' });
    const settings = await McpHttpSettings.load({ dataRepoRoot: repo, exposure, port: 0 });
    app = await buildApp({ ctx, registry: buildDefaultRegistry(), exposure, mcpSettings: settings, auth: rt });
    url = `${await app.listen({ port: 0, host: '127.0.0.1' })}/mcp`;
    for (const k of Object.keys(sessions)) delete sessions[k];
  });
  afterEach(async () => {
    for (const c of clients.splice(0)) await c.close().catch(() => undefined);
    await app.close();
    store.close();
    index.close();
    await rm(repo, { recursive: true, force: true });
  });

  it('the owner turns a workspace on and off for an editor only; the session and the users list say so; audited', async () => {
    expect((await as('olive', 'GET', '/api/users')).body.users).toEqual(expect.arrayContaining([expect.objectContaining({ username: 'anna', default_branch: null })]));
    await enableWorkspace('anna');
    expect((await as('anna', 'GET', '/api/auth/session')).body.user).toMatchObject({ username: 'anna', default_branch: 'work/anna/main' });
    expect((await as('eddie', 'GET', '/api/auth/session')).body.user).toMatchObject({ default_branch: null });
    // refusals: another name, not an editor, not text, not the owner's call
    expect((await as('olive', 'PATCH', `/api/users/${ids.anna}`, { default_branch: 'work/eddie/main' })).status).toBe(400);
    expect((await as('olive', 'PATCH', `/api/users/${ids.vera}`, { default_branch: 'work/vera/main' })).status).toBe(400);
    expect((await as('olive', 'PATCH', `/api/users/${ids.olive}`, { default_branch: 'work/olive/main' })).status).toBe(400);
    expect((await as('olive', 'PATCH', `/api/users/${ids.anna}`, { default_branch: true })).status).toBe(400);
    expect((await as('eddie', 'PATCH', `/api/users/${ids.anna}`, { default_branch: null })).status).toBe(403);
    // the session keeps working (no sign-out), and off is off
    expect((await as('olive', 'PATCH', `/api/users/${ids.anna}`, { default_branch: null })).body.user).toMatchObject({ default_branch: null });
    expect((await as('anna', 'GET', '/api/auth/session')).body.user).toMatchObject({ default_branch: null });
    const audit = (await as('olive', 'GET', '/api/audit?limit=200')).body.rows as Array<{ action: string }>;
    expect(audit.map((r) => r.action)).toEqual(expect.arrayContaining(['user.workspace_on', 'user.workspace_off']));
    expect(HTTP_PERMISSIONS['POST /api/branches/workspace']).toBe('write');
  });

  it('a workspace user opens their workspace, writes there; main is closed to their direct changes', async () => {
    expect((await as('anna', 'POST', '/api/branches/workspace', {})).body).toMatchObject({ code: 'no_workspace' });
    await enableWorkspace('anna');
    const opened = await as('anna', 'POST', '/api/branches/workspace', {});
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    expect(opened.body).toMatchObject({ name: 'work/anna/main', status: 'opened' });
    expect((await as('anna', 'POST', '/api/branches/workspace')).body).toMatchObject({ status: 'exists' });
    expect((await as('eddie', 'POST', '/api/branches/workspace', {})).status).toBe(404);
    const listed = (await as('anna', 'GET', '/api/branches')).body.branches as Body[];
    expect(listed.find((b) => b.name === 'work/anna/main')).toMatchObject({ kind: 'work', title: 'Anna Keller’s workspace', opened_by: 'anna', yours: true });
    expect(((await as('eddie', 'GET', '/api/branches')).body.branches as Body[]).find((b) => b.name === 'work/anna/main')).toMatchObject({ yours: false });

    // writes on the workspace apply there
    const w = await createPerson('anna', 'Greta Keller', 'work/anna/main');
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    expect(await personOnMain('Greta Keller')).toBe(false);
    // main: direct writes, approvals, to-dos and undos are refused
    const direct = await createPerson('anna', 'Hartmut Keller');
    expect(direct.status).toBe(403);
    expect(direct.body).toMatchObject({ code: 'workspace_only' });
    expect((await as('anna', 'POST', '/api/approve_staged_write', { staged_write_id: 'x' })).body).toMatchObject({ code: 'workspace_only' });
    expect((await as('anna', 'POST', '/api/todos', { subject_id: 'P-x', title: 'x' })).body).toMatchObject({ code: 'workspace_only' });
    expect((await as('anna', 'POST', '/api/branches/undo-merge', { commit: 'abcdef1', reasoning: 'x' })).body).toMatchObject({ code: 'workspace_only' });
    // branch routes about refs still work: she may open a hypothesis and write there
    const hypo = await as('anna', 'POST', '/api/branches', { title: 'Greta was born in Bremen', kind: 'hypo' });
    expect(hypo.status, JSON.stringify(hypo.body)).toBe(201);
    expect((await createPerson('anna', 'Greta of Bremen', hypo.body.name as string)).status).toBe(200);
    // …but she can't merge it (dry runs are fine)
    const plan = await as('anna', 'GET', `/api/branches/merge-plan?name=${encodeURIComponent(hypo.body.name as string)}`);
    expect(plan.status).toBe(200);
    const merge = await as('anna', 'POST', '/api/branches/merge', { name: hypo.body.name, all: 'approve', reasoning: 'holds', tip: plan.body.tip, main: plan.body.main });
    expect(merge.status).toBe(403);
    expect(merge.body).toMatchObject({ code: 'workspace_only' });
    // users without a workspace are unaffected
    expect((await createPerson('eddie', 'Eddie’s person')).status).toBe(200);
  });

  it('only that person and the owner change work/<user>/…; approve is not enough', async () => {
    await enableWorkspace('anna');
    await as('anna', 'POST', '/api/branches/workspace', {});
    const ws = 'work/anna/main';
    const e = await createPerson('eddie', 'Intruder', ws);
    expect(e.status).toBe(403);
    expect(e.body).toMatchObject({ code: 'not_your_branch' });
    expect((await as('eddie', 'POST', '/api/branches/discard', { name: ws, reasoning: 'x' })).body).toMatchObject({ code: 'not_your_branch' });
    expect((await as('eddie', 'POST', '/api/branches/review', { name: ws, summary: 'x' })).body).toMatchObject({ code: 'not_your_branch' });
    expect((await as('eddie', 'POST', '/api/branches/update', { name: ws })).body).toMatchObject({ code: 'not_your_branch' });
    expect((await as('vera', 'GET', '/api/branches')).status).toBe(200);
    // the owner may write there
    expect((await createPerson('olive', 'Olive’s note person', ws)).status).toBe(200);

    // MCP: anna's own token writes on her workspace; eddie's is refused; on main anna's token stages, but can't approve or add to-dos
    const anna = await mcpAs('anna', ['read', 'write', 'approve']);
    const applied = await anna.call('create_person', { display_name: 'Lotte Keller', _provenance: PROV, branch: ws });
    expect(applied.body, JSON.stringify(applied.body)).toMatchObject({ status: 'applied', branch: ws });
    const eddie = await mcpAs('eddie', ['read', 'write', 'approve']);
    const refused = await eddie.call('create_person', { display_name: 'Intruder', _provenance: PROV, branch: ws });
    expect(refused.ok).toBe(false);
    expect(refused.body).toMatchObject({ code: 'not_your_branch' });
    const staged = await anna.call('create_person', { display_name: 'Proposed Keller', _provenance: PROV });
    expect(staged.ok, JSON.stringify(staged.body)).toBe(true);
    expect(staged.body.status).not.toBe('applied');
    const approve = await anna.call('approve_staged_write', { staged_write_id: 'SW-x' });
    expect(approve.body).toMatchObject({ code: 'workspace_only' });
    const todo = await anna.call('add_todo', { subject_id: 'P-x', title: 'x' });
    expect(todo.body).toMatchObject({ code: 'workspace_only' });
    const merge = await anna.call('merge_branch', { name: ws, all: 'approve', reasoning: 'x', tip: 'abcdef1', _provenance: PROV });
    expect(merge.body).toMatchObject({ code: 'workspace_only' });
  });

  it('the owner reviews and merges a workspace; a fresh one starts from main afterwards; kind work for people', async () => {
    await enableWorkspace('anna');
    await as('anna', 'POST', '/api/branches/workspace', {});
    const ws = 'work/anna/main';
    expect((await createPerson('anna', 'Greta Keller', ws)).status).toBe(200);
    expect((await as('anna', 'POST', '/api/branches/review', { name: ws, summary: 'Greta added' })).status).toBe(200);
    expect(((await as('olive', 'GET', '/api/branches?review_requested=true')).body.branches as Body[]).map((b) => b.name)).toContain(ws);
    const plan = await as('olive', 'GET', `/api/branches/merge-plan?name=${encodeURIComponent(ws)}`);
    const merged = await as('olive', 'POST', '/api/branches/merge', { name: ws, all: 'approve', reasoning: 'Greta is well sourced', tip: plan.body.tip, main: plan.body.main });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect(await branchExists(ws)).toBe(false);
    expect(await git(repo, ['log', '-1', '--format=%B', 'main'])).toContain(`merged_from: refs/heads/${ws}@`);
    const again = await as('anna', 'POST', '/api/branches/workspace', {});
    expect(again.status).toBe(201);
    expect((await git(repo, ['rev-parse', `${ws}~1`])).trim()).toBe((await git(repo, ['rev-parse', 'main'])).trim());

    // kind work: own prefix, the owner any; plain names under work/ refused
    expect((await as('anna', 'POST', '/api/branches', { title: 'Letters', kind: 'work' })).body).toMatchObject({ name: 'work/anna/letters', kind: 'work' });
    expect((await as('anna', 'POST', '/api/branches', { title: 'x', name: 'work/eddie/x', kind: 'work' })).status).toBe(403);
    expect((await as('olive', 'POST', '/api/branches', { title: 'For Anna', name: 'work/anna/for-anna', kind: 'work' })).status).toBe(201);
    expect((await as('olive', 'POST', '/api/branches', { title: 'x', name: 'work/x' })).body).toMatchObject({ code: 'invalid_branch' });
    // anna can't merge her own work branch (someone else reviews), even with her workspace off
    await as('olive', 'PATCH', `/api/users/${ids.anna}`, { default_branch: null });
    const own = await as('anna', 'POST', '/api/branches/merge', { name: 'work/anna/letters', all: 'approve', reasoning: 'x', tip: 'abcdef1' });
    expect(own.status).toBe(403);
    expect(own.body).toMatchObject({ code: 'not_your_branch' });
    // and the discard of her own work branch is hers
    expect((await as('anna', 'POST', '/api/branches/discard', { name: 'work/anna/letters', reasoning: 'not needed' })).status).toBe(200);
  });

  it('review 29.9: only the owner merges a workspace; another approver gets not_your_branch (dry runs are fine)', async () => {
    await enableWorkspace('anna');
    await as('anna', 'POST', '/api/branches/workspace', {});
    const ws = 'work/anna/main';
    expect((await createPerson('anna', 'Greta Keller', ws)).status).toBe(200);
    const plan = await as('eddie', 'GET', `/api/branches/merge-plan?name=${encodeURIComponent(ws)}`);
    expect(plan.status).toBe(200);
    const merge = await as('eddie', 'POST', '/api/branches/merge', { name: ws, all: 'approve', reasoning: 'x', tip: plan.body.tip, main: plan.body.main });
    expect(merge.status).toBe(403);
    expect(merge.body).toMatchObject({ code: 'not_your_branch' });
    expect(await branchExists(ws)).toBe(true);
    const eddie = await mcpAs('eddie', ['read', 'write', 'approve']);
    const viaMcp = await eddie.call('merge_branch', { name: ws, all: 'approve', reasoning: 'x', tip: plan.body.tip as string, _provenance: PROV });
    expect(viaMcp.body).toMatchObject({ code: 'not_your_branch' });
    // the owner's own token may
    const olive = await mcpAs('olive', ['read', 'write', 'approve']);
    const ok = await olive.call('merge_branch', { name: ws, all: 'approve', reasoning: 'Greta is well sourced', tip: plan.body.tip as string, main: plan.body.main as string, _provenance: PROV });
    expect(ok.ok, JSON.stringify(ok.body)).toBe(true);
    expect(await branchExists(ws)).toBe(false);
  });

  it('review 29.9: another letter case or refs/heads/ is still her workspace', async () => {
    await enableWorkspace('anna');
    await as('anna', 'POST', '/api/branches/workspace', {});
    const eddie = await mcpAs('eddie', ['read', 'write', 'approve']);
    // The refusal is decided by the name before the branch is looked up, so it is the same on a
    // case-sensitive file system (where no branch has these spellings) and for a workspace that
    // doesn't exist under any spelling (`work/anna/none`): never a 404 first.
    for (const spelled of ['Work/anna/main', 'WORK/Anna/main', 'refs/heads/Work/anna/main', 'work/anna/none', 'Work/Anna/none']) {
      const w = await createPerson('eddie', 'Intruder', spelled);
      expect(w.status, spelled).toBe(403);
      expect(w.body).toMatchObject({ code: 'not_your_branch' });
      const viaMcp = await eddie.call('create_person', { display_name: 'Intruder', _provenance: PROV, branch: spelled });
      expect(viaMcp.body, spelled).toMatchObject({ code: 'not_your_branch' });
      expect((await as('eddie', 'POST', '/api/branches/discard', { name: spelled, reasoning: 'x' })).body, spelled).toMatchObject({ code: 'not_your_branch' });
      expect((await as('eddie', 'POST', '/api/branches/merge', { name: spelled, all: 'approve', reasoning: 'x', tip: 'abcdef1' })).body, spelled).toMatchObject({ code: 'not_your_branch' });
      expect((await eddie.call('discard_branch', { name: spelled, reasoning: 'x', _provenance: PROV })).body, spelled).toMatchObject({ code: 'not_your_branch' });
    }
    expect(await git(repo, ['grep', '-l', 'Intruder', 'work/anna/main', '--']).catch(() => '')).toBe('');
    // her own workspace, off or on, is never merged by her under another spelling
    await as('olive', 'PATCH', `/api/users/${ids.anna}`, { default_branch: null });
    expect((await as('anna', 'POST', '/api/branches/merge', { name: 'Work/anna/main', all: 'approve', reasoning: 'x', tip: 'abcdef1' })).body).toMatchObject({ code: 'not_your_branch' });
    // and a workspace is written in lower case
    expect((await as('anna', 'POST', '/api/branches', { title: 'x', name: 'Work/anna/x', kind: 'work' })).status).toBe(400);
    expect(await branchExists('work/anna/main')).toBe(true);
  });

  it('review 29.9: the workspace is opened by its person: a token or an agent over a session is refused', async () => {
    await enableWorkspace('anna');
    const tok = issueToken(store, { userId: ids.anna!, name: 'anna http', scopes: ['read', 'write'], expiresDays: null });
    const byToken = await app.inject({ method: 'POST', url: '/api/branches/workspace', headers: { authorization: `Bearer ${tok.plain}`, 'x-request-id': newRequestId() }, payload: {} });
    expect(byToken.statusCode, byToken.body).toBe(403);
    expect(byToken.json()).toMatchObject({ code: 'not_your_branch' });
    const agent = await as('anna', 'POST', '/api/branches/workspace', {}, undefined, { 'x-ai-model': 'claude-test', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'ws-v1' });
    expect(agent.status).toBe(403);
    expect(agent.body).toMatchObject({ code: 'not_your_branch' });
    expect(await branchExists('work/anna/main')).toBe(false);
  });

  it('review 29.9: a username git can’t use is refused at the route; MCP discard of someone else’s workspace is refused', async () => {
    const odd = store.createUser({ username: 'bob.lock', display_name: 'Bob Lock', role: 'editor', commit_email: 'bob@example.test', password_hash: await hashPassword(PW) }).id;
    expect((await as('olive', 'PATCH', `/api/users/${odd}`, { default_branch: 'work/bob.lock/main' })).status).toBe(400);
    await enableWorkspace('anna');
    await as('anna', 'POST', '/api/branches/workspace', {});
    const eddie = await mcpAs('eddie', ['read', 'write', 'approve']);
    const discard = await eddie.call('discard_branch', { name: 'work/anna/main', reasoning: 'x', _provenance: PROV });
    expect(discard.ok).toBe(false);
    expect(discard.body).toMatchObject({ code: 'not_your_branch' });
    expect(await branchExists('work/anna/main')).toBe(true);
  });

  it('review 29.9: on main a workspace user keeps their account and reads; every other capability is refused, MCP reject too', async () => {
    await enableWorkspace('anna');
    expect((await as('anna', 'GET', '/api/tokens')).status).toBe(200);
    expect((await as('anna', 'GET', '/api/branches')).status).toBe(200);
    expect((await as('anna', 'POST', '/api/reject_staged_write', { staged_write_id: 'x', reasoning: 'x' })).body).toMatchObject({ code: 'workspace_only' });
    const anna = await mcpAs('anna', ['read', 'write', 'approve']);
    expect((await anna.call('reject_staged_write', { staged_write_id: 'SW-x', reasoning: 'x' })).body).toMatchObject({ code: 'workspace_only' });
    expect((await anna.call('bulk_reject_staged_writes', { staged_write_ids: ['SW-x'], reasoning: 'x' })).body).toMatchObject({ code: 'workspace_only' });
  });

  it('review 29.9: a kept workspace that starts or stops acting with a role change is audited', async () => {
    await enableWorkspace('anna');
    const count = async (action: string) => ((await as('olive', 'GET', '/api/audit?limit=200')).body.rows as Array<{ action: string }>).filter((r) => r.action === action).length;
    expect(await count('user.workspace_off')).toBe(0);
    expect((await as('olive', 'PATCH', `/api/users/${ids.anna}`, { role: 'viewer' })).status).toBe(200);
    expect(await count('user.workspace_off')).toBe(1);
    expect((await as('olive', 'PATCH', `/api/users/${ids.anna}`, { role: 'editor' })).status).toBe(200);
    expect(await count('user.workspace_on')).toBe(2);
    expect((await as('anna', 'GET', '/api/auth/session')).body.user).toMatchObject({ default_branch: 'work/anna/main' });
  });

  it('review 29.9 (D8): a new account can’t take the username of a workspace still there', async () => {
    await enableWorkspace('eddie');
    await as('eddie', 'POST', '/api/branches/workspace', {});
    expect((await as('olive', 'POST', '/api/users/' + ids.eddie + '/reset_password')).status).toBe(200);
    const del = await app.inject({ method: 'DELETE', url: `/api/users/${ids.eddie}`, headers: { cookie: `${SESSION_COOKIE}=${sessions.olive!.cookie}`, origin: ORIGIN, 'x-csrf-token': sessions.olive!.csrf } });
    expect(del.statusCode, del.body).toBe(200);
    const again = await as('olive', 'POST', '/api/users', { username: 'eddie', display_name: 'Another Eddie', role: 'editor' });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'workspace_exists' });
    expect((await as('olive', 'POST', '/api/branches/discard', { name: 'work/eddie/main', reasoning: 'account deleted' })).status).toBe(200);
    expect((await as('olive', 'POST', '/api/users', { username: 'eddie', display_name: 'Another Eddie', role: 'editor' })).status).toBe(201);
  });

  // ---------------------------------------------------------------- Story 35.3
  const tokenFor = (u: string, name: string, scopes: Array<'read' | 'write' | 'approve'>) => issueToken(store, { userId: ids[u]!, name, scopes, expiresDays: null }).plain;
  const viaToken = async (plain: string, method: 'GET' | 'POST', target: string, payload?: Body, branch?: string, headers: Record<string, string> = { 'x-ai-model': PROV.model, 'x-ai-version': PROV.version, 'x-ai-prompt-template-id': PROV.prompt_template_id }) => {
    const r = await app.inject({
      method,
      url: target,
      headers: { authorization: `Bearer ${plain}`, 'x-request-id': newRequestId(), ...headers, ...(branch ? { 'x-rootline-branch': encodeURIComponent(branch) } : {}) },
      ...(payload ? { payload } : {}),
    });
    return { status: r.statusCode, body: (r.body ? r.json() : {}) as Body };
  };
  const stagedBy = async (requestId: string) => {
    const rel = (await git(repo, ['ls-files', 'staging'])).split('\n').find((l) => l.includes(requestId));
    expect(rel, 'staged file').toBeTruthy();
    return (parseStagingFile(await readFile(path.join(repo, rel!), 'utf8')).frontmatter as unknown as { proposed_by: Body }).proposed_by;
  };

  it('35.3: a workspace user’s writes with a staged form stage on main over HTTP as over MCP; direct changes stay refused', async () => {
    await enableWorkspace('anna');
    // session, no direct_execute: staged (was 403 workspace_only over HTTP)
    const staged = await as('anna', 'POST', '/api/create_person', { display_name: 'Proposed Keller' });
    expect(staged.status, JSON.stringify(staged.body)).toBe(200);
    expect(staged.body.status).toBe('staged');
    // session, direct_execute: still 403 workspace_only (the web re-reads the session on it)
    expect((await createPerson('anna', 'Direct Keller')).body).toMatchObject({ code: 'workspace_only' });
    // her tokens (write-only and with approve): a direct call is staged, as the same call over MCP
    for (const scopes of [['read', 'write'], ['read', 'write', 'approve']] as Array<Array<'read' | 'write' | 'approve'>>) {
      const t = tokenFor('anna', `anna ${scopes.join('+')}`, scopes);
      const r = await viaToken(t, 'POST', '/api/create_person', { display_name: `Token Keller ${scopes.length}`, direct_execute: true });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ status: 'staged', detail: expect.stringMatching(/workspace/) });
      // …and changes that have no staged form stay refused
      expect((await viaToken(t, 'POST', '/api/todos', { subject_id: 'P-x', title: 'x' })).body).toMatchObject({ code: 'workspace_only' });
    }
    expect((await git(repo, ['ls-files', 'people'])).trim()).toBe(''); // nothing applied on main
  });

  it('35.3: ai/ branches belong to their opener by id, for every route; look-alike token names share nothing', async () => {
    const eddieTok = tokenFor('eddie', 'Claude', ['read', 'write']);
    const annaTok = tokenFor('anna', 'Claude', ['read', 'write']);
    const opened = await viaToken(eddieTok, 'POST', '/api/branches', { title: 'Letters from Bremen' });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const ai = opened.body.name as string;
    expect(ai).toBe('ai/claude/letters-from-bremen');
    // the opener writes there (a registry write and a direct route)
    const lotte = await viaToken(eddieTok, 'POST', '/api/create_person', { display_name: 'Lotte Brandt' }, ai);
    expect(lotte.body).toMatchObject({ status: 'applied' });
    const P = lotte.body.person_id as string;
    const todo = await viaToken(eddieTok, 'POST', '/api/todos', { subject: P, title: 'Find the letters', kind: 'missing' }, ai);
    expect(todo.status, JSON.stringify(todo.body)).toBeLessThan(300);
    // another user's token with the same name: refused everywhere (registry write, to-do, saved view)
    const refusedWrite = await viaToken(annaTok, 'POST', '/api/create_person', { display_name: 'Intruder' }, ai);
    expect(refusedWrite.status).toBe(403);
    expect(refusedWrite.body).toMatchObject({ code: 'not_your_branch' });
    expect((await viaToken(annaTok, 'POST', '/api/todos', { subject: P, title: 'x', kind: 'missing' }, ai)).body).toMatchObject({ code: 'not_your_branch' });
    expect((await viaToken(annaTok, 'POST', '/api/saved_views', { title: 'x' }, ai)).body).toMatchObject({ code: 'not_your_branch' });
    expect((await viaToken(annaTok, 'POST', '/api/branches/discard', { name: ai, reasoning: 'x' })).body).toMatchObject({ code: 'not_your_branch' });
    // someone who may approve (and has no workspace) may; the owner too
    expect((await as('olive', 'POST', '/api/todos', { subject: P, title: 'Owner note', kind: 'missing' }, ai)).status).toBeLessThan(300);
    // a workspace user's approve is no override (review I-3): not on others' branches
    await enableWorkspace('anna');
    expect((await as('anna', 'POST', '/api/todos', { subject: P, title: 'x', kind: 'missing' }, ai)).body).toMatchObject({ code: 'not_your_branch' });
    expect((await as('anna', 'POST', '/api/branches/discard', { name: ai, reasoning: 'x' })).body).toMatchObject({ code: 'not_your_branch' });
    const plainBranch = await as('eddie', 'POST', '/api/branches', { name: 'eddies-notes' });
    expect(plainBranch.status, JSON.stringify(plainBranch.body)).toBe(201);
    expect((await as('anna', 'POST', '/api/branches/update', { name: 'eddies-notes' })).body).toMatchObject({ code: 'not_your_branch' });
    expect((await as('anna', 'POST', '/api/branches/review', { name: 'eddies-notes', summary: 'x' })).body).toMatchObject({ code: 'not_your_branch' });
    // …while eddie (approve, no workspace) still may act on anna's plain branch
    const annas = await as('anna', 'POST', '/api/branches', { name: 'annas-notes' });
    expect(annas.status).toBe(201);
    expect((await as('eddie', 'POST', '/api/branches/discard', { name: 'annas-notes', reasoning: 'done' })).status).toBe(200);
  });

  it('review 35.3: every ref route and tool refuses someone else’s ai/ branch (a workspace user’s token, approve is no override)', async () => {
    const eddieTok = tokenFor('eddie', 'Claude', ['read', 'write']);
    const opened = await viaToken(eddieTok, 'POST', '/api/branches', { title: 'Census 1900' });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const ai = opened.body.name as string;
    await enableWorkspace('anna');
    const annaTok = tokenFor('anna', 'Claude', ['read', 'write', 'approve']);
    const notRefused: string[] = [];
    for (const [key, entry] of Object.entries(HTTP_WRITE_POLICY)) {
      if (entry.scope !== 'ref' || HTTP_PERMISSIONS[key] === 'export') continue; // tokens don't export; her session below
      const [method, pattern] = key.split(' ') as [string, string];
      const r = await app.inject({
        method: method as 'POST',
        url: pattern.replace(/:[a-z_]+/g, 'X-1'),
        headers: { authorization: `Bearer ${annaTok}`, 'x-request-id': newRequestId(), 'x-ai-model': PROV.model, 'x-ai-version': PROV.version, 'x-ai-prompt-template-id': PROV.prompt_template_id, 'x-rootline-branch': encodeURIComponent(ai) },
        ...(method === 'DELETE' ? {} : { payload: {} }),
      });
      const body = (r.body ? r.json() : {}) as Body;
      if (r.statusCode !== 403 || body.code !== 'not_your_branch') notRefused.push(`${key}: ${r.statusCode} ${String(body.code ?? body.detail)}`);
    }
    expect(notRefused).toEqual([]);
    expect((await as('anna', 'POST', '/api/export_gedcom_7', {}, ai)).body).toMatchObject({ code: 'not_your_branch' });
    // over MCP, the same for every ref tool the token's capabilities reach
    const client = new Client({ name: 'ws-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${annaTok}` } } }));
    clients.push(client);
    const mcpNotRefused: string[] = [];
    for (const [tool, entry] of Object.entries(MCP_WRITE_POLICY)) {
      if (entry.scope !== 'ref' || !['write', 'approve'].includes(capabilityForTool(tool) ?? '')) continue;
      const res = (await client.callTool({ name: tool, arguments: { branch: ai, _provenance: PROV } })) as { content: Array<{ text: string }> };
      const body = JSON.parse(res.content[0]!.text) as Body;
      if (body.code !== 'not_your_branch') mcpNotRefused.push(`${tool}: ${String(body.code ?? body.detail)}`);
    }
    expect(mcpNotRefused).toEqual([]);
  });

  it('review 35.3: over HTTP a workspace user’s uploads and batches on main stay refused (29.9), as before', async () => {
    await enableWorkspace('anna');
    expect((await as('anna', 'POST', '/api/start_batch', { title: 'x' })).body).toMatchObject({ code: 'workspace_only' });
    expect((await as('anna', 'POST', '/api/end_batch', { batch_id: 'x' })).body).toMatchObject({ code: 'workspace_only' });
    expect((await as('anna', 'POST', '/api/upload_attachment', { filename: 'a.txt', content_base64: 'eA==' })).body).toMatchObject({ code: 'workspace_only' });
    // on her workspace they are hers
    expect((await as('anna', 'POST', '/api/start_batch', { title: 'x' }, 'work/anna/main')).body).not.toMatchObject({ code: 'workspace_only' });
  });

  it('35.3: a token’s proposals, branch writes and ref changes are the token’s, also with the human-ui shim or no AI headers', async () => {
    const t = tokenFor('eddie', 'helper', ['read', 'write']);
    const shim = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'web' };
    const TOKEN_PROV = { kind: 'agent', model: 'personal-token', version: '1', prompt_template_id: 'personal-token-v1', user: 'eddie' };
    const staged = await viaToken(t, 'POST', '/api/create_person', { display_name: 'Shim Brandt' }, undefined, shim);
    expect(staged.body.status).toBe('staged');
    expect(await stagedBy(staged.body.request_id as string)).toEqual(TOKEN_PROV);
    // MCP: the shim in _provenance is the token too
    const mcp = await mcpAs('eddie', ['read', 'write']);
    const viaMcp = await mcp.call('create_person', { display_name: 'Mcp Shim Brandt', _provenance: { model: 'human-ui', version: '1', prompt_template_id: 'web' } });
    expect(await stagedBy(viaMcp.body.request_id as string)).toEqual(TOKEN_PROV);
    // a snapshot and a branch by a token without AI headers are recorded as an agent, not a person
    const snap = await viaToken(t, 'POST', '/api/snapshots', { title: 'Before the letters', reasoning: 'x' }, undefined, {});
    expect(snap.status, JSON.stringify(snap.body)).toBe(201);
    expect(((await as('olive', 'GET', '/api/snapshots')).body.snapshots as Body[]).find((x) => x.title === 'Before the letters')).toMatchObject({ provenance_kind: 'agent' });
    const br = await viaToken(t, 'POST', '/api/branches', { title: 'No headers' }, undefined, {});
    expect(br.status, JSON.stringify(br.body)).toBe(201);
    const open = await git(repo, ['log', '-1', '--format=%B', `refs/heads/${br.body.name as string}`]);
    expect(open).toContain('model: personal-token');
    expect(open).not.toContain('provenance: human');
  });

});

describe('workspaces in local mode (Story 29.9)', () => {
  let app: FastifyInstance;
  let repo: string;
  let index: IndexDatabase;

  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-ws-local-'));
    await initializeDataRepo(repo);
    await gitInit(repo);
    await git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'start']);
    index = await IndexDatabase.openInMemory();
    const validator = new SchemaValidator();
    await validator.init();
    const ctx: ServerContext = {
      dataRepoRoot: repo,
      index,
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      logger: pino({ level: 'silent' }),
      identity: { name: 'Configured', email: 'configured@example.test' },
      port: 0,
      now: () => new Date().toISOString(),
    };
    enableBranches(ctx);
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    index.close();
    await rm(repo, { recursive: true, force: true });
  });

  it('has no workspaces: POST /api/branches/workspace is 404 no_workspace, kind work is 400 invalid_kind', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/branches/workspace', headers: { ...UI, 'x-request-id': newRequestId() }, payload: {} });
    expect(r.statusCode, r.body).toBe(404);
    expect(r.json()).toMatchObject({ code: 'no_workspace' });
    const k = await app.inject({ method: 'POST', url: '/api/branches', headers: { ...UI, 'x-request-id': newRequestId() }, payload: { title: 'Letters', kind: 'work' } });
    expect(k.statusCode, k.body).toBe(400);
    expect(k.json()).toMatchObject({ code: 'invalid_kind' });
  });
});
