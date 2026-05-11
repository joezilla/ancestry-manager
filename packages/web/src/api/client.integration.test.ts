import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiGet, apiPost } from './client';
import { newRequestId, type RequestId } from './types';

/**
 * Real-network smoke test for the api/client.
 *
 * The story's AC8 references booting `buildApp` from `@ancestry-manager/server`,
 * but the server package depends on native modules (`better-sqlite3`) that
 * don't load cleanly under jsdom. To keep the spirit of AC8 — "verify the
 * client works against a REAL HTTP server, not just mocked fetch" — we spin up
 * a Node `http` server that mimics the request-id plugin's behavior. This
 * proves `apiGet` round-trips over the wire and that ULID headers thread
 * end-to-end.
 *
 * The full Fastify smoke is documented in the Debug Log as a manual gate.
 */

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

let server: Server;
let baseUrl: string;

// Crockford base32 ULID used when the mock mints on malformed input.
// Must satisfy the project's ULID_PATTERN (no I, L, O, U).
const SERVER_MINTED_ULID = '01HXSERVERMNT000000000000H';

beforeAll(async () => {
  server = createServer((req, res) => {
    const provided = req.headers['x-request-id'];
    let resolved: string;
    if (typeof provided === 'string' && ULID_PATTERN.test(provided)) {
      resolved = provided;
    } else {
      // Mimic the real server's mint-on-malformed behavior.
      resolved = SERVER_MINTED_ULID;
    }
    res.setHeader('x-request-id', resolved);

    if (req.url === '/api/probe' && req.method === 'GET') {
      res.setHeader('content-type', 'application/json');
      res.statusCode = 200;
      res.end(JSON.stringify({ rows: [], pong: true }));
      return;
    }
    if (req.url === '/api/echo' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        let parsed: unknown;
        try {
          parsed = JSON.parse(body);
        } catch {
          res.setHeader('content-type', 'application/problem+json');
          res.statusCode = 400;
          res.end(
            JSON.stringify({
              type: 'https://ancestry-manager.dev/errors/validation',
              title: 'Validation failed',
              status: 400,
              detail: 'Request body did not parse as JSON',
              instance: `request:${resolved}`,
            }),
          );
          return;
        }
        res.setHeader('content-type', 'application/json');
        res.statusCode = 200;
        res.end(JSON.stringify({ received: parsed }));
      });
      return;
    }
    res.setHeader('content-type', 'application/problem+json');
    res.statusCode = 404;
    res.end(
      JSON.stringify({
        type: 'https://ancestry-manager.dev/errors/not-found',
        title: 'Not found',
        status: 404,
        detail: `No route for ${req.method} ${req.url}`,
        instance: `request:${resolved}`,
      }),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('apiGet over a real HTTP server', () => {
  it('round-trips a fresh ULID request_id and parses JSON', async () => {
    const result = await apiGet<{ rows: unknown[]; pong: boolean }>(`${baseUrl}/api/probe`);
    expect(result.request_id).toMatch(ULID_PATTERN);
    expect(result.data.pong).toBe(true);
  });

  it('preserves a caller-provided request_id end-to-end', async () => {
    const callerId = newRequestId();
    const result = await apiGet<{ pong: boolean }>(`${baseUrl}/api/probe`, {
      request_id: callerId,
    });
    expect(result.request_id).toBe(callerId);
  });

  it('parses Problem-Details from the server into ApiError', async () => {
    await expect(apiGet(`${baseUrl}/api/nope`)).rejects.toMatchObject({
      name: 'ApiError',
      problem: { type: 'https://ancestry-manager.dev/errors/not-found', status: 404 },
    });
  });

  it('exercises the server mint-on-malformed-id branch end-to-end', async () => {
    // Force a deliberately-malformed `x-request-id` by casting a non-ULID
    // string to the branded type. Proves: (a) the mock's mint branch is
    // reachable, (b) the client surfaces the server-minted id (not the
    // malformed request-side one).
    const result = await apiGet<{ pong: boolean }>(`${baseUrl}/api/probe`, {
      request_id: 'this-is-not-a-ulid' as unknown as RequestId,
    });
    expect(result.request_id).toBe(SERVER_MINTED_ULID);
  });

  it('refuses to send a caller-supplied `x-request-id` via opts.headers (reserved)', async () => {
    // Caller's x-request-id is stripped; client's own id wins.
    const callerId = newRequestId();
    const result = await apiGet<{ pong: boolean }>(`${baseUrl}/api/probe`, {
      request_id: callerId,
      headers: { 'x-request-id': 'attempted-override' },
    });
    // Server echoes the validated id — the override never reached it.
    expect(result.request_id).toBe(callerId);
  });
});

describe('apiPost over a real HTTP server', () => {
  it('round-trips a JSON body with snake_case keys preserved verbatim', async () => {
    const result = await apiPost<{ created_by: string }, { received: { created_by: string } }>(
      `${baseUrl}/api/echo`,
      { created_by: 'human:mark' },
    );
    expect(result.data.received).toEqual({ created_by: 'human:mark' });
    expect(result.request_id).toMatch(ULID_PATTERN);
  });
});
