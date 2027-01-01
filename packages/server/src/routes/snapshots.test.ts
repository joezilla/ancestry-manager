import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { git, rebuildIndex } from '@ancestry-manager/core';
import { buildApp, isMainOnlyRoute } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { capabilityForTool, HTTP_PERMISSIONS, MCP_PERMISSIONS } from '../auth/permissions.js';

/** Story 29.2 — snapshots over HTTP and MCP; viewing one is read-only. Invented names only. */
const G = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const P2 = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';
const READ = new Set(['read', 'public', 'share_read', 'review']);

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

    const writeTools = Object.keys(MCP_PERMISSIONS).filter((t) => !READ.has(capabilityForTool(t) ?? 'write'));
    expect(writeTools.length).toBeGreaterThan(30);
    const listed = (await h.client.listTools()).tools.map((t) => t.name);
    const notRefused: string[] = [];
    for (const name of writeTools.filter((t) => listed.includes(t))) {
      const r = await h.call(name, { branch: 'snap/fest', _provenance: PROV });
      // Main-only tools take refs explicitly and never open the snapshot (create_snapshot is one).
      if (name === 'create_snapshot') continue;
      if (r.ok || r.body.code !== 'read_only_ref') notRefused.push(`${name}: ${JSON.stringify(r.body).slice(0, 120)}`);
    }
    expect(notRefused).toEqual([]);

    const httpNotRefused: string[] = [];
    for (const [key, cap] of Object.entries(HTTP_PERMISSIONS)) {
      const [method, pattern] = key.split(' ') as [string, string];
      if (READ.has(cap) || !pattern.startsWith('/api/') || isMainOnlyRoute(pattern)) continue;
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
});
