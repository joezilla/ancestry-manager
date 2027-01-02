import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { git, rebuildIndex } from '@otlet/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, type Harness } from '../mcp-tools/test-harness.js';

/** Story 29.3 — per-record diff over HTTP and MCP. Invented names only. */
const G = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const P2 = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';

const person = (id: string, name: string, extra = '') =>
  `---\nid: ${id}\ntype: person\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\ndisplay_name: ${name}\n${extra}---\n\nNotes.\n`;

type Body = Record<string, unknown>;

describe('diff routes and tools', () => {
  let h: Harness;
  let app: FastifyInstance;
  let root: string;
  const get = async (url: string, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method: 'GET', url, headers });
    return { status: r.statusCode, body: r.json() as Body };
  };

  /** Commit files on a branch without touching main's checkout (a throwaway worktree). */
  async function commitOnBranch(branch: string, files: Record<string, string>) {
    const wt = await mkdtemp(path.join(tmpdir(), 'ancestry-diff-wt-'));
    await rm(wt, { recursive: true, force: true });
    await git(root, ['worktree', 'add', '-q', wt, branch]);
    for (const [rel, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(wt, rel)), { recursive: true });
      await writeFile(path.join(wt, rel), text);
    }
    await git(wt, ['add', '-A']);
    await git(wt, [...G, 'commit', '-q', '-m', 'on branch']);
    await git(root, ['worktree', 'remove', '--force', wt]);
  }

  beforeEach(async () => {
    h = await makeHarness();
    root = h.ctx.dataRepoRoot;
    // Main: Brandt, Anna. Branch try/bremen: Anna renamed, Karl added with a parent relation to Anna.
    await mkdir(path.join(root, 'people'), { recursive: true });
    await writeFile(path.join(root, 'people', `${P2}.md`), person(P2, 'Brandt, Anna'));
    await git(root, ['add', '-A']);
    await git(root, [...G, 'commit', '-q', '-m', 'start']);
    await rebuildIndex(h.ctx.index, root);
    await git(root, ['branch', 'try/bremen']);
    await commitOnBranch('try/bremen', {
      [`people/${P2}.md`]: person(P2, 'Brandt, Anna Maria'),
      [`people/${P1}.md`]: person(P1, 'Brandt, Karl', `relations:\n  - kind: parent\n    other_id: ${P2}\n    surety: probable\n`),
    });
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('GET /api/diff compares one record between main and a branch, with names for what it mentions', async () => {
    const r = await get(`/api/diff?id=${P1}&from=main&to=${encodeURIComponent('try/bremen')}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.change).toMatchObject({ id: P1, type: 'person', name: 'Brandt, Karl', change: 'added' });
    expect(r.body.names).toMatchObject({ [P1]: 'Brandt, Karl', [P2]: 'Brandt, Anna' });
    expect(typeof r.body.from_sha).toBe('string');
    const mod = await get(`/api/diff?id=${P2}&from=main&to=try/bremen`);
    expect(mod.body.change).toMatchObject({ change: 'modified', fields: [{ path: '/display_name', before: 'Brandt, Anna', after: 'Brandt, Anna Maria' }] });
    const same = await get(`/api/diff?id=${P2}&from=main&to=main`);
    expect((same.body.change as Body).change).toBe('unchanged');
  });

  it('GET /api/branches/changes: counts, ids and pages against the merge base', async () => {
    // main moves on after the branch left; its change is not the branch's.
    await writeFile(path.join(root, 'people', 'P-01AAAAAAAAAAAAAAAAAAAAAA03.md'), person('P-01AAAAAAAAAAAAAAAAAAAAAA03', 'Vogel, Emil'));
    await git(root, ['add', '-A']);
    await git(root, [...G, 'commit', '-q', '-m', 'main moves']);

    const r = await get('/api/branches/changes?name=try/bremen&limit=1');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.branch).toBe('try/bremen');
    expect(r.body.summary).toEqual({ total: 2, counts: { person: { added: 1, deleted: 0, modified: 1, moved: 0 } }, ids: [P1, P2], status: { [P1]: 'added', [P2]: 'modified' } });
    expect((r.body.changes as Body[]).map((c) => c.id)).toEqual([P1]);
    expect(r.body.names).toMatchObject({ [P2]: 'Brandt, Anna' });
    const next = await get(`/api/branches/changes?name=try/bremen&limit=1&cursor=${r.body.next_cursor as string}`);
    expect(next.body.summary).toBeUndefined();
    expect((next.body.changes as Body[]).map((c) => c.id)).toEqual([P2]);
    expect(next.body.next_cursor).toBeNull();
    const places = await get('/api/branches/changes?name=try/bremen&types=place');
    expect((places.body.summary as Body).total).toBe(0);
    expect((places.body.summary as Body).status).toEqual({});
  });

  it('kinds filters the changes like types; a bad kind names the allowed values; a discarded tag carries the status map', async () => {
    const added = await get('/api/branches/changes?name=try/bremen&kinds=added');
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect((added.body.changes as Body[]).map((c) => c.id)).toEqual([P1]);
    expect(added.body.summary).toMatchObject({ total: 1, status: { [P1]: 'added' } });
    const both = await get('/api/branches/changes?name=try/bremen&kinds=added,modified&limit=1');
    expect((both.body.summary as Body).total).toBe(2);
    const bad = await get('/api/branches/changes?name=try/bremen&kinds=moved');
    expect(bad.status).toBe(400);
    expect(String(bad.body.detail)).toMatch(/added, modified, deleted/);
    // MCP takes an array and answers the same.
    const mcp = await h.call('get_branch_changes', { name: 'try/bremen', kinds: ['added'] });
    expect(mcp.body).toEqual(added.body);
    expect((await h.call('get_branch_changes', { name: 'try/bremen', kinds: ['nope'] })).ok).toBe(false);
    // Snapshot changes take no kinds: a real snapshot answers, and the same request with kinds is refused for kinds.
    await git(root, ['tag', 'snap/vorher', 'main']);
    expect((await get('/api/snapshots/changes?slug=vorher')).status).toBe(200);
    const snapKinds = await get('/api/snapshots/changes?slug=vorher&kinds=added');
    expect(snapKinds.status).toBe(400);
    expect(String(snapKinds.body.detail)).toMatch(/unexpected property 'kinds'/);
    // An abandoned hypothesis' kept tip (HTTP only).
    await git(root, ['tag', 'discarded/try/bremen/20270101T000000Z', 'try/bremen']);
    const gone = await get(`/api/branches/changes?name=${encodeURIComponent('discarded/try/bremen/20270101T000000Z')}&limit=1`);
    expect(gone.status, JSON.stringify(gone.body)).toBe(200);
    expect((gone.body.summary as Body).status).toEqual({ [P1]: 'added', [P2]: 'modified' });
  });

  it('refuses main, unknown branches, bad limits, types and ids', async () => {
    expect((await get('/api/branches/changes?name=main')).status).toBe(400);
    const unknown = await get('/api/branches/changes?name=nope');
    expect(unknown.status).toBe(404);
    expect(String(unknown.body.detail)).toMatch(/^unknown_ref/);
    expect((await get('/api/branches/changes?name=try/bremen&limit=500')).status).toBe(400);
    expect((await get('/api/branches/changes?name=try/bremen&types=nonsense')).status).toBe(400);
    expect((await get('/api/branches/changes?name=try/bremen&cursor=garbage')).status).toBe(400);
    expect((await get('/api/diff?id=nope&from=main&to=main')).status).toBe(400);
    expect((await get('/api/diff?id=P-01AAAAAAAAAAAAAAAAAAAAAA09&from=main&to=main')).status).toBe(404);
    const badRef = await get(`/api/diff?id=${P1}&from=-x&to=main`);
    expect(badRef.status).toBe(400);
    expect(badRef.body.code).toBe('invalid_ref');
    expect((await get(`/api/diff?id=${P1}`)).status).toBe(400);
  });

  it('get_branch_changes takes branches only, and a cursor only for its own branch', async () => {
    await git(root, ['tag', 'snap/start']);
    const tag = await get('/api/branches/changes?name=snap/start');
    expect(tag.status).toBe(400);
    expect(tag.body.code).toBe('invalid_ref');
    const sha = (await git(root, ['rev-parse', 'main'])).trim();
    expect((await get(`/api/branches/changes?name=${sha}`)).status).toBe(404);
    await git(root, ['branch', 'try/other']);
    const first = await get('/api/branches/changes?name=try/bremen&limit=1');
    const cursor = first.body.next_cursor as string;
    const other = await get(`/api/branches/changes?name=try/other&limit=1&cursor=${cursor}`);
    expect(other.status).toBe(400);
    expect(other.body.code).toBe('invalid_cursor');
    expect((await get(`/api/branches/changes?name=nope&limit=1&cursor=${cursor}`)).status).toBe(404);
    const forged = Buffer.from(JSON.stringify({ f: 'a'.repeat(40), t: 'b'.repeat(40), o: 0, q: 'x' })).toString('base64url');
    const bad = await get(`/api/branches/changes?name=try/bremen&cursor=${forged}`);
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('invalid_cursor');
  });

  it('never opens the branch, whatever header or branch argument comes with it', async () => {
    await get(`/api/diff?id=${P1}&from=main&to=try/bremen`, { 'x-otlet-branch': 'try%2Fbremen' });
    await get('/api/branches/changes?name=try/bremen&branch=try/bremen');
    expect(h.ctx.branches!.isOpen('try/bremen')).toBe(false);
    const viaMcp = await h.call('diff_entity', { id: P1, from: 'main', to: 'try/bremen', branch: 'try/bremen' });
    expect(viaMcp.ok).toBe(true);
    const changes = await h.call('get_branch_changes', { name: 'try/bremen', branch: 'try/bremen' });
    expect(changes.ok).toBe(true);
    expect(h.ctx.branches!.isOpen('try/bremen')).toBe(false);
  });

  it('MCP diff_entity and get_branch_changes give the HTTP results', async () => {
    const http = await get(`/api/diff?id=${P2}&from=main&to=try/bremen`);
    const mcp = await h.call('diff_entity', { id: P2, from: 'main', to: 'try/bremen' });
    expect(mcp.ok).toBe(true);
    expect(mcp.body).toEqual(http.body);
    const httpChanges = await get('/api/branches/changes?name=try/bremen&types=person&limit=1');
    const mcpChanges = await h.call('get_branch_changes', { name: 'try/bremen', types: ['person'], limit: 1 });
    expect(mcpChanges.body).toEqual(httpChanges.body);
    expect((await h.call('get_branch_changes', { name: 'main' })).ok).toBe(false);
    expect((await h.call('get_branch_changes', { name: 'try/bremen', limit: 0 })).ok).toBe(false);
  });
});
