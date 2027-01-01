import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { git, rebuildIndex } from '@ancestry-manager/core';
import { buildApp, isMainOnlyRoute } from '../app.js';
import { READ_CAPABILITIES } from '../auth/branch-write-policy.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { allowed, capabilityFor, capabilityForTool, HTTP_PERMISSIONS, MCP_PERMISSIONS } from '../auth/permissions.js';
import { MAIN_ONLY_TOOLS, mcpToolGate } from '../mcp-tools/register.js';
import type { Principal } from '@ancestry-manager/core';

/** Story 29.2 — snapshots over HTTP and MCP; viewing one is read-only. Invented names only. */
const G = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const P2 = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';

const person = (id: string, name: string) =>
  `---\nid: ${id}\ntype: person\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\ndisplay_name: ${name}\n---\n\nNotes.\n`;

type Body = Record<string, unknown>;

describe('snapshots: routes and tools', () => {
  let h: Harness;
  let app: FastifyInstance;
  let root: string;
  const req = async (method: 'GET' | 'POST' | 'DELETE' | 'PUT' | 'PATCH', url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
    let json: Body = {};
    try {
      json = r.json() as Body;
    } catch {
      /* not JSON */
    }
    return { status: r.statusCode, body: json };
  };
  const commitPerson = async (id: string, name: string) => {
    await mkdir(path.join(root, 'people'), { recursive: true });
    await writeFile(path.join(root, 'people', `${id}.md`), person(id, name));
    await git(root, ['add', '-A']);
    await git(root, [...G, 'commit', '-q', '-m', `person ${name}`]);
    await rebuildIndex(h.ctx.index, root);
  };

  const listNames = async () => ((await req('GET', '/api/snapshots')).body.snapshots as Body[]).map((x) => x.slug as string);

  beforeEach(async () => {
    h = await makeHarness();
    root = h.ctx.dataRepoRoot;
    await commitPerson(P1, 'Brandt, Anna');
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('takes, lists and repeats a snapshot over HTTP; the tagger is the acting identity', async () => {
    const made = await req('POST', '/api/snapshots', { title: 'Vor den DNA-Ergebnissen', reasoning: 'Bevor der Test kommt.' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ slug: 'vor-den-dna-ergebnissen', name: 'snap/vor-den-dna-ergebnissen', status: 'created', created_by: 'owner', provenance_kind: 'human' });
    expect((await git(root, ['tag', '-l', '--format=%(taggername)', 'snap/vor-den-dna-ergebnissen'])).trim()).toBe('Test User');
    const again = await req('POST', '/api/snapshots', { title: 'Vor den DNA-Ergebnissen', reasoning: 'Noch einmal.' });
    expect(again.status).toBe(200);
    expect(again.body.status).toBe('exists');
    const list = await req('GET', '/api/snapshots');
    expect(list.body.snapshots).toEqual([expect.objectContaining({ slug: 'vor-den-dna-ergebnissen', title: 'Vor den DNA-Ergebnissen', reasoning: 'Bevor der Test kommt.', open: false })]);
  });

  it('refuses bad input with codes', async () => {
    expect((await req('POST', '/api/snapshots', { title: '!!!', reasoning: 'x' })).body.code).toBe('invalid_title');
    expect((await req('POST', '/api/snapshots', { title: 'Gut', reasoning: ' ' })).body.code).toBe('reasoning_required');
    expect((await req('POST', '/api/snapshots', { title: 'Gut', reasoning: 'x', at: 'snap/x' })).body.code).toBe('invalid_ref');
    expect((await req('POST', '/api/snapshots', { title: 'Gut', reasoning: 'x', extra: 1 })).status).toBe(400);
    await req('POST', '/api/snapshots', { title: 'Stand', reasoning: 'x' });
    await commitPerson(P2, 'Vogel, Emil');
    const clash = await req('POST', '/api/snapshots', { title: 'Stand', reasoning: 'x' });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('snapshot_exists');
    expect((await req('DELETE', '/api/snapshots/nope')).body.code).toBe('snapshot_not_found');
    expect((await req('DELETE', '/api/snapshots/Bad_Slug')).status).toBe(400);
  });

  it('a branch cannot take a snapshot name', async () => {
    const r = await req('POST', '/api/branches', { name: 'snap/x' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('invalid_branch');
  });

  it('MCP create_snapshot needs provenance, records the agent, and matches list_snapshots over HTTP', async () => {
    expect((await h.call('create_snapshot', { title: 'Vor dem Import', reasoning: 'Sicher ist sicher.' })).ok).toBe(false);
    const made = await h.call('create_snapshot', { title: 'Vor dem Import', reasoning: 'Sicher ist sicher.', _provenance: PROV, branch: 'main' });
    expect(made.ok, JSON.stringify(made.body)).toBe(true);
    expect(made.body).toMatchObject({ slug: 'vor-dem-import', status: 'created', provenance_kind: 'agent' });
    const msg = await git(root, ['tag', '-l', '--format=%(contents)', 'snap/vor-dem-import']);
    expect(msg).toContain(`model: ${PROV.model}`);
    const mcp = await h.call('list_snapshots', {});
    expect(mcp.body).toEqual((await req('GET', '/api/snapshots')).body);
  });

  it('viewing a snapshot reads the archive as it was, over HTTP and MCP; an unknown one is 404', async () => {
    await req('POST', '/api/snapshots', { title: 'Vorher', reasoning: 'x' });
    await commitPerson(P2, 'Vogel, Emil');
    const now = await req('GET', `/api/get_entity?id=${P2}`);
    expect(now.status, JSON.stringify(now.body)).toBe(200);
    const then = await req('GET', `/api/get_entity?id=${P2}`, undefined, { 'x-rootline-branch': 'snap%2Fvorher' });
    expect(then.status).toBe(404);
    const anna = await req('GET', `/api/get_entity?id=${P1}&branch=snap/vorher`);
    expect(anna.status).toBe(200);
    const viaMcp = await h.call('get_entity', { id: P2, branch: 'snap/vorher' });
    expect(viaMcp.ok).toBe(false);
    expect((await h.call('get_entity', { id: P1, branch: 'snap/vorher' })).ok).toBe(true);
    const unknown = await req('GET', `/api/get_entity?id=${P1}`, undefined, { 'x-rootline-branch': 'snap%2Fnope' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe('snapshot_not_found');
    // The list says it is open now; deleting it closes it first.
    expect(((await req('GET', '/api/snapshots')).body.snapshots as Body[])[0]!.open).toBe(true);
    expect((await req('DELETE', '/api/snapshots/vorher')).body).toEqual({ deleted: 'snap/vorher' });
    expect(h.ctx.branches!.isOpen('snap/vorher')).toBe(false);
    expect((await req('GET', '/api/snapshots')).body.snapshots).toEqual([]);
  });

  it('lists what changed on main since a snapshot, with names; bad or unknown slugs are refused', async () => {
    await req('POST', '/api/snapshots', { title: 'Vorher', reasoning: 'x' });
    const none = await req('GET', '/api/snapshots/changes?slug=vorher');
    expect(none.status, JSON.stringify(none.body)).toBe(200);
    expect(none.body).toMatchObject({ snapshot: 'snap/vorher', changes: [] });
    await commitPerson(P2, 'Vogel, Emil');
    const page = await req('GET', '/api/snapshots/changes?slug=vorher&types=person');
    expect(page.body.changes).toEqual([expect.objectContaining({ id: P2, change: 'added' })]);
    expect((page.body.names as Record<string, string>)[P2]).toBe('Vogel, Emil');
    expect((await req('GET', '/api/snapshots/changes?slug=nope')).body.code).toBe('snapshot_not_found');
    expect((await req('GET', '/api/snapshots/changes?slug=Bad_Slug')).status).toBe(400);
    expect((await req('GET', '/api/snapshots/changes?slug=vorher&limit=0')).status).toBe(400);
  });

  it('every write tool and write route answers read_only_ref on a snapshot, and nothing changes', async () => {
    await req('POST', '/api/snapshots', { title: 'Fest', reasoning: 'x' });
    const mainHead = (await git(root, ['rev-parse', 'main'])).trim();
    const tagCommit = (await git(root, ['rev-parse', 'snap/fest^{commit}'])).trim();

    // The read capabilities come from the checks themselves (review 29.2), not a copy.
    const writeTools = Object.keys(MCP_PERMISSIONS).filter((t) => !READ_CAPABILITIES.has(capabilityForTool(t) ?? 'write'));
    expect(writeTools.length).toBeGreaterThan(30);
    const listed = (await h.client.listTools()).tools.map((t) => t.name);
    const notRefused: string[] = [];
    for (const name of writeTools.filter((t) => listed.includes(t))) {
      const r = await h.call(name, { branch: 'snap/fest', _provenance: PROV });
      // Main-only tools take refs explicitly and never open the snapshot (create_snapshot, the branch tools).
      if (MAIN_ONLY_TOOLS.has(name)) continue;
      if (r.ok || r.body.code !== 'read_only_ref') notRefused.push(`${name}: ${JSON.stringify(r.body).slice(0, 120)}`);
    }
    expect(notRefused).toEqual([]);

    const httpNotRefused: string[] = [];
    for (const [key, cap] of Object.entries(HTTP_PERMISSIONS)) {
      const [method, pattern] = key.split(' ') as [string, string];
      if (READ_CAPABILITIES.has(cap) || !pattern.startsWith('/api/') || isMainOnlyRoute(pattern)) continue;
      const url = pattern.replace(/:[a-z_]+/gi, P1);
      const r = await app.inject({ method: method as 'POST', url, headers: { 'x-rootline-branch': 'snap%2Ffest', 'content-type': 'application/json' }, payload: '{}' });
      let code: unknown;
      try {
        code = (r.json() as Body).code;
      } catch {
        code = undefined;
      }
      if (code !== 'read_only_ref') httpNotRefused.push(`${key}: ${r.statusCode} ${String(code)}`);
    }
    expect(httpNotRefused).toEqual([]);

    const bc = h.ctx.branches!.get('snap/fest')!;
    expect(bc.readOnly).toBe(true);
    expect((await git(bc.root, ['status', '--porcelain', '--untracked-files=all'])).trim()).toBe('');
    expect((await git(bc.root, ['rev-parse', 'HEAD'])).trim()).toBe(tagCommit);
    expect((await git(root, ['rev-parse', 'main'])).trim()).toBe(mainHead);
    expect((await git(root, ['rev-parse', 'snap/fest^{commit}'])).trim()).toBe(tagCommit);
  });
  it('review 29.2: query and search on a snapshot answer from its index', async () => {
    await req('POST', '/api/snapshots', { title: 'Vorher', reasoning: 'x' });
    await commitPerson(P2, 'Vogel, Emil');
    const ids = (body: Body) => JSON.stringify(body);
    const qNow = await h.call('query', { type: 'person' });
    expect(ids(qNow.body)).toContain(P2);
    const qThen = await h.call('query', { type: 'person', branch: 'snap/vorher' });
    expect(qThen.ok, ids(qThen.body)).toBe(true);
    expect(ids(qThen.body)).toContain(P1);
    expect(ids(qThen.body)).not.toContain(P2);
    const sNow = await h.call('search', { text: 'Vogel' });
    expect(ids(sNow.body)).toContain(P2);
    const sThen = await h.call('search', { text: 'Vogel', branch: 'snap/vorher' });
    expect(sThen.ok, ids(sThen.body)).toBe(true);
    expect(ids(sThen.body)).not.toContain(P2);
    expect(ids((await h.call('search', { text: 'Brandt', branch: 'snap/vorher' })).body)).toContain(P1);
  });

  it('review 29.2: a snap/ name that is not snap/ + a slug is 400 invalid_ref (header, query, MCP) and opens nothing', async () => {
    await req('POST', '/api/snapshots', { title: 'Vorher', reasoning: 'x' });
    for (const bad of ['snap/vorher~1', 'snap/vorher@{1}', 'snap/vorher^2', 'snap/Vorher']) {
      const viaHeader = await req('GET', `/api/get_entity?id=${P1}`, undefined, { 'x-rootline-branch': encodeURIComponent(bad) });
      expect(viaHeader.status, bad).toBe(400);
      expect(viaHeader.body.code, bad).toBe('invalid_ref');
      const viaQuery = await req('GET', `/api/get_entity?id=${P1}&branch=${encodeURIComponent(bad)}`);
      expect(viaQuery.body.code, bad).toBe('invalid_ref');
      const viaMcp = await h.call('get_entity', { id: P1, branch: bad });
      expect(viaMcp.body.code, bad).toBe('invalid_ref');
    }
    expect(h.ctx.branches!.openNames()).toEqual([]);
  });

  it('review 29.2: HTTP create records an agent from the x-ai headers; the web app’s human-ui and no headers are the human', async () => {
    const agent = await req('POST', '/api/snapshots', { title: 'Vom Agenten', reasoning: 'x' }, { 'x-ai-model': 'claude', 'x-ai-version': '5', 'x-ai-prompt-template-id': 'import-v1' });
    expect(agent.status, JSON.stringify(agent.body)).toBe(201);
    expect(agent.body.provenance_kind).toBe('agent');
    expect(await git(root, ['tag', '-l', '--format=%(contents)', 'snap/vom-agenten'])).toContain('  model: claude\n  version: 5\n  prompt_template_id: import-v1\n');
    const half = await req('POST', '/api/snapshots', { title: 'Halb', reasoning: 'x' }, { 'x-ai-model': 'claude' });
    expect(half.status).toBe(400);
    const ui = await req('POST', '/api/snapshots', { title: 'Von Hand', reasoning: 'x' }, { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'ui' });
    expect(ui.body.provenance_kind).toBe('human');
  });

  it('review 29.2: MCP create_snapshot takes `branch` as `at` when `at` is absent', async () => {
    // Review 29.8 — a plain branch can't be named `hypo` any more (reserved for hypotheses).
    const onMain = (await git(root, ['rev-parse', 'main'])).trim();
    expect((await req('POST', '/api/branches', { name: 'zweig' })).status).toBeLessThan(300);
    const wt = path.join(root, '..', `wt-${Date.now()}`);
    await git(root, ['worktree', 'add', '-q', wt, 'zweig']);
    await writeFile(path.join(wt, 'notiz.md'), 'Brandt, Karl\n');
    await git(wt, ['add', '-A']);
    await git(wt, [...G, 'commit', '-q', '-m', 'on zweig']);
    await git(root, ['worktree', 'remove', '--force', wt]);
    const tip = (await git(root, ['rev-parse', 'zweig'])).trim();
    const made = await h.call('create_snapshot', { title: 'Zweig', reasoning: 'x', _provenance: PROV, branch: 'zweig' });
    expect(made.ok, JSON.stringify(made.body)).toBe(true);
    expect(made.body.commit).toBe(tip);
    const explicit = await h.call('create_snapshot', { title: 'Haupt', reasoning: 'x', at: 'main', _provenance: PROV, branch: 'zweig' });
    expect(explicit.body.commit).toBe(onMain);
  });

  it('review 29.2: MCP create_snapshot replays the same _request_id and refuses it with other arguments (409 request_id_reused)', async () => {
    const rid = '01JZZZZZZZZZZZZZZZZZZZZZZ1';
    const first = await h.call('create_snapshot', { title: 'Einmal', reasoning: 'x', _provenance: PROV, _request_id: rid });
    expect(first.ok, JSON.stringify(first.body)).toBe(true);
    expect(first.body.status).toBe('created');
    const replay = await h.call('create_snapshot', { title: 'Einmal', reasoning: 'x', _provenance: PROV, _request_id: rid });
    expect(replay.body).toEqual(first.body);
    const reused = await h.call('create_snapshot', { title: 'Anders', reasoning: 'x', _provenance: PROV, _request_id: rid });
    expect(reused.ok).toBe(false);
    expect(reused.body).toMatchObject({ status: 409, code: 'request_id_reused' });
    expect((await listNames()).sort()).toEqual(['einmal']);
  });

  it('review 29.2 (AC28): a viewer can’t take a snapshot, only the owner deletes, and a share link reaches none of them', () => {
    const viewer: Principal = { kind: 'user', userId: 'U-1', username: 'v', role: 'viewer', commitEmail: 'v@x.test', displayName: 'V' };
    const editor: Principal = { ...viewer, role: 'editor' };
    const owner: Principal = { ...viewer, role: 'owner' };
    const share = { kind: 'share' } as unknown as Principal;
    const cap = (m: string, u: string) => capabilityFor(m, u)!;
    expect(allowed(viewer, cap('GET', '/api/snapshots'))).toBe(true);
    expect(allowed(viewer, cap('POST', '/api/snapshots'))).toBe(false);
    expect(allowed(editor, cap('POST', '/api/snapshots'))).toBe(true);
    expect(allowed(editor, cap('DELETE', '/api/snapshots/:slug'))).toBe(false);
    expect(allowed(owner, cap('DELETE', '/api/snapshots/:slug'))).toBe(true);
    for (const [m, u] of [['GET', '/api/snapshots'], ['GET', '/api/snapshots/changes'], ['POST', '/api/snapshots'], ['DELETE', '/api/snapshots/:slug']] as const) {
      expect(allowed(share, cap(m, u)), `${m} ${u}`).toBe(false);
    }
    expect(mcpToolGate(viewer, 'create_snapshot')).toBe('not allowed: write');
    expect(mcpToolGate(viewer, 'list_snapshots')).toBeNull();
    expect(mcpToolGate(share, 'list_snapshots')).not.toBeNull();
    expect(MCP_PERMISSIONS).not.toHaveProperty('delete_snapshot');
  });
});
