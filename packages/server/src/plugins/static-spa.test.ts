import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isNeverSpaPath, registerStaticSpaPlugin } from './static-spa.js';
import { registerRequestIdPlugin } from './request-id.js';

/**
 * Tests exercise the REAL `registerStaticSpaPlugin` against a tmpdir-backed
 * dist fixture (`STATIC_SPA_ROOT` env override). Earlier impl had inline
 * copies of the plugin's setNotFoundHandler — those tested the test, not
 * the plugin.
 */
describe('static-spa plugin', () => {
  let app: FastifyInstance;
  let distRoot: string;
  let workspaceRoot: string;
  let envBackup: NodeJS.ProcessEnv;

  beforeEach(async () => {
    envBackup = { ...process.env };
    delete process.env.STATIC_SPA_DISABLED;
    delete process.env.STATIC_SPA_ROOT;
    delete process.env.STATIC_SPA_REQUIRED;
    delete process.env.NODE_ENV;

    app = Fastify({ logger: false });
    workspaceRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-spa-test-'));
    distRoot = path.join(workspaceRoot, 'dist');
    await mkdir(distRoot, { recursive: true });
    await writeFile(
      path.join(distRoot, 'index.html'),
      '<!doctype html><title>spa</title><body>SPA</body>',
      'utf8',
    );
    await writeFile(path.join(distRoot, 'real-asset.css'), 'body { color: red; }', 'utf8');
  });

  afterEach(async () => {
    process.env = envBackup;
    await app.close();
    await rm(workspaceRoot, { recursive: true, force: true });
  });

  describe('disable / skip branches', () => {
    it('disables when STATIC_SPA_DISABLED=1', async () => {
      process.env.STATIC_SPA_DISABLED = '1';
      process.env.STATIC_SPA_ROOT = distRoot;
      await registerRequestIdPlugin(app);
      await registerStaticSpaPlugin(app);
      const response = await app.inject({ method: 'GET', url: '/' });
      expect(response.statusCode).toBe(404);
    });

    it('disables when STATIC_SPA_DISABLED accepts truthy strings (true|yes|on, case-insensitive)', async () => {
      for (const truthy of ['true', 'TRUE', 'yes', 'YES', 'on', 'On']) {
        process.env.STATIC_SPA_DISABLED = truthy;
        process.env.STATIC_SPA_ROOT = distRoot;
        const a = Fastify({ logger: false });
        await registerRequestIdPlugin(a);
        await registerStaticSpaPlugin(a);
        const response = await a.inject({ method: 'GET', url: '/' });
        expect(response.statusCode).toBe(404);
        await a.close();
      }
    });

    it('disables when NODE_ENV=development', async () => {
      process.env.NODE_ENV = 'development';
      process.env.STATIC_SPA_ROOT = distRoot;
      await registerRequestIdPlugin(app);
      await registerStaticSpaPlugin(app);
      const response = await app.inject({ method: 'GET', url: '/' });
      expect(response.statusCode).toBe(404);
    });
  });

  describe('serving (STATIC_SPA_ROOT pointed at fixture dist)', () => {
    beforeEach(async () => {
      process.env.STATIC_SPA_ROOT = distRoot;
      await registerRequestIdPlugin(app);
      await registerStaticSpaPlugin(app);
    });

    it('serves index.html at /', async () => {
      const response = await app.inject({ method: 'GET', url: '/' });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers['content-type']).toContain('text/html');
      expect(response.body).toContain('<title>spa</title>');
      // Never cached, so a refresh after a web rebuild loads the new bundles.
      expect(response.headers['cache-control']).toBe('no-cache');
    });

    it('serves an asset created after startup (a web rebuild) without a restart', async () => {
      const { writeFile } = await import('node:fs/promises');
      const path = await import('node:path');
      await writeFile(path.join(process.env.STATIC_SPA_ROOT as string, 'late-asset.js'), 'console.log(1)');
      const response = await app.inject({ method: 'GET', url: '/late-asset.js' });
      expect(response.statusCode).toBe(200);
    });

    it('serves a real static asset directly', async () => {
      const response = await app.inject({ method: 'GET', url: '/real-asset.css' });
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('color: red');
    });

    it('falls back to index.html for a client-side route path (no extension)', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/people/P-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('text/html');
      expect(response.body).toContain('<title>spa</title>');
    });

    it('F2 fix: returns 404 Problem-Details for asset-shaped misses (.css, .js, .png)', async () => {
      for (const url of ['/missing.css', '/broken.js', '/no-icon.png']) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode).toBe(404);
        expect(response.headers['content-type']).toContain('application/problem+json');
        const body = response.json() as { type: string };
        expect(body.type).toBe('https://ancestry-manager.dev/errors/not-found');
      }
    });

    it('returns Problem-Details JSON for /api/* misses', async () => {
      const response = await app.inject({ method: 'GET', url: '/api/missing' });
      expect(response.statusCode).toBe(404);
      expect(response.headers['content-type']).toContain('application/problem+json');
      const body = response.json() as { type: string; status: number; instance: string };
      expect(body.type).toBe('https://ancestry-manager.dev/errors/not-found');
      expect(body.instance).toMatch(/^request:[0-9A-HJKMNP-TV-Z]{26}$/);
    });

    it('F4 fix: returns Problem-Details for `/api` exactly (no trailing slash)', async () => {
      const response = await app.inject({ method: 'GET', url: '/api' });
      expect(response.statusCode).toBe(404);
      expect(response.headers['content-type']).toContain('application/problem+json');
    });

    // MCP clients (Claude Desktop's Connect) look for OAuth metadata here; the web app's HTML
    // made them fail with a JSON parse error. Otlet offers no OAuth, so: a JSON 404.
    it('returns Problem-Details, not the web app, for OAuth discovery paths and anything under /mcp/', async () => {
      for (const url of [
        '/.well-known/oauth-protected-resource',
        '/.well-known/oauth-protected-resource/mcp',
        '/.well-known/oauth-authorization-server',
        '/.well-known/oauth-authorization-server/mcp',
        '/.well-known/openid-configuration',
        '/.well-known',
        '/.well-known/',
        '/.Well-Known/oauth-authorization-server',
        '/%2Ewell-known/oauth-authorization-server',
        '/.well-known/oauth-protected-resource?x=1',
        '/mcp/.well-known/openid-configuration',
        '/mcp/',
      ]) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode, url).toBe(404);
        expect(response.headers['content-type'], url).toContain('application/problem+json');
        expect((response.json() as { type: string }).type).toBe('https://ancestry-manager.dev/errors/not-found');
      }
    });

    it('isNeverSpaPath decides on the decoded, normalised path and tests an undecodable one as sent', () => {
      for (const url of ['//.well-known/openid-configuration', '/mcp/./x', '/people/../.well-known/x', '/MCP/', '/authorize', '/token/', '/Register', '/.well-known/%E0%A4%A', '/%2Fmcp%2F']) {
        expect(isNeverSpaPath(url), url).toBe(true);
      }
      for (const url of ['/search/50%', '/people/50%25', '/mcp', '/mcp/..', '/authorized', '/tokens', '/settings/tokens', '/registry', '/', '/.well-knownx']) {
        expect(isNeverSpaPath(url), url).toBe(false);
      }
    });

    it('still serves the web app for client routes that only start like those paths', async () => {
      for (const url of ['/mcpx', '/well-known', '/people/.well-known-name', '/settings?tab=mcp']) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode, url).toBe(200);
        expect(response.headers['content-type'], url).toContain('text/html');
      }
    });

    it('returns Problem-Details for non-GET methods even on non-API paths', async () => {
      const response = await app.inject({ method: 'POST', url: '/people/P-01' });
      expect(response.statusCode).toBe(404);
      expect(response.headers['content-type']).toContain('application/problem+json');
    });
  });

  describe('missing-dist behavior', () => {
    it('warns and continues when dist is missing AND STATIC_SPA_REQUIRED is unset', async () => {
      process.env.STATIC_SPA_ROOT = path.join(workspaceRoot, 'nope', 'dist');
      await registerRequestIdPlugin(app);
      await expect(registerStaticSpaPlugin(app)).resolves.toBeUndefined();
      const response = await app.inject({ method: 'GET', url: '/' });
      expect(response.statusCode).toBe(404);
    });

    it('F5 fix: throws when STATIC_SPA_REQUIRED=1 AND dist is missing', async () => {
      process.env.STATIC_SPA_ROOT = path.join(workspaceRoot, 'nope', 'dist');
      process.env.STATIC_SPA_REQUIRED = '1';
      await registerRequestIdPlugin(app);
      await expect(registerStaticSpaPlugin(app)).rejects.toThrow(/static-spa: dist root not found/);
    });

    it('STATIC_SPA_REQUIRED also accepts truthy strings (true|yes|on)', async () => {
      process.env.STATIC_SPA_ROOT = path.join(workspaceRoot, 'nope', 'dist');
      process.env.STATIC_SPA_REQUIRED = 'true';
      await registerRequestIdPlugin(app);
      await expect(registerStaticSpaPlugin(app)).rejects.toThrow();
    });
  });
});

/**
 * Story 35.19 review — the `@fastify/static>glob` override forces glob 15 under
 * `@fastify/static` (which asks for glob ^14). Its only glob call runs with
 * `wildcard: false`; we use `wildcard: true`, so run that path here to prove
 * glob 15 still works there (files listed and served, dotfiles and
 * directories handled as before).
 */
describe('@fastify/static with the glob override (wildcard: false)', () => {
  it('lists and serves files through glob 15', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ancestry-static-glob-'));
    try {
      await mkdir(path.join(root, 'nested', 'deeper'), { recursive: true });
      await writeFile(path.join(root, 'index.html'), '<title>x</title>', 'utf8');
      await writeFile(path.join(root, 'nested', 'deeper', 'a.txt'), 'deep', 'utf8');
      const fastifyStatic = (await import('@fastify/static')).default;
      const app = Fastify({ logger: false });
      await app.register(fastifyStatic, { root, wildcard: false });
      await app.ready();
      try {
        expect((await app.inject({ method: 'GET', url: '/nested/deeper/a.txt' })).body).toBe('deep');
        expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(200);
        expect((await app.inject({ method: 'GET', url: '/missing.txt' })).statusCode).toBe(404);
      } finally {
        await app.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
