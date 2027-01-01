import { mkdtemp, rm } from 'node:fs/promises';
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
} from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { enableBranches, type ServerContext } from '../context.js';
import { createAuthRuntime, SESSION_COOKIE } from '../auth/plugin.js';
import { resolveAuthMode } from '../auth/mode.js';
import { resolveHttpExposure } from '../transport/http-exposure.js';
import { McpHttpSettings } from '../settings/mcp-http-settings.js';
import { HTTP_PERMISSIONS } from '../auth/permissions.js';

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
  const as = async (u: string, method: 'GET' | 'POST' | 'PATCH', target: string, payload?: Body, branch?: string) => {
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
});
