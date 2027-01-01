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
import { ERROR_TYPES, internalProblem, problem, safeServerProblem, withSafeDetail } from './problem-details.js';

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
      const boom = () => new Error(`index failed at ${dataRepoRoot}/people/${PERSON}.md (${SOURCE}) for ${NAME} via ${CRED_URL} ${TOKEN}`);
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
