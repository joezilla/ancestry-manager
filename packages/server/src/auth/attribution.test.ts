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
import { gitSafeName } from './acting.js';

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

  it('gitSafeName strips <, > and control characters', () => {
    expect(gitSafeName('Eddie <Editor>\n')).toBe('Eddie Editor');
    expect(gitSafeName('<>')).toBe('');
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
    expect(parseDecisionTrailers(await lastMessage(h.repo)).get(id)).not.toHaveProperty('decidedBy');
  });
});
