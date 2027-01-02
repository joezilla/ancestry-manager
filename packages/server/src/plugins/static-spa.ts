import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `static-spa` plugin.
 *
 * Serves the Vite-built SPA from `packages/web/dist/` (or `STATIC_SPA_ROOT`)
 * at the root prefix. Auto-serves `index.html` at `/` via `@fastify/static`.
 * Any non-`/api/*` GET that doesn't match a static asset falls through to
 * `index.html` so client-side routing works on hard refresh and direct-URL
 * loads — React Router takes over once the bundle executes.
 *
 * Asset misses (paths with a non-html file extension like `.css`, `.png`,
 * `.js`) get a real 404 Problem-Details instead of the SPA HTML — so
 * browsers can detect broken `<link>`/`<img>`/`<script>` references. So do
 * the OAuth discovery paths (see `isNeverSpaPath`; app.ts answers them first).
 *
 * Environment knobs:
 *   STATIC_SPA_DISABLED   accepts '1'|'true'|'yes'|'on' (case-insensitive)
 *                         → skip serving entirely
 *   NODE_ENV=development  → skip serving (Vite handles the SPA on :5173)
 *   STATIC_SPA_ROOT       → override the dist directory; useful for Docker
 *                         (where packages/web/dist may live elsewhere) and
 *                         for tests pointing at a fixture
 *   STATIC_SPA_REQUIRED   accepts '1'|'true'|'yes'|'on' (case-insensitive)
 *                         → when set AND dist is missing, throw at boot
 *                         instead of warning. Production opt-in for
 *                         fail-loud behavior on misconfigured deploys.
 */

const ASSET_EXT_PATTERN = /\.[a-z0-9]{1,8}$/i;

/** OAuth endpoints an MCP client falls back to when it finds no metadata (MCP spec 2025-03-26). */
const OAUTH_FALLBACK_PATHS = new Set(['/authorize', '/token', '/register']);

/**
 * Paths no web-app route uses, which MCP clients probe while looking for
 * OAuth: `/.well-known/…` (protected-resource and authorization-server
 * metadata), anything under `/mcp/` (the spec also tries
 * `<mcp path>/.well-known/…`) and the fallback endpoints `/authorize`,
 * `/token` and `/register`. Otlet offers no OAuth (clients send a bearer
 * token), so these answer a JSON 404 in every mode: served the web app's
 * HTML, a 401 login problem or a 403 instead, a client such as Claude
 * Desktop's Connect failed with a parse error or kept looking for a sign-in.
 *
 * Decided on the path the router sees: percent-decoded, dot segments and
 * repeated slashes resolved, case ignored. A path that can't be decoded is
 * tested as sent.
 */
export function isNeverSpaPath(url: string): boolean {
  const raw = url.split('?', 1)[0]?.split('#', 1)[0] ?? url;
  let p = raw;
  try {
    p = decodeURIComponent(raw);
  } catch {
    p = raw;
  }
  p = path.posix.normalize(p).toLowerCase();
  const bare = p.length > 1 ? p.replace(/\/+$/, '') : p;
  return bare === '/.well-known' || p.startsWith('/.well-known/') || p.startsWith('/mcp/') || OAUTH_FALLBACK_PATHS.has(bare);
}

function envTruthy(value: string | undefined): boolean {
  if (typeof value !== 'string') return false;
  const lower = value.toLowerCase();
  return lower === '1' || lower === 'true' || lower === 'yes' || lower === 'on';
}

export async function registerStaticSpaPlugin(app: FastifyInstance): Promise<void> {
  const disabled =
    envTruthy(process.env.STATIC_SPA_DISABLED) || process.env.NODE_ENV === 'development';

  if (disabled) {
    app.log.info({ msg: 'static-spa: disabled (dev mode or STATIC_SPA_DISABLED set)' });
    return;
  }

  const distRoot = await resolveDistRoot();
  if (!distRoot) {
    const message =
      'static-spa: dist root not found. Run `pnpm --filter @otlet/web build`, or set STATIC_SPA_ROOT to point at a valid build.';
    if (envTruthy(process.env.STATIC_SPA_REQUIRED)) {
      // Fail loud — production opt-in. Caller's bootstrap catches and exits.
      throw new Error(message);
    }
    app.log.warn({ msg: message });
    return;
  }

  app.log.info({ distRoot, msg: 'static-spa: serving SPA from dist root' });

  // Auto-serve index.html at '/' via @fastify/static (the `index` option).
  // The setNotFoundHandler below handles client-side route paths (non-`/`).
  await app.register(fastifyStatic, {
    root: distRoot,
    prefix: '/',
    // `wildcard: true`: look files up on each request. With `false` the file
    // list was fixed at startup, so after a web rebuild (new hashed asset
    // names) the running server 404'd the new assets until restarted.
    // Misses still reach the not-found handler below (SPA fallback / 404).
    wildcard: true,
    index: 'index.html',
  });

  // index.html names the hashed bundles: never cache it, so a refresh after a
  // rebuild loads the new app. Hashed assets keep the default caching.
  app.addHook('onSend', async (_request, reply, payload) => {
    const type = reply.getHeader('content-type');
    if (typeof type === 'string' && type.startsWith('text/html')) reply.header('cache-control', 'no-cache');
    return payload;
  });

  // Fallback: for any unmatched non-API GET to a path that doesn't look like
  // an asset, serve index.html so React Router can resolve the client-side
  // route. API misses + asset misses return Problem-Details.
  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    const isApiRoute = request.url === '/api' || request.url.startsWith('/api/');
    const looksLikeAsset = (() => {
      // Strip query string + hash before testing extension.
      const justPath = request.url.split('?', 1)[0]?.split('#', 1)[0] ?? request.url;
      const m = justPath.match(ASSET_EXT_PATTERN);
      if (!m) return false;
      // .html and .htm are legitimate client routes (e.g., a Markdown export
      // route at `/foo.html` — unlikely but harmless). Treat them as SPA paths.
      const ext = m[0].toLowerCase();
      return ext !== '.html' && ext !== '.htm';
    })();

    if (request.method === 'GET' && !isApiRoute && !looksLikeAsset && !isNeverSpaPath(request.url)) {
      return reply.type('text/html').sendFile('index.html');
    }

    return reply.status(404).type('application/problem+json').send({
      type: 'https://ancestry-manager.dev/errors/not-found',
      title: 'Not found',
      status: 404,
      detail: `No route matches ${request.method} ${request.url}`,
      instance: `request:${request.requestId ?? 'unknown'}`,
    });
  });
}

/**
 * Resolve the absolute path to the SPA dist directory.
 *
 *   1. `STATIC_SPA_ROOT` env override (used by Docker and tests).
 *   2. Otherwise `packages/web/dist/` relative to this plugin's file location.
 *      Same relative path works for both `tsx src/index.ts` dev runs and
 *      `node dist/index.js` production runs (3 levels up to `packages/`,
 *      then `web/dist`). Mirrors the src/dist disambiguation pattern from
 *      `packages/core/src/index-db/database.ts`.
 *
 * Returns null when the candidate's `index.html` is unreadable.
 */
async function resolveDistRoot(): Promise<string | null> {
  const override = process.env.STATIC_SPA_ROOT;
  const candidate = override
    ? path.resolve(override)
    : (() => {
        const here = fileURLToPath(import.meta.url);
        return path.resolve(path.dirname(here), '..', '..', '..', 'web', 'dist');
      })();
  try {
    await access(path.join(candidate, 'index.html'));
    return candidate;
  } catch {
    return null;
  }
}
