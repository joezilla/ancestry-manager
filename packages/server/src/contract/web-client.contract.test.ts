import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, type Harness } from '../mcp-tools/test-harness.js';
import { resolveHttpExposure } from '../transport/http-exposure.js';
import { McpHttpSettings } from '../settings/mcp-http-settings.js';
// The web app's own API clients, unchanged: the same code the browser runs.
import { ApiError } from '../../../web/src/api/types';
import { getHealth } from '../../../web/src/api/health';
import { getMcpSettings } from '../../../web/src/api/settings';
import { resolveNames } from '../../../web/src/api/names';
import { createPerson, getPeopleList, getPersonById, getStagedWrite, listStagedWrites } from '../../../web/src/api/entities';
import { getBranches } from '../../../web/src/api/branches';

/**
 * Client/server contract: the web app's API clients (packages/web/src/api)
 * driven against the real Fastify app through `inject`, with `fetch` bridged
 * to it. The web tests stub fetch with shapes they write themselves, so
 * nothing else notices when a route renames or drops a field the screens
 * read. Each check lists the fields its web type declares (required ones
 * must be there with the right kind; optional ones may be absent). A field the
 * web type marks optional but this server always sends is listed as required
 * (noted beside it), so renaming it on the server fails here.
 */

type Kind = 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null';
const kindOf = (v: unknown): Kind => (v === null ? 'null' : Array.isArray(v) ? 'array' : (typeof v as Kind));

/** `shape` mirrors a web type: field → allowed kinds; a trailing `?` on the name marks it optional. */
function expectShape(value: unknown, shape: Record<string, Kind | Kind[]>, where: string): void {
  expect(kindOf(value), where).toBe('object');
  const obj = value as Record<string, unknown>;
  for (const [rawKey, kinds] of Object.entries(shape)) {
    const optional = rawKey.endsWith('?');
    const key = optional ? rawKey.slice(0, -1) : rawKey;
    const allowed = Array.isArray(kinds) ? kinds : [kinds];
    if (!(key in obj) || obj[key] === undefined) {
      expect(optional, `${where}.${key} is missing`).toBe(true);
      continue;
    }
    expect(allowed, `${where}.${key} is ${kindOf(obj[key])}`).toContain(kindOf(obj[key]));
  }
}

let h: Harness;
let app: FastifyInstance;

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * `fetch` for the web client: a request to `/api/…` goes to `app.inject`, the
 * answer comes back as a Response. Anything else (another origin, a body the
 * bridge cannot pass on) throws, so no request is quietly answered wrong.
 */
function bridge(target: FastifyInstance) {
  return async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    if (input instanceof Request) throw new Error('contract bridge: pass the URL and init, not a Request');
    const url = input instanceof URL ? input.toString() : input;
    if (!url.startsWith('/api/')) throw new Error(`contract bridge: only /api/ requests reach the app, not ${url}`);
    const method = (init.method ?? 'GET').toUpperCase();
    if (!METHODS.has(method)) throw new Error(`contract bridge: method ${method}`);
    if (init.body !== undefined && init.body !== null && typeof init.body !== 'string') {
      throw new Error('contract bridge: only string (JSON) bodies are passed on; add support before testing an upload');
    }
    // A browser on the local server always sends its Host.
    const headers = { host: '127.0.0.1:3000', ...Object.fromEntries(new Headers(init.headers).entries()) };
    const res = await target.inject({
      method: method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      url,
      headers,
      ...(typeof init.body === 'string' ? { payload: init.body } : {}),
    });
    const out = new Headers();
    for (const [k, v] of Object.entries(res.headers)) {
      if (v === undefined) continue;
      for (const one of Array.isArray(v) ? v : [v]) out.append(k, String(one));
    }
    const nullBody = [101, 103, 204, 205, 304].includes(res.statusCode);
    return new Response(nullBody ? null : res.rawPayload, { status: res.statusCode, headers: out });
  };
}

beforeAll(async () => {
  h = await makeHarness();
  const exposure = resolveHttpExposure({});
  const mcpSettings = await McpHttpSettings.load({ dataRepoRoot: h.ctx.dataRepoRoot, exposure, port: 3000, now: h.ctx.now });
  app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry(), exposure, mcpSettings });
  await app.ready();
  vi.stubGlobal('fetch', bridge(app));
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await app.close();
  await h.close();
});

describe('web API clients against the real server (contract)', () => {
  it('health: the fields the shell and the upload chip read', async () => {
    const { data, request_id } = await getHealth();
    expect(request_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    // build, branch, status and server_mode are optional in the web type; this server always sends them.
    expectShape(data, { ok: 'boolean', version: 'string', build: 'object', branch: ['string', 'null'], status: 'string', server_mode: 'boolean', blob_store: 'object' }, 'health');
    expect(data).toMatchObject({ ok: true, branch: 'main', status: 'ready', server_mode: false });
    expectShape(data.blob_store, { configured: 'boolean', 'driver?': 'string', 'outbox?': 'object', 'outbox_error?': 'string' }, 'health.blob_store');
    expect(data.blob_store.configured).toBe(false);
    expectShape(data.build, { revision: ['string', 'null'], built_at: ['string', 'null'], started_at: 'string' }, 'health.build');
  });

  it('MCP settings: every field McpHttpStatus declares', async () => {
    const { data } = await getMcpSettings();
    expectShape(data, { http: 'object', token: 'object', stdio: 'object', 'auth_mode?': 'boolean' }, 'mcp');
    expect(data.auth_mode, 'local mode: no auth_mode').toBeUndefined();
    expectShape(data.http, { enabled: 'boolean', locked_by_environment: 'boolean', path: 'string', host: 'string', port: 'number', network_exposed: 'boolean' }, 'mcp.http');
    expect(data.http).toMatchObject({ path: '/mcp', port: 3000 });
    expectShape(data.token, { configured: 'boolean', source: ['string', 'null'], hint: ['string', 'null'], created_at: ['string', 'null'] }, 'mcp.token');
    expectShape(data.stdio, { enabled: 'boolean' }, 'mcp.stdio');
  });

  it('the web app creates a person at once; lists, reads and names it with the shapes the screens use', async () => {
    const created = await createPerson({ display_name: 'Greta Reppot', direct_execute: true });
    expectShape(created.data, { person_id: 'string', status: 'string' }, 'create_person');
    expect(created.data).toMatchObject({ status: 'created' });
    const id = (created.data as { person_id: string }).person_id;
    expect(id).toMatch(/^P-/);

    const list = await getPeopleList();
    expectShape(list.data, { rows: 'array', total: 'number' }, 'query');
    expect(list.data.total).toBeGreaterThanOrEqual(1);
    const row = list.data.rows.find((r) => r.id === id);
    expect(row, 'the new person is listed').toBeDefined();
    expectShape(
      row,
      {
        id: 'string',
        type: 'string',
        schema_version: 'number',
        display_name: ['string', 'null'],
        visibility: 'string',
        created: 'string',
        updated: 'string',
        created_by_kind: 'string',
        created_by_agent: ['string', 'null'],
        updated_by_kind: 'string',
        updated_by_agent: ['string', 'null'],
        ancestry_record_id: ['string', 'null'],
        file_path: 'string',
        source_type: ['string', 'null'],
        tags: 'array',
      },
      'query.rows[]',
    );
    expect(row).toMatchObject({ type: 'person', display_name: 'Greta Reppot', created_by_kind: 'human', tags: [] });

    const person = await getPersonById(id);
    expectShape(person.data, { frontmatter: 'object', body: 'string' }, 'get_entity');
    expectShape(person.data.frontmatter, { id: 'string', type: 'string', display_name: 'string', created: 'string', updated: 'string', created_by: 'object', updated_by: 'object' }, 'get_entity.frontmatter');
    expect(person.data.frontmatter.display_name).toBe('Greta Reppot');

    const names = await resolveNames([id, 'P-01KS0000000000000000000099']);
    expectShape(names.data, { names: 'object' }, 'resolve_names');
    expect(names.data.names[id]).toBe('Greta Reppot');
  });

  it('a staged proposal: the review queue list and detail shapes', async () => {
    const staged = await createPerson({ display_name: 'Otto Reppot' });
    expectShape(staged.data, { request_id: 'string', status: 'string' }, 'create_person (staged)');
    expect(staged.data.status).toBe('staged');
    const requestId = (staged.data as { request_id: string }).request_id;

    const queue = await listStagedWrites({ status: ['proposed'] });
    expectShape(queue.data, { rows: 'array', total: 'number' }, 'list_staged_writes');
    expect(queue.data.total).toBeGreaterThanOrEqual(1);
    const item = queue.data.rows.find((r) => r.request_id === requestId);
    expect(item, 'the proposal is in the queue').toBeDefined();
    expectShape(
      item,
      {
        request_id: 'string',
        batch_id: 'string',
        status: 'string',
        proposed_by_agent: 'string',
        proposed_at: 'string',
        target_entity: ['string', 'null'],
        'target_name?': ['string', 'null'],
        operation: 'string',
        file_path: 'string',
        surety: ['string', 'null'],
      },
      'list_staged_writes.rows[]',
    );
    expect(item).toMatchObject({ status: 'proposed', operation: 'create_person', target_entity: null });
    expect(item!.proposed_by_agent.length).toBeGreaterThan(0);

    const detail = await getStagedWrite(requestId);
    expectShape(
      detail.data,
      {
        request_id: 'string',
        batch_id: 'string',
        status: 'string',
        proposed_by: 'object',
        proposed_at: 'string',
        target_entity: ['string', 'null'],
        'target_name?': ['string', 'null'],
        'names?': 'object',
        operation: 'string',
        payload: 'object',
        human_decision: ['string', 'null'],
        human_reasoning: ['string', 'null'],
        updated: 'string',
        updated_by: 'object',
        body: 'string',
        file_path: 'string',
      },
      'get_staged_write',
    );
    expectShape(detail.data.proposed_by, { kind: 'string', model: 'string', version: 'string', prompt_template_id: 'string' }, 'get_staged_write.proposed_by');
  });

  it('branches: the list the branch switcher reads', async () => {
    const { data } = await getBranches();
    expectShape(data, { branches: 'array' }, 'branches');
    const main = data.branches.find((b) => b.name === 'main');
    expect(main).toBeDefined();
    expectShape(
      main,
      {
        name: 'string',
        ahead: 'number',
        behind: 'number',
        open: 'boolean',
        'title?': ['string', 'null'],
        'purpose?': ['string', 'null'],
        'kind?': 'string',
        'opened_by?': ['string', 'null'],
        'review?': ['object', 'null'],
        'pending_proposals?': 'number',
        'yours?': 'boolean',
      },
      'branches[]',
    );
    expect(main).toMatchObject({ ahead: 0, behind: 0 });
  });

  it('an error arrives as ApiError with problem details the screens show', async () => {
    const err = await getPersonById('P-01KS0000000000000000000099').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const problem = (err as ApiError).problem;
    expectShape(problem, { type: 'string', title: 'string', status: 'number', 'detail?': 'string', instance: 'string' }, 'problem');
    expect(problem.status).toBe(404);
  });
});
