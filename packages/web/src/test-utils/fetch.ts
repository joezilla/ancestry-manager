/**
 * Typed fetch handlers for web tests: stub `fetch` by route instead of
 * replacing the app's own `api/*` modules, so a test runs the real API client
 * (headers, request ids, problem details, branch parameter) and states the
 * server's answer in the type the client expects.
 *
 *   const api = mockFetch({
 *     'GET /api/settings/mcp': () => reply<McpHttpStatus>(status()),
 *     'PUT /api/settings/mcp': ({ body }) => reply<McpHttpStatus>(…),
 *   });
 *   …
 *   expect(api.calls.map((c) => c.route)).toEqual(['GET /api/settings/mcp']);
 *
 * Keys match the method and the path without the query string (`call.query`
 * has it). A route with no handler answers 404 problem details and is
 * recorded in `unhandled`; unless `{ allowUnhandled: true }` is passed, the
 * test fails when it ends with an unhandled request (a client that moved to
 * another route must not pass because the screen treats 404 as "absent").
 * `mockFetch` replaces `fetch` and puts the previous one back when the test
 * ends (or on `api.restore()`, which touches nothing but `fetch`).
 */
import { onTestFinished, vi, type Mock } from 'vitest';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type RouteKey = `${Method} /${string}`;

/** One request the code under test made. */
export interface FetchCall {
  route: RouteKey;
  method: Method;
  /** The URL as the client passed it (path and query). */
  url: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  /** The JSON body parsed, the raw body when it is not JSON, or undefined. */
  body: unknown;
}

/** A typed answer: the body is checked against `T` where the handler is written. */
export interface Reply<T> {
  readonly __reply: true;
  status: number;
  body: T;
  headers?: Record<string, string>;
}

export type Handler = (call: FetchCall) => Reply<unknown> | Response | Promise<Reply<unknown> | Response>;

/** A request id the client accepts (a ULID), echoed on every stubbed answer. */
export const TEST_REQUEST_ID = '01HXTESTREQUEST00000000000';

export function reply<T>(body: T, status = 200, headers?: Record<string, string>): Reply<T> {
  return { __reply: true, status, body, ...(headers ? { headers } : {}) };
}

/** An RFC 7807 problem answer, as the server sends it. */
export function problem(status: number, title: string, extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ type: 'about:blank', title, status, instance: `request:${TEST_REQUEST_ID}`, ...extra }), {
    status,
    headers: { 'content-type': 'application/problem+json', 'x-request-id': TEST_REQUEST_ID },
  });
}

/** Statuses a Response may not carry a body with. */
const NULL_BODY = new Set([101, 103, 204, 205, 304]);

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(NULL_BODY.has(status) ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': TEST_REQUEST_ID, ...headers },
  });
}

function parseText(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The body as the handler sees it: JSON parsed, other text as text, FormData/Blob as given. */
async function readBody(input: RequestInfo | URL, init: RequestInit | undefined): Promise<unknown> {
  if (init?.body !== undefined && init.body !== null) return typeof init.body === 'string' ? parseText(init.body) : init.body;
  if (input instanceof Request && input.body !== null) return parseText(await input.clone().text());
  return undefined;
}

function readHeaders(input: RequestInfo | URL, init: RequestInit | undefined): Headers {
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
  return headers;
}

export interface FetchStub {
  fetch: Mock;
  calls: FetchCall[];
  /** Requests no handler matched (each answered 404). */
  unhandled: FetchCall[];
  /** Add or replace handlers (e.g. a later answer for the same route). */
  on: (handlers: Partial<Record<RouteKey, Handler>>) => void;
  /** Calls to one route. */
  callsTo: (route: RouteKey) => FetchCall[];
  /** Put the previous `fetch` back (other stubbed globals stay). */
  restore: () => void;
}

export interface MockFetchOptions {
  /** Let the test end with unhandled requests (it then checks `unhandled` itself). */
  allowUnhandled?: boolean;
}

export function mockFetch(initial: Partial<Record<RouteKey, Handler>> = {}, opts: MockFetchOptions = {}): FetchStub {
  const handlers = new Map<string, Handler>(Object.entries(initial) as Array<[string, Handler]>);
  const calls: FetchCall[] = [];
  const unhandled: FetchCall[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(url, 'http://localhost');
    const method = ((init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()) as Method;
    const route = `${method} ${parsed.pathname}` as RouteKey;
    const call: FetchCall = { route, method, url, path: parsed.pathname, query: parsed.searchParams, headers: readHeaders(input, init), body: await readBody(input, init) };
    calls.push(call);
    const handler = handlers.get(route);
    if (!handler) {
      unhandled.push(call);
      return problem(404, `No test handler for ${route}`);
    }
    const out = await handler(call);
    return out instanceof Response ? out : jsonResponse(out.body, out.status, out.headers);
  });
  const previous = globalThis.fetch;
  let installed = true;
  const restore = () => {
    if (!installed) return;
    installed = false;
    if (globalThis.fetch === fetch) globalThis.fetch = previous;
  };
  globalThis.fetch = fetch as unknown as typeof globalThis.fetch;
  // Called from a test or a beforeEach: checked and undone when that test ends.
  onTestFinished(() => {
    restore();
    if (!opts.allowUnhandled && unhandled.length > 0) {
      throw new Error(`mockFetch: no handler for ${unhandled.map((c) => `${c.route}${c.query.size ? `?${c.query}` : ''}`).join(', ')}`);
    }
  });
  return {
    fetch,
    calls,
    unhandled,
    on: (more) => {
      for (const [k, h] of Object.entries(more)) if (h) handlers.set(k, h);
    },
    callsTo: (route) => calls.filter((c) => c.route === route),
    restore,
  };
}
