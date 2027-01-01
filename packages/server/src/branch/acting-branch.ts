import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { assertSnapshotName, BranchError, isSnapshotName, MAIN_BRANCH, type BranchContext, type BranchLease, type BranchPool, type IndexDatabase } from '@ancestry-manager/core';

/**
 * Story 29.4 (ADR-P6 decision 2) — the branch a request works on.
 *
 * Every route handler and MCP tool call runs inside `runInBranch(ctx)` (the
 * onRoute wrapper in app.ts, CallTool in mcp-tools/register.ts). The server
 * context's `dataRepoRoot` and `index` are accessors that answer the acting
 * branch's worktree and index, else main's, so the operations registry and
 * every route read and write the branch without a parameter. App state (the
 * state folder) always belongs to main: core's `stateDir()` maps an open
 * worktree to main, and `ctx.main` holds main's root and index explicitly.
 *
 * Work a request queues for later (extraction jobs) records `actingBranch()`
 * and runs inside `runInBranch(...)` again; work that must be main's runs in
 * `runInMain(...)`.
 */

const store = new AsyncLocalStorage<BranchContext>();

export function runInBranch<T>(branch: BranchContext, fn: () => T): T {
  return store.run(branch, fn);
}

/** Run `fn` on main, whatever branch the caller is on. */
export function runInMain<T>(fn: () => T): T {
  return store.exit(fn);
}

/** The branch context the current request acts on, or undefined (main). */
export function actingBranch(): BranchContext | undefined {
  return store.getStore();
}

/**
 * Story 29.5 — the acting branch context when it is a branch (not main) of
 * this server context's repo, else undefined. The routing rule (spec §4) asks it.
 */
export function actingBranchOf(ctx: { main?: MainHandles }): BranchContext | undefined {
  const b = store.getStore();
  if (!b || b.isMain || !ctx.main) return undefined;
  return path.resolve(b.mainRoot) === path.resolve(ctx.main.root) ? b : undefined;
}

/** The acting branch's short name ('main' outside any branch). */
export function actingBranchName(): string {
  return store.getStore()?.name ?? MAIN_BRANCH;
}

export interface MainHandles {
  root: string;
  index: IndexDatabase;
  stateFolder: string;
}

/**
 * Turn `ctx.dataRepoRoot` / `ctx.index` into accessors over the acting branch.
 * A branch context only counts when it belongs to this ctx's repo (tests run
 * several contexts in one process).
 */
export function installBranchAccessors(ctx: { dataRepoRoot: string; index: IndexDatabase; main?: MainHandles }, stateFolder: string): MainHandles {
  const main: MainHandles = { root: ctx.dataRepoRoot, index: ctx.index, stateFolder };
  const mainKey = path.resolve(main.root);
  const mine = (): BranchContext | undefined => {
    const b = store.getStore();
    return b && !b.isMain && path.resolve(b.mainRoot) === mainKey ? b : undefined;
  };
  Object.defineProperty(ctx, 'main', { value: main, enumerable: true, configurable: true, writable: false });
  Object.defineProperty(ctx, 'dataRepoRoot', {
    get: () => mine()?.root ?? main.root,
    set: (v: string) => {
      main.root = v;
    },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(ctx, 'index', {
    get: () => mine()?.index ?? main.index,
    set: (v: IndexDatabase) => {
      main.index = v;
    },
    enumerable: true,
    configurable: true,
  });
  return main;
}

/**
 * A branch name from a header, query or tool argument, or a 400. The web
 * client percent-encodes the header (header values are Latin-1 only), so only
 * a header value is decoded; a query value is decoded by Fastify already and a
 * tool argument is plain text. `refs/heads/` is stripped.
 */
export function parseBranchName(raw: unknown, opts: { encoded?: boolean } = {}): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (Array.isArray(raw)) raw = raw[0];
  if (typeof raw !== 'string') throw new BranchError('branch must be a branch name', 400, 'invalid_branch');
  let name = raw.trim();
  if (opts.encoded) {
    try {
      name = decodeURIComponent(name);
    } catch {
      throw new BranchError('branch is not a valid name', 400, 'invalid_branch');
    }
  }
  if (name.startsWith('refs/heads/')) name = name.slice('refs/heads/'.length);
  // Review 29.2 — a snapshot is `snap/` + a slug only: anything else (`snap/x~1`) is 400 invalid_ref.
  if (isSnapshotName(name)) {
    assertSnapshotName(name);
    return name;
  }
  // eslint-disable-next-line no-control-regex -- control characters are refused on purpose
  if (!name || name.length > 200 || /[\s~^:?*[\\\x00-\x1F\x7F]|\.\.|@\{|^-|^\/|\/$|\.lock$|\/\//.test(name)) {
    throw new BranchError(`"${name.slice(0, 60)}" is not a branch name`, 400, 'invalid_branch');
  }
  return name;
}

/**
 * The branch a request asks for: `X-Rootline-Branch` (percent-encoded), else
 * `?branch=`, else null (main).
 */
export function requestedBranch(headers: Record<string, unknown>, query: unknown): string | null {
  const header = headers['x-rootline-branch'];
  if (header !== undefined && header !== '') return parseBranchName(header, { encoded: true });
  return parseBranchName((query as Record<string, unknown> | undefined)?.branch);
}

const NO_RELEASE = (): void => undefined;

/**
 * The branch context for a name (main when null), opened if needed and held
 * for the caller until `release()` (the pool never closes a held context).
 * Undefined only when the server runs without branches and main is asked for.
 */
export async function acquireBranch(pool: BranchPool | undefined, name: string | null): Promise<BranchLease | undefined> {
  if (name === null || name === MAIN_BRANCH) return pool ? { ctx: pool.main, release: NO_RELEASE } : undefined;
  if (!pool) throw new BranchError('branches are not available on this server', 404, 'branch_not_found');
  return pool.acquire(name);
}

/** Run `fn` on a branch (main when null), holding the context while it runs. */
export async function withBranch<T>(pool: BranchPool | undefined, name: string | null, fn: (bc: BranchContext | undefined) => Promise<T> | T): Promise<T> {
  const lease = await acquireBranch(pool, name);
  try {
    return await (lease ? runInBranch(lease.ctx, () => fn(lease.ctx)) : fn(undefined));
  } finally {
    lease?.release();
  }
}
