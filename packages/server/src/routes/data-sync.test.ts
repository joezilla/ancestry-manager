import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getEntityRow, git, scanEntityFiles } from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';

/** Story 32.8 — sync with GitHub from the app in local mode (a bare repo stands in for GitHub). */
describe('data repo sync routes (Story 32.8)', () => {
  let h: Harness;
  let app: FastifyInstance;
  let root: string;
  let other: string;

  beforeEach(async () => {
    h = await makeHarness();
    const repo = h.ctx.dataRepoRoot;
    for (const r of [repo]) {
      await git(r, ['config', 'user.name', 'Test User']);
      await git(r, ['config', 'user.email', 'test@example.com']);
    }
    await git(repo, ['commit', '-q', '--allow-empty', '-m', 'test: base']);
    const b = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    if (b !== 'main') await git(repo, ['branch', '-m', b, 'main']);
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-sync-remote-'));
    const remote = path.join(root, 'remote.git');
    await git(root, ['init', '-q', '--bare', '-b', 'main', remote]);
    await git(repo, ['remote', 'add', 'origin', remote]);
    await git(repo, ['push', '-q', '-u', 'origin', 'main']);
    other = path.join(root, 'other');
    await git(root, ['clone', '-q', '-b', 'main', remote, other]);
    await git(other, ['config', 'user.name', 'Other']);
    await git(other, ['config', 'user.email', 'other@example.com']);
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
    await rm(root, { recursive: true, force: true });
  });

  const status = async (check = true) => (await app.inject({ method: 'GET', url: `/api/sync/status${check ? '?check=true' : ''}` })).json() as Record<string, unknown>;
  const sync = async () => app.inject({ method: 'POST', url: '/api/sync', headers: { 'content-type': 'application/json' }, payload: '{}' });

  it('reports level, then behind after another copy pushes; syncing pulls and updates the index', async () => {
    expect(await status()).toMatchObject({ mode: 'local', remote: 'origin/main', on_main: true, ahead: 0, behind: 0, check_error: null });
    // Another copy adds a source and pushes it.
    const src = (await scanEntityFiles(h.ctx.dataRepoRoot, 'source')).files.length;
    expect(src).toBe(0);
    const id = 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(path.join(other, 'sources'), { recursive: true });
    await writeFile(
      path.join(other, 'sources', `${id}.md`),
      `---\nid: ${id}\ntype: source\nschema_version: 1\ncreated: '2026-12-30T00:00:00.000Z'\ncreated_by:\n  kind: human\nupdated: '2026-12-30T00:00:00.000Z'\nupdated_by:\n  kind: human\nvisibility: private\ntags: []\ntitle: Letter from Anna Vogel, 1902\n---\n`,
    );
    await git(other, ['add', '-A']);
    await git(other, ['commit', '-q', '-m', 'test: a source elsewhere']);
    await git(other, ['push', '-q']);

    expect(await status()).toMatchObject({ ahead: 0, behind: 1 });
    const res = await sync();
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ ahead: 0, behind: 0, last_sync: { outcome: 'pulled', pulled: 1, pushed: false } });
    expect(getEntityRow(h.ctx.index, id)?.display_name).toBe('Letter from Anna Vogel, 1902');
  });

  it('pushes this copy’s own commits', async () => {
    const r = await h.call('create_source', { title: 'Made here', _provenance: PROV });
    expect(r.ok).toBe(true);
    await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
    const before = await status(false);
    expect(Number(before.ahead)).toBeGreaterThan(0);
    const res = await sync();
    expect(res.json()).toMatchObject({ ahead: 0, behind: 0, last_sync: { outcome: 'pushed', pushed: true } });
    await git(other, ['pull', '-q']);
    expect((await scanEntityFiles(other, 'source')).files).toHaveLength(1);
  });

  it('Story 29.10: a sync also sends branches and snapshots, and says how many', async () => {
    const repo = h.ctx.dataRepoRoot;
    await git(repo, ['branch', 'keller-letters']);
    await git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'tag', '-a', 'snap/before-dna', '-m', 'Before DNA']);
    const res = await sync();
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ last_sync: { outcome: 'up-to-date', refs: { pushed: 2, failed: 0 } } });
    const remoteRefs = await git(root, ['ls-remote', '--refs', path.join(root, 'remote.git')]);
    expect(remoteRefs).toContain('refs/heads/keller-letters');
    expect(remoteRefs).toContain('refs/tags/snap/before-dna');
  });

  it('off main: the status says so and a sync is refused with a plain message', async () => {
    await git(h.ctx.dataRepoRoot, ['checkout', '-q', '-b', 'trying-things']);
    expect(await status()).toMatchObject({ on_main: false, branch: 'trying-things' });
    expect((await sync()).json()).toMatchObject({ last_sync: { outcome: 'blocked', error: expect.stringContaining('switch back to main') } });
  });

  it('without a remote: nothing to sync with', async () => {
    await git(h.ctx.dataRepoRoot, ['remote', 'remove', 'origin']);
    expect(await status()).toMatchObject({ remote: null, has_remote: false });
    expect((await sync()).json()).toMatchObject({ last_sync: { outcome: 'no-remote' } });
  });
});
