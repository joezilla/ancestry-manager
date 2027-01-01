import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  getStagedWriteRow,
  git,
  IndexDatabase,
  newRequestId,
  parseStagingFile,
  rebuild,
  stage,
} from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';

/**
 * Story 35.7 (review 2027-01-01 Top 10 #7) — an edit of a staged payload is one
 * committed write: durable across a rebuild and a clone, never sweeping an
 * unflushed proposal into its commit, safe against a concurrent approval,
 * replayed by request id, on main and on a branch.
 */

const AGENT_HEADERS = { 'x-ai-model': PROV.model, 'x-ai-version': PROV.version, 'x-ai-prompt-template-id': PROV.prompt_template_id };
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-test-v1' };

describe('update_staged_payload through withTransaction (Story 35.7)', () => {
  let h: Harness;
  let app: FastifyInstance;
  let repo: string;
  const registry = buildDefaultRegistry();
  const tmp: string[] = [];

  beforeEach(async () => {
    h = await makeHarness();
    repo = h.ctx.dataRepoRoot;
    await git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'start']);
    app = await buildApp({ ctx: h.ctx, registry });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
    for (const d of tmp.splice(0)) await rm(d, { recursive: true, force: true });
  });

  const stageSource = async (headers: Record<string, string> = {}): Promise<string> => {
    const r = await app.inject({ method: 'POST', url: '/api/create_source', headers: { ...AGENT_HEADERS, ...headers }, payload: { image_local_path: 'attachments/img/letter.jpg' } });
    expect(r.json(), r.body).toMatchObject({ status: 'staged' });
    return (r.json() as { request_id: string }).request_id;
  };
  const edit = (stagedId: string, tags: string[], opts: { requestId?: string; headers?: Record<string, string> } = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/update_staged_payload',
      headers: { ...UI, ...(opts.requestId ? { 'x-request-id': opts.requestId } : {}), ...(opts.headers ?? {}) },
      payload: { staged_request_id: stagedId, op: 'create_source', patch: { tags } },
    });
  const approve = (stagedId: string, headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: { ...UI, ...headers }, payload: { staged_request_id: stagedId, human_reasoning: 'fine' } });
  const commits = async (ref = 'HEAD') => Number((await git(repo, ['rev-list', '--count', ref])).trim());
  const relOf = (stagedId: string) => getStagedWriteRow(h.ctx.index, stagedId)!.file_path;

  it('commits the edit: clean tree, one commit with the structured message, only the staging file', async () => {
    const id = await stageSource();
    const rel = relOf(id);
    const before = await commits();
    const rid = newRequestId();
    const r = await edit(id, ['letters'], { requestId: rid });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ request_id: rid, staged_request_id: id, status: 'updated' });
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
    expect(await commits()).toBe(before + 1);
    const msg = await git(repo, ['log', '-1', '--format=%B']);
    expect(msg).toMatch(/^update_staged_payload\(create_source\): edit proposed create_source \(tags\)/);
    expect(msg).toContain(`request_id: ${rid}`);
    expect(msg).toContain(`staged_request_id: ${id}`);
    // Review 35.7 — the editor's provenance line and the proposal's batch.
    expect(msg).toMatch(/^provenance: human$/m);
    const batchId = getStagedWriteRow(h.ctx.index, id)!.batch_id;
    if (batchId) expect(msg).toContain(`batch_id: ${batchId}\n`);
    expect((await git(repo, ['show', '--name-only', '--format=', 'HEAD'])).trim()).toBe(rel);
    const fm = parseStagingFile(await git(repo, ['show', `HEAD:${rel}`])).frontmatter as unknown as Record<string, unknown>;
    expect((fm.payload as { tags: string[] }).tags).toEqual(['letters']);
    expect(fm.updated_by).toEqual({ kind: 'human' });
    expect(fm.proposed_by).toMatchObject({ kind: 'agent', model: PROV.model });
  });

  it('survives an index rebuild (restart) and a fresh clone', async () => {
    const id = await stageSource();
    expect((await edit(id, ['letters', 'family'])).statusCode).toBe(200);
    const live = getStagedWriteRow(h.ctx.index, id)!;

    // restart: the staged_writes table rebuilt from the files gives the same row
    const fresh = await IndexDatabase.openInMemory();
    try {
      await rebuild(fresh, repo);
      expect(getStagedWriteRow(fresh, id)).toEqual(live);
    } finally {
      fresh.close();
    }

    // re-clone: the edit is in git
    const dir = await mkdtemp(path.join(tmpdir(), 'ancestry-35-7-clone-'));
    tmp.push(dir);
    await git(dir, ['clone', '-q', repo, 'c']);
    const cloned = parseStagingFile(await readFile(path.join(dir, 'c', live.file_path), 'utf8')).frontmatter as unknown as { payload: { tags: string[] } };
    expect(cloned.payload.tags).toEqual(['letters', 'family']);
  });

  it('a retry with the same request id replays (no second commit, also after approval); other arguments are 409', async () => {
    const id = await stageSource();
    const rid = newRequestId();
    const first = await edit(id, ['letters'], { requestId: rid });
    expect(first.statusCode).toBe(200);
    const after = await commits();
    const again = await edit(id, ['letters'], { requestId: rid });
    expect(again.statusCode).toBe(200);
    expect(again.headers['x-replayed']).toBe('true');
    expect(again.json()).toEqual(first.json());
    expect(await commits()).toBe(after);

    const other = await edit(id, ['other'], { requestId: rid });
    expect(other.statusCode).toBe(409);
    expect(other.json()).toMatchObject({ code: 'request_id_reused' });

    // approved since: the retry still answers the first answer
    expect((await approve(id)).statusCode).toBe(200);
    const late = await edit(id, ['letters'], { requestId: rid });
    expect(late.statusCode).toBe(200);
    expect(late.headers['x-replayed']).toBe('true');
    // concurrent retries of one id: one commit, both answer the same
    const id2 = await stageSource();
    const rid2 = newRequestId();
    const c0 = await commits();
    const [a, b] = await Promise.all([edit(id2, ['x'], { requestId: rid2 }), edit(id2, ['x'], { requestId: rid2 })]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(a.json()).toEqual(b.json());
    expect(await commits()).toBe(c0 + 1);
  });

  it('approve vs edit: neither is lost in either order, nor when they race', async () => {
    // The source the approval created (its commit adds one file under sources/).
    const sourceTags = async (approval: { json: () => unknown }): Promise<unknown> => {
      const sha = (approval.json() as { commit_sha: string }).commit_sha;
      const files = (await git(repo, ['show', '--name-only', '--format=', sha])).split('\n').filter((f) => f.startsWith('sources/'));
      expect(files).toHaveLength(1);
      const raw = await readFile(path.join(repo, files[0]!), 'utf8');
      return /tags:\n((?:\s+- .+\n)+)/.exec(raw)?.[1]?.trim().split('\n').map((l) => l.replace(/^\s*- /, '').trim()) ?? [];
    };
    // edit first: the approval applies the edited payload
    const a = await stageSource();
    expect((await edit(a, ['edited'])).statusCode).toBe(200);
    const apA = await approve(a);
    expect(apA.statusCode).toBe(200);
    expect(await sourceTags(apA)).toEqual(['edited']);
    // approve first: the edit is 409 and the approval stands
    const b = await stageSource();
    const apB = await approve(b);
    expect(apB.statusCode).toBe(200);
    const late = await edit(b, ['late']);
    expect(late.statusCode).toBe(409);
    expect(await sourceTags(apB)).toEqual([]);
    // racing: whichever runs first, both outcomes are consistent
    for (let i = 0; i < 4; i++) {
      const c = await stageSource();
      const [e, ap] = await Promise.all([edit(c, ['raced']), approve(c)]);
      expect(ap.statusCode, ap.body).toBe(200);
      if (e.statusCode === 200) expect(await sourceTags(ap)).toEqual(['raced']);
      else {
        expect(e.statusCode).toBe(409);
        expect(await sourceTags(ap)).toEqual([]);
      }
      expect(await git(repo, ['status', '--porcelain'])).toBe('');
    }
  });

  it('an unflushed batched proposal is committed as its proposer first; the edit commit holds only the edit', async () => {
    const batch = await h.call('start_batch', { purpose: 'letters', _provenance: PROV });
    expect(batch.ok, JSON.stringify(batch.body)).toBe(true);
    const batchId = String(batch.body.batch_id);
    const staged = await h.call('create_source', { image_local_path: 'attachments/img/letter.jpg', _batch_id: batchId, _provenance: PROV });
    expect(staged.ok, JSON.stringify(staged.body)).toBe(true);
    const id = String(staged.body.request_id);
    const rel = relOf(id);
    expect(await git(repo, ['status', '--porcelain', '--untracked-files=all', '--', rel])).toMatch(/^\?\?/);
    const before = await commits();
    expect((await edit(id, ['batched'])).statusCode).toBe(200);
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
    expect(await commits()).toBe(before + 2);
    // the proposal's commit comes first and carries the proposal as staged
    const proposalCommit = parseStagingFile(await git(repo, ['show', `HEAD~1:${rel}`])).frontmatter as unknown as { payload: { tags?: string[] } };
    expect(proposalCommit.payload.tags ?? []).toEqual([]);
    expect(await git(repo, ['log', '-1', '--format=%s', 'HEAD'])).toMatch(/^update_staged_payload/);
    expect((await git(repo, ['diff', '--name-only', 'HEAD~1', 'HEAD'])).trim()).toBe(rel);
  });

  it('works on a branch: the commit lands on the branch, main is unchanged', async () => {
    const opened = await app.inject({ method: 'POST', url: '/api/branches', headers: UI, payload: { name: 'dev' } });
    expect(opened.statusCode, opened.body).toBeLessThan(300);
    const bc = await h.ctx.branches!.open('dev');
    const op = registry.get('create_source')!;
    const rid = newRequestId();
    const parsed = op.parseArgs({ image_local_path: 'attachments/img/letter.jpg' }, rid);
    const payload = op.buildPayload(parsed, { ctx: h.ctx, requestId: rid, provenance: { kind: 'agent', ...PROV }, batchId: 'batch-dev', principal: { kind: 'local' } });
    const staged = await stage({ dataRepoRoot: bc.root, index: bc.index, validator: h.ctx.validator, identity: h.ctx.identity!, args: { requestId: rid, batchId: 'batch-dev', proposedBy: { kind: 'agent', ...PROV }, targetEntity: null, operation: 'create_source', payload } });
    expect(staged.ok, JSON.stringify(staged.errors)).toBe(true);
    const mainBefore = (await git(repo, ['rev-parse', 'refs/heads/main'])).trim();
    const devBefore = Number((await git(repo, ['rev-list', '--count', 'refs/heads/dev'])).trim());

    const r = await edit(rid, ['branch-tag'], { headers: { 'x-rootline-branch': 'dev' } });
    expect(r.statusCode, r.body).toBe(200);
    expect((await git(repo, ['rev-parse', 'refs/heads/main'])).trim()).toBe(mainBefore);
    expect(Number((await git(repo, ['rev-list', '--count', 'refs/heads/dev'])).trim())).toBe(devBefore + 1);
    const rel = getStagedWriteRow(bc.index, rid)!.file_path;
    const fm = parseStagingFile(await git(repo, ['show', `refs/heads/dev:${rel}`])).frontmatter as unknown as { payload: { tags: string[] } };
    expect(fm.payload.tags).toEqual(['branch-tag']);
    expect(await git(bc.root, ['status', '--porcelain'])).toBe('');
    // on main the proposal does not exist
    expect((await edit(rid, ['x'])).statusCode).toBe(404);
  });

  // ── Review 35.7 ─────────────────────────────────────────────────────────

  it('an edit that changes nothing answers unchanged and commits nothing', async () => {
    const id = await stageSource();
    expect((await edit(id, ['letters'])).statusCode).toBe(200);
    const c = await commits();
    const rid = newRequestId();
    const same = await edit(id, ['letters'], { requestId: rid });
    expect(same.statusCode, same.body).toBe(200);
    expect(same.json()).toEqual({ request_id: rid, staged_request_id: id, status: 'unchanged' });
    expect(await commits()).toBe(c);
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
  });

  it('a refused edit (other operation) does not flush the open batch it is in', async () => {
    const batch = await h.call('start_batch', { purpose: 'people', _provenance: PROV });
    expect(batch.ok, JSON.stringify(batch.body)).toBe(true);
    const batchId = String(batch.body.batch_id);
    const staged = await h.call('create_person', { display_name: 'Reppot, Alma', _batch_id: batchId, _provenance: PROV });
    expect(staged.ok, JSON.stringify(staged.body)).toBe(true);
    const id = String(staged.body.request_id);
    const rel = relOf(id);
    expect(await git(repo, ['status', '--porcelain', '--untracked-files=all', '--', rel])).toMatch(/^\?\?/);
    const before = await commits();
    const r = await edit(id, ['x']);
    expect(r.statusCode, r.body).toBe(400);
    expect(await commits()).toBe(before);
    expect(await git(repo, ['status', '--porcelain', '--untracked-files=all', '--', rel])).toMatch(/^\?\?/);
  });

  it('a failed commit is a generic 500 whose cause is logged; file, row and git stay as before', async () => {
    const id = await stageSource();
    const rel = relOf(id);
    const raw = await readFile(path.join(repo, rel), 'utf8');
    const row = getStagedWriteRow(h.ctx.index, id);
    const head = (await git(repo, ['rev-parse', 'HEAD'])).trim();
    const hook = path.join(repo, '.git', 'hooks', 'pre-commit');
    await writeFile(hook, '#!/bin/sh\necho hook-refused-the-commit >&2\nexit 1\n', 'utf8');
    await chmod(hook, 0o755);
    // The harness logs nothing; this app logs at info (to stderr, captured below).
    await app.close();
    const level = h.ctx.logger.level;
    h.ctx.logger.level = 'info';
    app = await buildApp({ ctx: h.ctx, registry });
    h.ctx.logger.level = level;
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    });
    let r;
    try {
      r = await edit(id, ['letters']);
    } finally {
      spy.mockRestore();
      await rm(hook);
    }
    expect(r.statusCode, r.body).toBe(500);
    expect(r.body).not.toContain('hook-refused');
    const failed = lines.filter((l) => l.includes('"msg":"update_staged_payload_failed"'));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toContain('git commit failed');
    // markLogged: no second generic server_error_response line
    expect(lines.filter((l) => l.includes('server_error_response'))).toHaveLength(0);
    expect((await git(repo, ['rev-parse', 'HEAD'])).trim()).toBe(head);
    expect(await readFile(path.join(repo, rel), 'utf8')).toBe(raw);
    expect(getStagedWriteRow(h.ctx.index, id)).toEqual(row);
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
  });
});
