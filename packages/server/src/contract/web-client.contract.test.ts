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
 * must be there with the right kind; optional ones may be absent).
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

/** `fetch` for the web client: the request goes to `app.inject`, the answer comes back as a Response. */
function bridge(target: FastifyInstance) {
  return async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    // A browser on the local server always sends its Host.
    const headers = { host: '127.0.0.1:3000', ...Object.fromEntries(new Headers(init.headers).entries()) };
    const res = await target.inject({
      method: (init.method ?? 'GET') as 'GET',
      url,
      headers,
      ...(typeof init.body === 'string' ? { payload: init.body } : {}),
    });
    const out = new Headers();
    for (const [k, v] of Object.entries(res.headers)) {
      if (v === undefined) continue;
      for (const one of Array.isArray(v) ? v : [v]) out.append(k, String(one));
    }
    return new Response(res.statusCode === 204 || res.statusCode === 304 ? null : res.rawPayload, { status: res.statusCode, headers: out });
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
    expectShape(data, { ok: 'boolean', version: 'string', 'build?': 'object', 'branch?': ['string', 'null'], 'status?': 'string', 'server_mode?': 'boolean', blob_store: 'object' }, 'health');
    expect(data.ok).toBe(true);
    expectShape(data.blob_store, { configured: 'boolean', 'driver?': 'string', 'outbox?': 'object', 'outbox_error?': 'string' }, 'health.blob_store');
    if (data.build) expectShape(data.build, { revision: ['string', 'null'], built_at: ['string', 'null'], started_at: 'string' }, 'health.build');
    if (data.status !== undefined) expect(['starting', 'setup-required', 'ready']).toContain(data.status);
  });

  it('MCP settings: every field McpHttpStatus declares', async () => {
    const { data } = await getMcpSettings();
    expectShape(data, { http: 'object', token: 'object', stdio: 'object' }, 'mcp');
    expectShape(data.http, { enabled: 'boolean', locked_by_environment: 'boolean', path: 'string', host: 'string', port: 'number', network_exposed: 'boolean' }, 'mcp.http');
    expect(data.http.path).toBe('/mcp');
    expectShape(data.token, { configured: 'boolean', source: ['string', 'null'], hint: ['string', 'null'], created_at: ['string', 'null'] }, 'mcp.token');
    expectShape(data.stdio, { enabled: 'boolean' }, 'mcp.stdio');
  });

  it('the web app creates a person at once; lists, reads and names it with the shapes the screens use', async () => {
    const created = await createPerson({ display_name: 'Greta Reppot', direct_execute: true } as Parameters<typeof createPerson>[0]);
    expectShape(created.data, { person_id: 'string', status: 'string' }, 'create_person');
    expect(created.data).toMatchObject({ status: 'created' });
    const id = (created.data as { person_id: string }).person_id;
    expect(id).toMatch(/^P-/);

    const list = await getPeopleList();
    expectShape(list.data, { rows: 'array', total: 'number' }, 'query');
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
      },
      'query.rows[]',
    );
    expect(row!.created_by_kind).toBe('human');

    const person = await getPersonById(id);
    expectShape(person.data, { frontmatter: 'object', body: 'string' }, 'get_entity');
    expectShape(person.data.frontmatter, { id: 'string', type: 'string', display_name: 'string', created: 'string', updated: 'string', created_by: 'object', updated_by: 'object' }, 'get_entity.frontmatter');
    expect(person.data.frontmatter.display_name).toBe('Greta Reppot');

    const names = await resolveNames([id, 'P-01KS0000000000000000000099']);
    expectShape(names.data, { names: 'object' }, 'resolve_names');
    expect(names.data.names[id]).toBe('Greta Reppot');
  });

  it('a staged proposal: the review queue list and detail shapes', async () => {
    const staged = await createPerson({ display_name: 'Otto Reppot' } as Parameters<typeof createPerson>[0]);
    expectShape(staged.data, { request_id: 'string', status: 'string' }, 'create_person (staged)');
    expect(staged.data.status).toBe('staged');
    const requestId = (staged.data as { request_id: string }).request_id;

    const queue = await listStagedWrites({ status: ['proposed'] });
    expectShape(queue.data, { rows: 'array', total: 'number' }, 'list_staged_writes');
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
    expect(item!.status).toBe('proposed');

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
    expectShape(main, { name: 'string', ahead: 'number', behind: 'number', open: 'boolean', 'title?': ['string', 'null'], 'kind?': 'string', 'yours?': 'boolean' }, 'branches[]');
  });

  it('an error arrives as ApiError with problem details the screens show', async () => {
    const err = await getPersonById('P-01KS0000000000000000000099').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const problem = (err as ApiError).problem;
    expectShape(problem, { type: 'string', title: 'string', status: 'number', 'detail?': 'string', instance: 'string' }, 'problem');
    expect(problem.status).toBe(404);
  });
});
