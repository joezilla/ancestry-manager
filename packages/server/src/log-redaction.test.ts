/**
 * Story 35.6 — the leak test: no log line and no 5xx body carries family data
 * (a fixture name, a record id, a path inside the data repo) or a secret (a
 * remote URL's password, an app token), whichever path produced it.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  clearRedactionRoots,
  git,
  GitError,
  redactText,
  gitInit,
  initializeDataRepo,
  registerRedactionRoot,
} from '@ancestry-manager/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { buildApp } from './app.js';
import { buildMcpServer } from './mcp.js';
import { buildDefaultRegistry } from './operations/index.js';
import type { ServerContext } from './context.js';
import { serverLoggerOptions } from './log-redaction.js';
import { registerErrorHandlerPlugin } from './plugins/error-handler.js';
import { registerLoggingPlugin } from './plugins/logging.js';
import { registerRequestIdPlugin } from './plugins/request-id.js';
import { ERROR_TYPES, busyProblem, internalProblem, problem, safeServerProblem, withSafeDetail } from './problem-details.js';
import { crashLine, createServerLogger, redactingChildLoggerFactory, redactLogArgs, safeRedactLogArgs } from './log-redaction.js';
import { buildServerContext } from './context.js';
import { parseBranchName } from './branch/acting-branch.js';
import { sendProblem } from './plugins/error-handler.js';

const NAME = 'Annelie Reppot';
const SURNAME = 'Reppot';
const PERSON = 'P-01JREPP0TANNE11EXAMP1E0000';
const SOURCE = 'S-01JREPP0TANNE11EXAMP1E0001';
const PASSWORD = 'hunter2secret';
const CRED_URL = `https://reppot:${PASSWORD}@git.example.com/family.git`;
const TOKEN = `amt_${'Q'.repeat(43)}`;

/** Everything written to a log (ctx.logger sink + Fastify's stderr). */
const lines: string[] = [];
const sink = new Writable({
  write(chunk: Buffer, _enc, cb) {
    lines.push(chunk.toString());
    cb();
  },
});

function assertClean(texts: string[], dataRepoRoot: string, what: string): void {
  const all = texts.join('\n');
  for (const needle of [SURNAME, PERSON, SOURCE, PASSWORD, TOKEN, dataRepoRoot]) {
    expect(all.includes(needle), `${what} contains ${needle === dataRepoRoot ? 'the data repo path' : needle}`).toBe(false);
  }
}

let dataRepoRoot: string;
let ctx: ServerContext;
let app: FastifyInstance;
let mcpServer: Server;
let client: Client;
let failIndex = false;
let stderrSpy: ReturnType<typeof vi.spyOn>;
const bodies: string[] = [];

beforeAll(async () => {
  stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write);
  dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'redact-leak-'));
  registerRedactionRoot(dataRepoRoot);
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
  const realIndex = await IndexDatabase.openInMemory();
  // A read that fails with an error text full of family data (the unhandled-throw path).
  const index = new Proxy(realIndex, {
    get(target, prop, receiver) {
      const boom = () => new Error(`index failed for ${SOURCE} via ${CRED_URL} ${TOKEN} at ${dataRepoRoot}/people/${PERSON}.md for ${NAME}`);
      if (failIndex && prop === 'db') throw boom();
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        if (failIndex) throw boom();
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const validator = new SchemaValidator();
  await validator.init();
  ctx = {
    dataRepoRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino(serverLoggerOptions('debug'), sink),
    identity: { name: 'Test User', email: 'test@example.com' },
    port: 0,
    now: () => new Date().toISOString(),
  } as ServerContext;
  app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  mcpServer = await buildMcpServer({ ctx, registry: buildDefaultRegistry() });
  const [serverT, clientT] = InMemoryTransport.createLinkedPair();
  await mcpServer.connect(serverT);
  client = new Client({ name: 'leak-test', version: '0.0.1' });
  await client.connect(clientT);
});

afterEach(() => {
  failIndex = false;
});

afterAll(async () => {
  stderrSpy.mockRestore();
  await app.close();
  await client.close();
  await mcpServer.close();
  clearRedactionRoots();
  await rm(dataRepoRoot, { recursive: true, force: true });
});

describe('Story 35.6 — no family data or secrets in logs and 5xx bodies', () => {
  it('request logs carry the route template, never the URL, its query string or ids', async () => {
    lines.length = 0;
    await app.inject({ method: 'GET', url: `/api/search?text=${encodeURIComponent(NAME)}&branch=${SURNAME}` });
    await app.inject({ method: 'GET', url: `/api/get_entity?id=${PERSON}` });
    await app.inject({ method: 'GET', url: `/api/photos/${PERSON}` });
    await app.inject({ method: 'GET', url: `/nothing/${PERSON}?who=${SURNAME}` });
    const logged = lines.join('');
    expect(logged).toContain('"route":"/api/search"');
    expect(logged).toContain('"route":"<not_found>"');
    expect(logged).not.toContain('"url"');
    assertClean(lines, dataRepoRoot, 'request logs');
  });

  it('an unhandled throw on HTTP: generic 500 body, redacted log', async () => {
    lines.length = 0;
    failIndex = true;
    const res = await app.inject({ method: 'GET', url: `/api/search?text=${encodeURIComponent(NAME)}` });
    failIndex = false;
    expect(res.statusCode).toBeGreaterThanOrEqual(500);
    const body = res.json() as { detail: string; type: string; instance: string };
    bodies.push(res.body);
    expect(body.type).toBe(ERROR_TYPES.internal);
    expect(body.detail).toMatch(/^Something went wrong on the server\. The server log has the details under request /);
    expect(body.detail).toContain(body.instance.slice('request:'.length));
    assertClean([res.body], dataRepoRoot, 'the 500 body');
    // The log keeps what an operator needs: the error, redacted (ids as hashes).
    const logged = lines.join('');
    expect(logged).toMatch(/S-#[0-9a-f]{8}/);
    expect(logged).toContain('<data-repo>/people/…');
    for (const needle of [PERSON, SOURCE, PASSWORD, TOKEN, dataRepoRoot]) expect(logged).not.toContain(needle);
  });

  it('an unhandled throw over MCP: generic body, redacted log', async () => {
    lines.length = 0;
    failIndex = true;
    const res = (await client.callTool({ name: 'search', arguments: { text: NAME } })) as { content: Array<{ text: string }>; isError?: boolean };
    failIndex = false;
    expect(res.isError).toBe(true);
    const text = res.content[0]?.text ?? '';
    bodies.push(text);
    const pd = JSON.parse(text) as { status: number; detail: string };
    expect(pd.status).toBe(500);
    expect(pd.detail).toMatch(/^Something went wrong on the server/);
    assertClean([text], dataRepoRoot, 'the MCP 500 body');
    for (const needle of [PERSON, SOURCE, PASSWORD, TOKEN, dataRepoRoot]) expect(lines.join('')).not.toContain(needle);
  });

  it('a git failure: no argv (commit message with a name, identity, path, URL) in the log or the body', async () => {
    const local = Fastify({ logger: { ...serverLoggerOptions('info'), stream: sink } });
    await registerRequestIdPlugin(local);
    await registerLoggingPlugin(local);
    await registerErrorHandlerPlugin(local);
    local.get('/boom', async () => {
      // A real git failure: committing nothing, with family data in every argument.
      await git(dataRepoRoot, ['-c', `user.name=${NAME}`, '-c', `remote.origin.url=${CRED_URL}`, 'commit', '-m', `Add ${NAME} ${PERSON} ${TOKEN}`, '--', `${dataRepoRoot}/people/${PERSON}.md`]);
      return { ok: true };
    });
    lines.length = 0;
    const res = await local.inject({ method: 'GET', url: `/boom?q=${SURNAME}` });
    await local.close();
    expect(res.statusCode).toBe(500);
    bodies.push(res.body);
    assertClean([res.body], dataRepoRoot, 'the git 500 body');
    assertClean(lines, dataRepoRoot, 'the git error log');
    expect(lines.join('')).toContain('"code":"git_failed"');
    expect(lines.join('')).toContain('"subcommand":"commit"');
  });

  it('5xx bodies from any route: internal → generic, others redacted; 4xx unchanged', () => {
    const rid = '01JREQUEST0000000000000000';
    const internal = safeServerProblem({ ...internalProblem(rid, `write failed for ${NAME} at ${dataRepoRoot}/people/${PERSON}.md`), errors: [{ message: NAME }], code: 'x_failed' });
    expect(internal.detail).toBe(`Something went wrong on the server. The server log has the details under request ${rid}.`);
    expect(internal.errors).toBeUndefined();
    expect(internal.code).toBe('x_failed');
    const missing = safeServerProblem(problem({ type: ERROR_TYPES.blob_missing, title: 'Attachment file missing', status: 500, detail: `${PERSON}: the record exists`, requestId: rid }));
    expect(missing.detail).toMatch(/^P-#[0-9a-f]{8}: the record exists$/);
    const busy = safeServerProblem(problem({ type: ERROR_TYPES.busy, title: 'Write queue busy', status: 503, detail: `fetch ${CRED_URL}`, requestId: rid }));
    expect(busy.detail).not.toContain(PASSWORD);
    const hint = safeServerProblem(withSafeDetail(problem({ type: ERROR_TYPES.internal, title: 'x', status: 500, detail: `ssh-keygen failed (ENOENT); is openssh-client installed? ${PERSON}`, requestId: rid })));
    expect(hint.detail).toMatch(/^ssh-keygen failed \(ENOENT\); is openssh-client installed\? P-#[0-9a-f]{8}$/);
    const bad = problem({ type: ERROR_TYPES.validation, title: 'Validation failed', status: 400, detail: `no person named ${NAME}`, requestId: rid });
    expect(safeServerProblem(bad)).toBe(bad);
    bodies.push(JSON.stringify(internal), JSON.stringify(missing), JSON.stringify(busy));
    assertClean(bodies, dataRepoRoot, 'the 5xx bodies');
  });

  it('branch names in bodies: revision syntax is a 400 invalid_branch, not a git error', async () => {
    for (const [url, body] of [
      ['/api/branches/merge', { name: 'main~1' }],
      ['/api/branches/review', { name: 'dev..main', summary: 'x' }],
      ['/api/branches/discard', { name: 'HEAD@{1}', reasoning: 'x' }],
      ['/api/branches', { name: 'x^', title: 'x' }],
      ['/api/branches', { title: 'x', from: 'main~2' }],
    ] as const) {
      const res = await app.inject({ method: 'POST', url, payload: body });
      expect(res.statusCode, `${url} ${JSON.stringify(body)}`).toBe(400);
      expect((res.json() as { code?: string }).code).toBe('invalid_branch');
    }
  });

});

/** Review 35.6 — the leak paths the code review found, each closed with a test. */
describe('Review 35.6 — leak paths found in review', () => {
  const HUMAN = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'leak-test-v1' };

  it('an invented record is written and read by id: no name or raw id in any log line', async () => {
    lines.length = 0;
    const created = await app.inject({ method: 'POST', url: '/api/create_person', headers: { 'content-type': 'application/json', ...HUMAN }, payload: { display_name: NAME, direct_execute: true } });
    expect(created.statusCode).toBe(200);
    const id = (created.json() as { person_id: string }).person_id;
    expect(id).toMatch(/^P-/);
    const read = await app.inject({ method: 'GET', url: `/api/get_entity?id=${id}` });
    expect(read.statusCode).toBe(200);
    expect(read.body).toContain(SURNAME); // the owner reads their own record…
    const mcp = (await client.callTool({ name: 'get_entity', arguments: { id } })) as { isError?: boolean };
    expect(mcp.isError).toBeFalsy();
    const logged = lines.join('');
    expect(logged).not.toContain(id); // …the log never names it
    assertClean(lines, dataRepoRoot, 'logs of a write and reads of a real record');
  });

  it('MCP: a non-branch error while opening the branch is logged and answered generically (never the raw message)', async () => {
    lines.length = 0;
    const saved = ctx.branches;
    (ctx as { branches?: unknown }).branches = {
      main: undefined,
      acquire: async () => {
        throw new GitError('worktree', 128, null, `fatal: '${dataRepoRoot}/people/${PERSON} ${NAME}.md' at ${CRED_URL} ${TOKEN}\nerror: could not lock 'people/${NAME}.md'`);
      },
    };
    try {
      const res = (await client.callTool({ name: 'search', arguments: { text: 'x', branch: 'dev' } })) as { content: Array<{ text: string }>; isError?: boolean };
      expect(res.isError).toBe(true);
      const text = res.content[0]?.text ?? '';
      expect(JSON.parse(text)).toMatchObject({ status: 500, detail: expect.stringMatching(/^Something went wrong on the server/) });
      assertClean([text], dataRepoRoot, 'the MCP branch-open body');
    } finally {
      (ctx as { branches?: unknown }).branches = saved;
    }
    const logged = lines.join('');
    expect(logged).toContain('unhandled MCP tool error');
    expect(logged).toContain('"code":"git_failed"');
    assertClean(lines, dataRepoRoot, 'the MCP branch-open log');
  });

  it('child-logger bindings are redacted (ctx logger and Fastify request loggers)', async () => {
    lines.length = 0;
    const logger = createServerLogger('info', sink);
    logger.child({ entity_id: PERSON, path: `${dataRepoRoot}/people/x.md` }).child({ url: `/api/search?q=${SURNAME}` }).info('bound');
    const logged = lines.join('');
    expect(logged).toContain('"msg":"bound"');
    expect(logged).toMatch(/P-#[0-9a-f]{8}/);
    assertClean(lines, dataRepoRoot, 'child bindings');
    // Fastify's request loggers are built through the redacting factory (app.ts).
    lines.length = 0;
    const fastifyRoot = pino(serverLoggerOptions('info'), sink);
    redactingChildLoggerFactory.call(app, fastifyRoot as never, { reqId: PERSON, path: `${dataRepoRoot}/people/x.md` }, {}, {} as never).info('request child');
    expect(lines.join('')).toContain('request child');
    assertClean(lines, dataRepoRoot, 'request child bindings');
  });

  it('an Error logged alone keeps a message; a throwing getter never turns a log call into an error', () => {
    const args = redactLogArgs([new Error(`read ${PERSON} failed`)]);
    expect(args[1]).toBe(redactText(`read ${PERSON} failed`));
    const hostile = { get boom(): string {
      throw new Error('getter');
    } };
    expect(() => safeRedactLogArgs([hostile, `msg ${PERSON}`])).not.toThrow();
    expect(safeRedactLogArgs([hostile, `msg ${PERSON}`])).toEqual([{ redaction_failed: true }, redactText(`msg ${PERSON}`)]);
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    lines.length = 0;
    const logger = createServerLogger('info', sink);
    expect(() => logger.error({ p: revoked.proxy }, 'after a revoked proxy')).not.toThrow();
    expect(lines.join('')).toContain('redaction_failed');
  });

  it('5xx bodies: the safe-detail mark survives a copy; only caller-facing types keep a detail; their extensions stay', () => {
    const rid = '01JREQUEST0000000000000000';
    const hint = withSafeDetail(problem({ type: ERROR_TYPES.internal, title: 'Deploy key not created', status: 500, detail: 'ssh-keygen failed (ENOENT); is openssh-client installed?', requestId: rid }));
    expect(safeServerProblem({ ...hint, code: 'deploy_key' }).detail).toBe('ssh-keygen failed (ENOENT); is openssh-client installed?');
    // A 500 of another type built from error text is generic too (allowlist, not denylist).
    const conflict = safeServerProblem(problem({ type: ERROR_TYPES.conflict, title: 'Conflict', status: 500, detail: `write of ${NAME} failed`, requestId: rid }));
    expect(conflict.detail).toBe(`Something went wrong on the server. The server log has the details under request ${rid}.`);
    // Retry hints and links of the caller-facing types stay as the code set them.
    const unavailable = safeServerProblem(problem({ type: ERROR_TYPES.blob_unavailable, title: 'File storage unavailable', status: 503, detail: `x ${PERSON}`, requestId: rid, extras: { retry_after_seconds: 30 } }));
    expect(unavailable.retry_after_seconds).toBe(30);
    expect(unavailable.detail).toBe(redactText(`x ${PERSON}`));
    expect(unavailable.detail).not.toContain(PERSON);
  });

  it('one server_error_response per 5xx: not after an unhandled throw, warn for busy, none for setup answers', async () => {
    const local = Fastify({ logger: { ...serverLoggerOptions('info'), stream: sink } });
    await registerRequestIdPlugin(local);
    await registerErrorHandlerPlugin(local);
    local.get('/throw', async () => {
      throw new Error('boom');
    });
    local.get('/busy', async (request, reply) => {
      sendProblem(reply, busyProblem(request.requestId, 6000));
      return reply;
    });
    local.get('/setup', async (request, reply) => {
      sendProblem(reply, problem({ type: ERROR_TYPES.server_setup_required, title: 'Server setup required', status: 503, detail: 'Finish setting up the server first.', requestId: request.requestId }));
      return reply;
    });
    const count = (msg: string) => lines.filter((l) => l.includes(`"msg":"${msg}"`));
    lines.length = 0;
    expect((await local.inject({ url: '/throw' })).statusCode).toBe(500);
    expect(count('unhandled server error')).toHaveLength(1);
    expect(count('server_error_response')).toHaveLength(0);
    lines.length = 0;
    expect((await local.inject({ url: '/busy' })).statusCode).toBe(503);
    expect(count('server_error_response').map((l) => (JSON.parse(l) as { level: number }).level)).toEqual([40]);
    lines.length = 0;
    expect((await local.inject({ url: '/setup' })).statusCode).toBe(503);
    expect(count('server_error_response')).toHaveLength(0);
    await local.close();
  });

  it('branch names: headers, queries and tool arguments follow the same rule as bodies; long existing names pass', async () => {
    const long = `${'outside/'.repeat(30)}${'y'.repeat(60)}`;
    expect(parseBranchName(long)).toBe(long);
    expect(parseBranchName(encodeURIComponent('anna\u00a0reppot'), { encoded: true })).toBe('anna\u00a0reppot');
    for (const bad of ['main~1', 'a..b', 'x@{1}', 'HEAD', '@', '.x', 'x.']) expect(() => parseBranchName(bad), bad).toThrow(/not a branch name/);
    // A body name over the old 100-character cap reaches the branch lookup (404), not a 400.
    const res = await app.inject({ method: 'POST', url: '/api/branches/discard', payload: { name: `feature/${'a'.repeat(150)}`, reasoning: 'x' } });
    expect((res.json() as { code?: string }).code).not.toBe('invalid_branch');
  });

  it('buildServerContext registers the data repo, its real path and the state folder as roots', async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'redact-wiring-'));
    const repo = path.join(base, 'data');
    await (await import('node:fs/promises')).mkdir(repo, { recursive: true });
    await gitInit(repo);
    clearRedactionRoots();
    const wired = await buildServerContext({ dataRepoRoot: repo, blobStoreConfig: null, port: 0, logger: createServerLogger('info', sink) });
    try {
      const { realpathSync } = await import('node:fs');
      expect(redactText(`open ${repo}/people/x.md`)).toBe('open <data-repo>/people/…');
      expect(redactText(`open ${realpathSync(repo)}/people/x.md`)).toBe('open <data-repo>/people/…');
      expect(redactText(`open ${repo}/.ancestry-manager-state/index.db`)).toBe('open <state>/index.db');
    } finally {
      wired.releaseLock?.();
      wired.index.close();
      clearRedactionRoots();
      registerRedactionRoot(dataRepoRoot);
      await rm(base, { recursive: true, force: true });
    }
  });

  it('a crash line (bootstrap failure, uncaught exception) is the redacted error', () => {
    const err = new GitError('clone', 128, null, `fatal: '${dataRepoRoot}/people/${NAME}.md' ${CRED_URL}`);
    const line = crashLine('bootstrap failed', err);
    expect(line).toMatch(/^bootstrap failed: \{"type":"GitError"/);
    assertClean([line], dataRepoRoot, 'the crash line');
    const known = Object.assign(new Error(`data_repo_root ${dataRepoRoot}/x is not a folder`), { name: 'SettingsError' });
    expect(crashLine('bootstrap failed', known, { plain: true })).toBe('bootstrap failed: data_repo_root <data-repo>/…');
  });
});

