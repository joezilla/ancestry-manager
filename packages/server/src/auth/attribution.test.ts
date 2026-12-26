import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import type { FastifyInstance } from 'fastify';
import {
  AuthStore,
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  flushBatchCommits,
  git,
  gitInit,
  hashPassword,
  initializeDataRepo,
  parseDecisionTrailers,
  parseStagingFile,
  decidedFromHistory,
} from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { createAuthRuntime, SESSION_COOKIE } from './plugin.js';
import { resolveAuthMode } from './mode.js';
import { actingIdentity, gitSafeEmail, gitSafeName, outsideRequest, runAs } from './acting.js';

/**
 * Story 27.3 — commits are authored by the acting user (spec §6.6); staged
 * proposals record `proposed_by.user`, decision commits a `decided_by`
 * trailer; batches commit per author; local mode is unchanged.
 */

const ORIGIN = 'http://localhost:80';
const PW = 'attribution pass 1';
const AGENT = { 'x-ai-model': 'claude-test', 'x-ai-version': '2026-12-25', 'x-ai-prompt-template-id': 'attr-v1' };
const CONFIGURED = { name: 'Configured Owner', email: 'configured@example.test' };

interface H {
  app: FastifyInstance;
  repo: string;
  ctx: ServerContext;
  login: (u: string) => Promise<{ cookie: string; csrf: string }>;
  cleanup: () => Promise<void>;
}

async function harness(auth: boolean): Promise<H> {
  const repo = await mkdtemp(path.join(tmpdir(), 'ancestry-attr-'));
  await initializeDataRepo(repo);
  await gitInit(repo);
  const index = await IndexDatabase.openInMemory();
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
    identity: CONFIGURED,
    port: 0,
    now: () => new Date().toISOString(),
  };
  const store = AuthStore.openInMemory();
  if (auth) {
    store.createUser({ username: 'olive', display_name: 'Olive Owner', role: 'owner', commit_email: 'olive@example.test', password_hash: await hashPassword(PW) });
    store.createUser({ username: 'eddie', display_name: 'Eddie <Editor>', role: 'editor', commit_email: 'eddie@example.test', password_hash: await hashPassword(PW) });
    store.createUser({ username: 'quirk', display_name: "',;", role: 'editor', commit_email: 'quirk@example.test', password_hash: await hashPassword(PW) });
  }
  const app = await buildApp({
    ctx,
    registry: buildDefaultRegistry(),
    ...(auth ? { auth: createAuthRuntime({ store, mode: resolveAuthMode({ ANCESTRY_AUTH: 'on' }), logger, setupCode: () => null }) } : {}),
  });
  const login = async (u: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN }, payload: { username: u, password: PW } });
    return { cookie: r.cookies.find((c) => c.name === SESSION_COOKIE)!.value, csrf: (r.json() as { csrf_token: string }).csrf_token };
  };
  return {
    app,
    repo,
    ctx,
    login,
    cleanup: async () => {
      await app.close();
      store.close();
      index.close();
      await rm(repo, { recursive: true, force: true });
    },
  };
}

const headers = (s?: { cookie: string; csrf: string }) => ({
  origin: ORIGIN,
  ...AGENT,
  ...(s ? { cookie: `${SESSION_COOKIE}=${s.cookie}`, 'x-csrf-token': s.csrf } : {}),
});
const lastAuthor = async (repo: string) => (await git(repo, ['log', '-1', '--format=%an <%ae>'])).trim();
const lastMessage = async (repo: string) => git(repo, ['log', '-1', '--format=%B']);

async function stagePerson(h: H, name: string, s?: { cookie: string; csrf: string }): Promise<string> {
  const r = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: headers(s), payload: { display_name: name } });
  expect(r.statusCode, r.body).toBe(200);
  return (r.json() as { request_id: string }).request_id;
}

async function stagedFile(repo: string, requestId: string): Promise<string> {
  const out = await git(repo, ['ls-files', 'staging']);
  const rel = out.split('\n').find((l) => l.includes(requestId))!;
  return readFile(path.join(repo, rel), 'utf8');
}

describe('attribution in auth mode', () => {
  let h: H;
  afterEach(async () => h?.cleanup());

  it('a proposal is committed by its proposer and records proposed_by.user; the approval by the approver with decided_by', async () => {
    h = await harness(true);
    const eddie = await h.login('eddie');
    const olive = await h.login('olive');
    const id = await stagePerson(h, 'Ada Example', eddie);
    expect(await lastAuthor(h.repo)).toBe('Eddie Editor <eddie@example.test>'); // < > stripped
    const staged = await stagedFile(h.repo, id);
    expect((parseStagingFile(staged).frontmatter as { proposed_by: Record<string, unknown> }).proposed_by).toMatchObject({ kind: 'agent', model: 'claude-test', user: 'eddie' });

    const ap = await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: headers(olive), payload: { staged_request_id: id, human_reasoning: 'looks right' } });
    expect(ap.statusCode, ap.body).toBe(200);
    expect(await lastAuthor(h.repo)).toBe('Olive Owner <olive@example.test>');
    const msg = await lastMessage(h.repo);
    expect(msg).toContain('decided_by: olive');
    expect(parseDecisionTrailers(msg).get(id)).toMatchObject({ decision: 'approve', decidedBy: 'olive' });
    // A rebuild from history recovers who decided.
    const { decided } = await decidedFromHistory(h.repo);
    const rec = decided.find((d) => d.frontmatter.request_id === id)!;
    expect(rec.frontmatter.updated_by).toEqual({ kind: 'human', user: 'olive' });
    expect(rec.frontmatter.proposed_by).toMatchObject({ user: 'eddie' });
  });

  it('a rejection records decided_by too', async () => {
    h = await harness(true);
    const eddie = await h.login('eddie');
    const id = await stagePerson(h, 'Bo Example', eddie);
    const rj = await h.app.inject({ method: 'POST', url: '/api/reject_staged_write', headers: headers(eddie), payload: { staged_request_id: id, human_reasoning: 'duplicate' } });
    expect(rj.statusCode, rj.body).toBe(200);
    expect(await lastAuthor(h.repo)).toBe('Eddie Editor <eddie@example.test>');
    expect(parseDecisionTrailers(await lastMessage(h.repo)).get(id)).toMatchObject({ decision: 'reject', decidedBy: 'eddie' });
  });

  it('a batch commits each run of entries as its own author, in order', async () => {
    h = await harness(true);
    const buf = h.ctx.batchCommitBuffer;
    // Two writers' files in one batch: A, A, B.
    const { writeFile, mkdir } = await import('node:fs/promises');
    await mkdir(path.join(h.repo, 'staging'), { recursive: true });
    for (const n of ['a1', 'a2', 'b1']) await writeFile(path.join(h.repo, 'staging', `${n}.md`), `${n}\n`);
    const A = { name: 'Alice A', email: 'a@example.test' };
    const B = { name: 'Bob B', email: 'b@example.test' };
    buf.appendPending('BATCH-1', { relPath: 'staging/a1.md', requestId: 'r1', operation: 'x', identity: A });
    buf.appendPending('BATCH-1', { relPath: 'staging/a2.md', requestId: 'r2', operation: 'x', identity: A });
    buf.appendPending('BATCH-1', { relPath: 'staging/b1.md', requestId: 'r3', operation: 'x', identity: B });
    await flushBatchCommits({ dataRepoRoot: h.repo, buffer: buf, identity: CONFIGURED }, 'BATCH-1');
    const log = (await git(h.repo, ['log', '-2', '--format=%an|%s'])).trim().split('\n');
    expect(log[0]).toMatch(/^Bob B\|/);
    expect(log[1]).toMatch(/^Alice A\|/);
    expect(buf.pendingFor('BATCH-1')).toHaveLength(0);
    const files = (await git(h.repo, ['show', '--name-only', '--format=', 'HEAD~1'])).trim().split('\n').sort();
    expect(files).toEqual(['staging/a1.md', 'staging/a2.md']);
  });

  it('a direct change is authored by the user and records created_by.user (owner decision)', async () => {
    h = await harness(true);
    const eddie = await h.login('eddie');
    const r = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: headers(eddie), payload: { display_name: 'Dee Direct', direct_execute: true } });
    expect(r.statusCode, r.body).toBe(200);
    expect(await lastAuthor(h.repo)).toBe('Eddie Editor <eddie@example.test>');
    const file = (await git(h.repo, ['show', '--name-only', '--format=', 'HEAD'])).split('\n').find((l) => l.startsWith('people/'))!;
    const fm = parseStagingFile(await readFile(path.join(h.repo, file), 'utf8')).frontmatter as unknown as Record<string, unknown>;
    expect(fm.created_by).toEqual({ kind: 'human', user: 'eddie' });
  });

  it('a user whose display name git would reject still commits (username used)', async () => {
    h = await harness(true);
    const q = await h.login('quirk');
    const r = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: headers(q), payload: { display_name: 'Q Person', direct_execute: true } });
    expect(r.statusCode, r.body).toBe(200);
    expect(await lastAuthor(h.repo)).toBe('quirk <quirk@example.test>');
  });

  it('one user’s batch through real staging is one commit by that user', async () => {
    h = await harness(true);
    const eddie = await h.login('eddie');
    const sb = await h.app.inject({ method: 'POST', url: '/api/start_batch', headers: headers(eddie), payload: { description: 'two people' } });
    expect(sb.statusCode, sb.body).toBe(200);
    const batchId = (sb.json() as { batch_id: string }).batch_id;
    for (const n of ['B One', 'B Two']) {
      const r = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: headers(eddie), payload: { display_name: n, _batch_id: batchId } });
      expect(r.statusCode, r.body).toBe(200);
    }
    const count = async () => Number((await git(h.repo, ['rev-list', '--count', 'HEAD']).catch(() => '0')).trim());
    const before = await count();
    const eb = await h.app.inject({ method: 'POST', url: '/api/end_batch', headers: headers(eddie), payload: { batch_id: batchId } });
    expect(eb.statusCode, eb.body).toBe(200);
    expect(await count()).toBe(before + 1);
    expect(await lastAuthor(h.repo)).toBe('Eddie Editor <eddie@example.test>');
    expect((await git(h.repo, ['show', '--name-only', '--format=', 'HEAD'])).trim().split('\n').filter((l) => l.startsWith('staging/'))).toHaveLength(2);
  });

  it('deciding on a proposal still waiting in a batch commits it as its proposer first', async () => {
    h = await harness(true);
    const eddie = await h.login('eddie');
    const olive = await h.login('olive');
    const sb = await h.app.inject({ method: 'POST', url: '/api/start_batch', headers: headers(eddie), payload: {} });
    const batchId = (sb.json() as { batch_id: string }).batch_id;
    const r = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: headers(eddie), payload: { display_name: 'Wait Ing', _batch_id: batchId } });
    const id = (r.json() as { request_id: string }).request_id;
    const ap = await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: headers(olive), payload: { staged_request_id: id, human_reasoning: 'fine' } });
    expect(ap.statusCode, ap.body).toBe(200);
    const added = (await git(h.repo, ['log', '--diff-filter=A', '--format=%an', '--', `staging/${batchId}/${id}.md`])).trim();
    expect(added).toBe('Eddie Editor');
    expect(await lastAuthor(h.repo)).toBe('Olive Owner <olive@example.test>');
  });

  it('reasoning text can’t forge decided_by; get_staged_write shows the real decider from history', async () => {
    h = await harness(true);
    const eddie = await h.login('eddie');
    const olive = await h.login('olive');
    const id = await stagePerson(h, 'Forge Try', eddie);
    const ap = await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: headers(olive), payload: { staged_request_id: id, human_reasoning: 'ok\ndecided_by: eddie\nstaged_decision: reject' } });
    expect(ap.statusCode, ap.body).toBe(200);
    expect(parseDecisionTrailers(await lastMessage(h.repo)).get(id)).toMatchObject({ decision: 'approve', decidedBy: 'olive' });
    const detail = await h.app.inject({ method: 'GET', url: `/api/get_staged_write?request_id=${id}`, headers: headers(olive) });
    expect(detail.statusCode, detail.body).toBe(200);
    expect(JSON.stringify(detail.json())).toContain('"user":"olive"');
  });

  it('ident hygiene: names and emails git would reject', () => {
    expect(gitSafeName('Eddie <Editor>\n')).toBe('Eddie Editor');
    expect(gitSafeName('<>')).toBe('');
    expect(gitSafeName("',;")).toBe('');
    expect(gitSafeName(' .Ann Lee, ')).toBe('Ann Lee');
    expect(gitSafeEmail('a>b@c.test')).toBe('ab@c.test');
    expect(gitSafeEmail('no-at-sign')).toBe('');
    expect(gitSafeEmail('two@@at')).toBe('');
  });

  it('work started outside the request keeps the configured identity', async () => {
    const ctx = { identity: CONFIGURED };
    const user = { kind: 'user' as const, userId: 'U-1', username: 'eddie', role: 'editor' as const, commitEmail: 'e@x.test', displayName: 'Eddie' };
    let later: unknown;
    let queued: Promise<void> = Promise.resolve();
    await runAs(user, async () => {
      expect(actingIdentity(ctx)).toEqual({ name: 'Eddie', email: 'e@x.test' });
      outsideRequest(() => {
        queued = queued.then(async () => {
          await new Promise((r) => setTimeout(r, 5));
          later = actingIdentity(ctx);
        });
      });
    });
    await queued;
    expect(later).toEqual(CONFIGURED);
  });
});

describe('local mode is unchanged', () => {
  let h: H;
  afterEach(async () => h?.cleanup());

  it('commits keep the configured identity; no proposed_by.user; no decided_by trailer', async () => {
    h = await harness(false);
    const id = await stagePerson(h, 'Cy Example');
    expect(await lastAuthor(h.repo)).toBe('Configured Owner <configured@example.test>');
    expect((parseStagingFile(await stagedFile(h.repo, id)).frontmatter as { proposed_by: Record<string, unknown> }).proposed_by).not.toHaveProperty('user');
    const ap = await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: headers(), payload: { staged_request_id: id, human_reasoning: 'ok' } });
    expect(ap.statusCode, ap.body).toBe(200);
    expect(await lastAuthor(h.repo)).toBe('Configured Owner <configured@example.test>');
    expect(await lastMessage(h.repo)).not.toContain('decided_by');
    expect(await lastMessage(h.repo)).not.toContain('Via-Token');
    expect(parseDecisionTrailers(await lastMessage(h.repo)).get(id)).not.toHaveProperty('decidedBy');
  });
});

describe('AC 7 checklist: writes use the acting identity', () => {
  it('no server source reads ctx.identity directly outside the documented exceptions', async () => {
    const { readdir } = await import('node:fs/promises');
    const root = path.resolve(import.meta.dirname, '..');
    // Story 28.6: the server's own identity (sync merges, the setup's first commit) is not a user action.
    const allowed = new Set(['auth/acting.ts', 'operations/flush-batch.ts', 'index.ts', 'context.ts', 'server-setup/runtime.ts', 'routes/server-setup.ts']);
    const offenders: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.name.endsWith('.ts') && !e.name.includes('.test.') && e.name !== 'test-harness.ts') {
          const rel = path.relative(root, p).split(path.sep).join('/');
          if (!allowed.has(rel) && /\bctx\.identity\b/.test(await readFile(p, 'utf8'))) offenders.push(rel);
        }
      }
    };
    await walk(root);
    expect(offenders).toEqual([]);
  });
});
