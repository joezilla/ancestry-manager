import { agentBranchPrefix, BranchError, kindOfName, LOCAL_PRINCIPAL, MAIN_BRANCH, readBranchMeta, workspaceUserOf, type BranchMeta, type Principal } from '@ancestry-manager/core';
import { allowed, type Capability } from './permissions.js';
import { mayWriteMainDirectly, TOKEN_DIRECT_STAGED_DETAIL } from './direct-write-policy.js';
import { ERROR_TYPES, problem, type ProblemDetails } from '../problem-details.js';

/**
 * I-3, I-17, C-1: the one branch-write policy.
 *
 * Who may change what, on which ref, decided in one function (`decideBranchWrite`)
 * that every transport calls in one place:
 *   - the app.ts route wrapper, for every route that acts on the request's ref
 *     (`X-Rootline-Branch` / `?branch=`, else main), before the handler runs; the
 *     decision rides on the request (`request.writeDecision`) so the write routes
 *     know whether a `direct_execute` call applies at once or is staged;
 *   - the MCP dispatcher (mcp-tools/register.ts), for every tool that acts on the
 *     call's ref;
 *   - `branchActionRefusal`, for the branch routes and tools that act on the branch
 *     they name (discard, request review, update from main, merge, undo a merge).
 *
 * The rules (git-refs-spec §2, §4, §6, §11; ADR-P6; IA spec §6.7):
 *   - the capability (permissions.ts) comes first;
 *   - a read-only ref (snapshot, discarded/merged tag) takes no change: 409 `read_only_ref`;
 *   - main: merge, discard, update and review name a branch, not main (400); a
 *     workspace user doesn't change main directly — approvals, deletes and
 *     direct writes are 403 `workspace_only`, writes with a staged form are staged
 *     (HTTP and MCP alike), a session's `direct_execute` is 403 `workspace_only`; a
 *     token that can't change main directly (35.2, and a workspace user's token) has
 *     its `direct_execute` staged; a write-only token can't delete records;
 *   - `work/<user>/…`: that account (session or its own tokens) and an owner; merged
 *     by an owner only;
 *   - `ai/…`: its opener (by `opened_by_id`) or someone who may approve
 *     and has no workspace;
 *   - `hypo/…` and plain branches: written with `write`; discarded, updated or sent
 *     for review by their opener or someone who may approve and has no workspace.
 */

export type PolicyAction = 'write' | 'approve' | 'delete' | 'merge' | 'discard' | 'update' | 'review';

/**
 * How a ref write changes main when it lands there:
 *   - `stage`: it has a staged form (a proposal for review) — registry writes;
 *   - `direct`: it changes main at once (to-dos, saved views, smart groups, approvals);
 *   - `support`: it changes no record by itself, or only adds a file (the GEDCOM
 *     export, read-only maintenance tools; uploads and batches over MCP — over
 *     HTTP they are `direct`, as 29.9's allowlist had them).
 */
export type MainEffect = 'stage' | 'direct' | 'support';

export interface PolicyTarget {
  /** Short branch name, or `main`. */
  name: string;
  /** A snapshot or tag context: read only. */
  readOnly?: boolean;
  /** The branch's open-commit facts (ownership of `ai/`, `hypo/` and plain branches); null when unread. */
  meta?: Pick<BranchMeta, 'opened_by' | 'opened_by_id' | 'open_commit'> | null;
}

export interface PolicyInput {
  /** The acting principal; undefined = local mode over HTTP. */
  principal: Principal | null | undefined;
  target: PolicyTarget;
  action: PolicyAction;
  /** For writes on main: how the call changes main (default `direct`, the strict case). */
  main?: MainEffect;
  /** The call asks to apply at once on main (`direct_execute` on a route that allows it). */
  wantsDirect?: boolean;
  /** The route's or tool's capability, when it is not the action's own (export, maintenance). */
  capability?: Capability;
  requestId: string;
  /** Title of a refusal (e.g. "Not merged"). */
  title?: string;
}

export type PolicyDecision =
  /** Go ahead (on a branch: applies; on main: as the call itself does — staged for a registry write). */
  | { outcome: 'allow' }
  /** Apply the `direct_execute` call at once. */
  | { outcome: 'direct' }
  /** The call asked to apply at once but is staged for review (`detail` says why). */
  | { outcome: 'stage'; detail: string }
  | { outcome: 'refuse'; problem: ProblemDetails };

/** Capabilities that only read: never a change, so never asked here. */
export const READ_CAPABILITIES: ReadonlySet<string> = new Set(['read', 'public', 'share_read', 'review']);

export const isReadCapability = (cap: string | undefined): boolean => cap !== undefined && READ_CAPABILITIES.has(cap);

/* -------------------------------------------------------------- principals */

/** No principal (local mode over HTTP), local mode, or an account with the owner role. */
export function isOwnerPrincipal(p: Principal | null | undefined): boolean {
  if (!p || p.kind === 'local') return true;
  return (p.kind === 'user' || p.kind === 'token') && p.role === 'owner';
}

/** The effective workspace of a non-owner account (session or its tokens), else null: main is theirs. */
export function workspaceOfPrincipal(p: Principal | null | undefined): string | null {
  if (!p || (p.kind !== 'user' && p.kind !== 'token') || p.role === 'owner') return null;
  return typeof p.workspace === 'string' && p.workspace ? p.workspace : null;
}

/**
 * The stable key recorded as a branch's `opened_by_id` and compared
 * for ownership: `token:<id>`, `user:<id>`, or `owner` (local mode, stdio, the shared /mcp token).
 */
export function principalKey(p: Principal | null | undefined): string {
  if (p?.kind === 'token') return `token:${p.tokenId}`;
  if (p?.kind === 'user') return `user:${p.userId}`;
  return 'owner';
}

/** Who acts, as a name (`opened_by`, `ai/<principal>/`): the token's name, the username, else `owner`. */
export function principalName(p: Principal | null | undefined): string {
  if (p?.kind === 'token') return p.tokenName;
  if (p?.kind === 'user') return p.username;
  return 'owner';
}

function usernameOf(p: Principal | null | undefined): string | null {
  return p && (p.kind === 'user' || p.kind === 'token') ? p.username : null;
}

/** Is `name` the principal's own workspace (`work/<their username>/…`, any letter case)? */
export function isOwnWorkspaceBranch(name: string, p: Principal | null | undefined): boolean {
  const u = workspaceUserOf(name);
  return u !== null && u === usernameOf(p);
}

/**
 * Is branch `name` the principal's own? A workspace belongs to the account its
 * name says; otherwise the open commit's `opened_by_id` decides;
 * an open commit without it compares `opened_by`; a branch read with no open
 * commit (made before 29.5) is yours under your `ai/<principal>/`. Facts that
 * were not read (`meta` null: the read failed) own nothing — fail closed,
 * never the name-prefix rule.
 */
export function ownsBranch(p: Principal | null | undefined, name: string, meta: PolicyTarget['meta']): boolean {
  if (workspaceUserOf(name) !== null) return isOwnWorkspaceBranch(name, p);
  if (!meta) return false;
  if (meta.opened_by_id) return meta.opened_by_id === principalKey(p);
  if (meta.opened_by) return meta.opened_by === principalName(p);
  return meta.open_commit === null && name.startsWith(agentBranchPrefix(principalName(p)));
}

/** May `p` act on anyone's branch (`approve`, and no workspace of their own: review I-3)? */
export function mayOverrideOwnership(p: Principal | null | undefined): boolean {
  const who = p ?? LOCAL_PRINCIPAL;
  return allowed(who, 'approve') && workspaceOfPrincipal(who) === null;
}

/**
 * Does deciding `action` on `name` need the branch's open-commit facts? Only for
 * ownership of a non-workspace branch, and only when the override doesn't decide
 * (so an approver naming a missing branch still gets the operation's own 404).
 */
export function needsBranchMeta(p: Principal | null | undefined, name: string, action: PolicyAction): boolean {
  if (name === MAIN_BRANCH || workspaceUserOf(name) !== null) return false;
  if (action === 'merge') return false;
  const owned = action === 'discard' || action === 'update' || action === 'review' || kindOfName(name) === 'ai';
  return owned && !mayOverrideOwnership(p);
}

/* ---------------------------------------------------------------- problems */

const coded = (type: string, status: number, title: string, code: string, detail: string, requestId: string): ProblemDetails =>
  ({ ...problem({ type, title, status, detail: `${code}: ${detail}`, requestId }), code }) as ProblemDetails;

export function notYourBranchProblem(detail: string, requestId: string, title = 'Not written'): ProblemDetails {
  return coded(ERROR_TYPES.forbidden, 403, title, 'not_your_branch', detail, requestId);
}

export function notYourWorkspaceProblem(name: string, requestId: string, title = 'Not written'): ProblemDetails {
  return notYourBranchProblem(`branch "${name}" is someone else’s workspace; only they and the owner change it`, requestId, title);
}

export function workspaceOnlyProblem(workspace: string, requestId: string, title = 'Not written'): ProblemDetails {
  return coded(
    ERROR_TYPES.forbidden,
    403,
    title,
    'workspace_only',
    `your changes go to your workspace (${workspace}); the owner reviews them before they reach main. Work on your workspace, or ask the owner`,
    requestId,
  );
}

export function readOnlyRefProblem(name: string, requestId: string): ProblemDetails {
  return coded(ERROR_TYPES.conflict, 409, 'Read-only', 'read_only_ref', `${name} can be read, not changed`, requestId);
}

/** The `detail` of a workspace user's token's `direct_execute` call on main, once staged. */
export const WORKSPACE_DIRECT_STAGED_DETAIL = 'staged for review: your changes to main are reviewed (you work in a workspace), so this token can’t change main directly';

const TOKEN_DELETE_DETAIL = "This token can't approve, so it can't delete records. Delete in the app, or use a token that can approve.";

const BASE_CAPABILITY: Record<PolicyAction, Capability> = {
  write: 'write',
  delete: 'write',
  discard: 'write',
  update: 'write',
  review: 'write',
  approve: 'approve',
  merge: 'approve',
};

const VERB: Record<PolicyAction, string> = {
  write: 'write on',
  approve: 'approve on',
  delete: 'delete on',
  merge: 'merge',
  discard: 'discard',
  update: 'update',
  review: 'ask for review of',
};

/* ------------------------------------------------------------ the decision */

/** The one policy (pure: no git, no request state). */
export function decideBranchWrite(input: PolicyInput): PolicyDecision {
  const { target, action, requestId } = input;
  const p = input.principal ?? LOCAL_PRINCIPAL;
  const title = input.title ?? 'Not written';
  const refuse = (pd: ProblemDetails): PolicyDecision => ({ outcome: 'refuse', problem: pd });
  const name = target.name;

  // A write takes the route's or tool's capability (export, maintenance); every other action
  // needs its own capability as well (an `approve` entry on a `write` route still needs approve).
  const base = BASE_CAPABILITY[action];
  const caps = action === 'write' ? [input.capability ?? base] : input.capability && input.capability !== base ? [base, input.capability] : [base];
  const missing = caps.find((c) => !allowed(p, c));
  if (missing) return refuse(problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: `not allowed: ${missing}`, requestId }));
  if (target.readOnly) return refuse(readOnlyRefProblem(name, requestId));

  const ws = workspaceOfPrincipal(p);
  // A write-only token can't delete records anywhere (35.2: deleting is web-only by design).
  const tokenDelete = action === 'delete' && p.kind === 'token' && !mayWriteMainDirectly(p);

  if (name === MAIN_BRANCH) {
    if (action === 'merge' || action === 'discard' || action === 'update' || action === 'review') {
      return refuse(coded(ERROR_TYPES.validation, 400, title, 'invalid_branch', `name a branch to ${VERB[action]} (not main)`, requestId));
    }
    if (action === 'approve' || action === 'delete') {
      if (ws) return refuse(workspaceOnlyProblem(ws, requestId, title));
      if (tokenDelete) return refuse(problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: TOKEN_DELETE_DETAIL, requestId }));
      return { outcome: 'allow' };
    }
    const effect = input.main ?? 'direct';
    if (effect === 'support') return { outcome: 'allow' };
    if (effect === 'direct') return ws ? refuse(workspaceOnlyProblem(ws, requestId, title)) : { outcome: 'allow' };
    // A write with a staged form: staged unless a direct call may apply at once.
    if (!input.wantsDirect) return { outcome: 'allow' };
    if (ws) return p.kind === 'token' ? { outcome: 'stage', detail: WORKSPACE_DIRECT_STAGED_DETAIL } : refuse(workspaceOnlyProblem(ws, requestId, title));
    if (!mayWriteMainDirectly(p)) return { outcome: 'stage', detail: TOKEN_DIRECT_STAGED_DETAIL };
    return { outcome: 'direct' };
  }

  // A branch (writes there apply at once: direct and staged calls alike).
  const applied: PolicyDecision = input.wantsDirect && mayWriteMainDirectly(p) ? { outcome: 'direct' } : { outcome: 'allow' };

  if (action === 'merge') {
    if (ws) return refuse(workspaceOnlyProblem(ws, requestId, title));
    if (workspaceUserOf(name) !== null && !isOwnerPrincipal(p)) {
      return refuse(
        notYourBranchProblem(
          isOwnWorkspaceBranch(name, p) ? `"${name}" is your own workspace; the owner reviews and merges it` : `"${name}" is someone else’s workspace; only the owner reviews and merges it`,
          requestId,
          title,
        ),
      );
    }
    return { outcome: 'allow' };
  }

  if (workspaceUserOf(name) !== null) {
    if (!isOwnerPrincipal(p) && !isOwnWorkspaceBranch(name, p)) {
      return refuse(
        action === 'write' || action === 'approve' || action === 'delete'
          ? notYourWorkspaceProblem(name, requestId, title)
          : notYourBranchProblem(`branch "${name}" is someone else’s workspace; only they and the owner can ${VERB[action]} it`, requestId, title),
      );
    }
  } else {
    const ownedOnly = action === 'discard' || action === 'update' || action === 'review' || kindOfName(name) === 'ai';
    if (ownedOnly && !mayOverrideOwnership(p) && !ownsBranch(p, name, target.meta ?? null)) {
      return refuse(
        notYourBranchProblem(
          action === 'write' || action === 'approve' || action === 'delete'
            ? `branch "${name}" is another agent’s working branch; open your own (open_branch), or ask someone who may approve`
            : `only whoever opened branch "${name}" (or someone who may approve) can ${VERB[action]} it`,
          requestId,
          title,
        ),
      );
    }
  }
  if (tokenDelete) return refuse(problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: TOKEN_DELETE_DETAIL, requestId }));
  return action === 'write' ? applied : { outcome: 'allow' };
}

/* --------------------------------------------------------- the write table */

/**
 * Every route and MCP tool whose capability is not a read, and what the policy
 * asks of it (deny by default: app.ts and the MCP server refuse to start with an
 * entry missing, tests pin the tables):
 *   - `ref`: acts on the request's ref — the transport's wrapper asks the policy;
 *   - `named`: a branch route or tool acting on the branch (or snapshot) it names —
 *     its executor asks the policy (`action`), or has its own opening rules (none);
 *   - `app`: about the app, an account or the repo as a whole (settings, users,
 *     tokens, sync, blob maintenance): the capability alone decides.
 */
export type WriteEntry =
  | { scope: 'ref'; action: 'write' | 'approve' | 'delete'; main: MainEffect }
  | { scope: 'named'; action?: PolicyAction }
  | { scope: 'app' };

const stage = { scope: 'ref', action: 'write', main: 'stage' } as const;
const direct = { scope: 'ref', action: 'write', main: 'direct' } as const;
const support = { scope: 'ref', action: 'write', main: 'support' } as const;
const approve = { scope: 'ref', action: 'approve', main: 'direct' } as const;
const del = { scope: 'ref', action: 'delete', main: 'direct' } as const;
const app = { scope: 'app' } as const;
const named = (action?: PolicyAction): WriteEntry => (action ? { scope: 'named', action } : { scope: 'named' });

/** Registry writes: staged on main (over MCP always; over HTTP unless a direct call may apply). */
const STAGED_OPERATIONS = [
  'attach_portrait_to_person', 'attach_to_entity', 'create_album', 'create_artifact', 'create_attachment', 'create_collection',
  'create_conclusion', 'create_evidence', 'create_note', 'create_person', 'create_photo', 'create_source', 'delete_conclusion',
  'mark_disambiguation_relation', 'update_album', 'update_album_items', 'update_artifact_metadata', 'update_attachment_transcription',
  'update_attachment_translation', 'update_collection', 'update_collection_items', 'update_conclusion', 'update_evidence_attachments',
  'update_person_attachments', 'update_person_metadata', 'update_person_relations', 'update_photo', 'update_place_metadata',
  'update_source_attachments', 'update_source_metadata', 'update_source_people', 'update_source_regions',
] as const;

export const HTTP_WRITE_POLICY: Readonly<Record<string, WriteEntry>> = {
  ...Object.fromEntries(STAGED_OPERATIONS.map((op) => [`POST /api/${op}`, stage])),
  // Over HTTP a workspace user's uploads and batches on main stay refused, as
  // 29.9's allowlist had it (`direct`: refused for them on main, open to everyone else and on branches);
  // over MCP they stay open (MCP_WRITE_POLICY), as before.
  'POST /api/upload_attachment': direct,
  'POST /api/start_batch': direct,
  'POST /api/end_batch': direct,
  'POST /api/export_gedcom_7': support,
  'POST /api/todos': direct,
  'PATCH /api/todos/:id': direct,
  'POST /api/quality/todos': direct,
  'POST /api/saved_views': direct,
  'PATCH /api/saved_views/:id': direct,
  'DELETE /api/saved_views/:id': direct,
  'POST /api/smart_groups': direct,
  'PATCH /api/smart_groups/:id': direct,
  'DELETE /api/smart_groups/:id': direct,
  'DELETE /api/albums/:id': del,
  'DELETE /api/collections/:id': del,
  'DELETE /api/photos/:id': del,
  'POST /api/approve_staged_write': approve,
  'POST /api/reject_staged_write': approve,
  'POST /api/bulk_approve_staged_writes': approve,
  'POST /api/bulk_reject_staged_writes': approve,
  'POST /api/update_staged_payload': approve,
  // Branches and snapshots: main-only routes acting on the ref they name.
  'POST /api/branches': named(),
  'POST /api/branches/workspace': named(),
  'POST /api/branches/discard': named('discard'),
  'POST /api/branches/review': named('review'),
  'POST /api/branches/update': named('update'),
  'POST /api/branches/merge': named('merge'),
  'POST /api/branches/undo-merge': named('approve'),
  'POST /api/snapshots': named(),
  'DELETE /api/snapshots/:slug': app,
  // The app, accounts, settings, sync and blob maintenance.
  'DELETE /api/tokens/:id': app,
  'GET /api/tokens': app,
  'POST /api/tokens': app,
  'POST /api/auth/logout': app,
  'POST /api/auth/logout_all': app,
  'POST /api/auth/password': app,
  'GET /api/blobs/audit': app,
  'GET /api/blobs/unreferenced': app,
  'GET /api/blobs/content/:sha256': app,
  'GET /api/blobs/verify/:sha256': app,
  'POST /api/blobs/delete_unreferenced': app,
  'GET /api/perf_stats': app,
  'POST /api/perf_reset': app,
  'GET /api/server/setup': app,
  'POST /api/server/deploy-key': app,
  'POST /api/server/test/git': app,
  'POST /api/server/test/blobs': app,
  'PUT /api/server/settings': app,
  'POST /api/server/finish': app,
  'GET /api/server/sync': app,
  'POST /api/server/sync': app,
  'POST /api/server/sync/resume': app,
  'GET /api/sync/status': app,
  'POST /api/sync': app,
  'DELETE /api/settings/mcp/token': app,
  'GET /api/settings/mcp': app,
  'POST /api/settings/mcp/token': app,
  'PUT /api/settings/mcp': app,
  'DELETE /api/users/:id': app,
  'GET /api/audit': app,
  'GET /api/users': app,
  'PATCH /api/users/:id': app,
  'POST /api/users': app,
  'POST /api/users/:id/reset_password': app,
  'POST /api/users/:id/unlock': app,
  // The /mcp endpoint: every tool call is asked again (MCP_WRITE_POLICY).
  'DELETE /mcp': app,
  'GET /mcp': app,
  'POST /mcp': app,
};

export const MCP_WRITE_POLICY: Readonly<Record<string, WriteEntry>> = {
  ...Object.fromEntries(STAGED_OPERATIONS.map((op) => [op, stage])),
  upload_attachment: support,
  start_batch: support,
  end_batch: support,
  export_gedcom_7: support,
  audit_blobs: support,
  find_unreferenced_attachments: support,
  add_todo: direct,
  update_todo: direct,
  approve_staged_write: approve,
  reject_staged_write: approve,
  bulk_approve_staged_writes: approve,
  bulk_reject_staged_writes: approve,
  open_branch: named(),
  create_snapshot: named(),
  discard_branch: named('discard'),
  request_branch_review: named('review'),
  update_branch_from_main: named('update'),
  merge_branch: named('merge'),
  undo_merge: named('approve'),
};

/** The entry for a route (HEAD follows GET), or undefined. */
export function writePolicyForRoute(method: string, pattern: string): WriteEntry | undefined {
  const key = `${method === 'HEAD' ? 'GET' : method} ${pattern}`;
  return Object.hasOwn(HTTP_WRITE_POLICY, key) ? HTTP_WRITE_POLICY[key] : undefined;
}

export function writePolicyForTool(name: string): WriteEntry | undefined {
  return Object.hasOwn(MCP_WRITE_POLICY, name) ? MCP_WRITE_POLICY[name] : undefined;
}

/**
 * `DELETE` routes with the `write` capability that delete a list
 * (saved views, smart groups), not records: open to `write` like their create
 * and update routes. Every other one is a record delete (`del`).
 */
export const LIST_DELETE_ROUTES: ReadonlySet<string> = new Set(['DELETE /api/saved_views/:id', 'DELETE /api/smart_groups/:id']);

/**
 * What an entry must be, checked at startup (not only by a test):
 * `ref` exactly when the route or tool acts on the call's ref (`refScoped`), so
 * a wrong scope can't skip the policy; a `DELETE` with `write` is a record
 * delete (`del`) unless it is a list delete (`LIST_DELETE_ROUTES`).
 */
export function checkWriteEntry(key: string, entry: WriteEntry, opts: { capability: string | undefined; refScoped: boolean; method?: string }): void {
  if (opts.refScoped !== (entry.scope === 'ref')) {
    throw new Error(`${key} is listed as '${entry.scope}' but ${opts.refScoped ? 'acts on the call’s ref (needs a ref entry)' : 'does not act on the call’s ref (not a ref entry)'} (server/src/auth/branch-write-policy.ts)`);
  }
  if (opts.method === 'DELETE' && opts.capability === 'write' && !LIST_DELETE_ROUTES.has(key) && !(entry.scope === 'ref' && entry.action === 'delete')) {
    throw new Error(`${key} deletes with the write capability: list it as a record delete (del), or add it to LIST_DELETE_ROUTES (server/src/auth/branch-write-policy.ts)`);
  }
}

/** Startup rule (app.ts onRoute): a route that isn't a read needs an entry, of the right kind. */
export function assertWritePolicyListed(method: string, pattern: string, capability: string | undefined, refScoped: boolean): void {
  if (isReadCapability(capability)) return;
  const entry = writePolicyForRoute(method, pattern);
  if (entry === undefined) {
    throw new Error(`route ${method} ${pattern} has no entry in HTTP_WRITE_POLICY (server/src/auth/branch-write-policy.ts)`);
  }
  checkWriteEntry(`${method === 'HEAD' ? 'GET' : method} ${pattern}`, entry, { capability, refScoped, method });
}

/** Startup rule (MCP server): a tool that isn't a read needs an entry, of the right kind. */
export function assertToolWritePolicyListed(name: string, capability: string | undefined, refScoped: boolean): void {
  if (isReadCapability(capability)) return;
  const entry = writePolicyForTool(name);
  if (entry === undefined) {
    throw new Error(`MCP tool ${name} has no entry in MCP_WRITE_POLICY (server/src/auth/branch-write-policy.ts)`);
  }
  checkWriteEntry(`MCP tool ${name}`, entry, { capability, refScoped });
}

/**
 * The capability and entry of a route registered for several
 * methods: the wrapper decides once per route, so every method must agree
 * (else startup stops), never the first method's answer for all of them.
 */
export function routeWritePolicy(methods: readonly string[], pattern: string, capabilityOf: (method: string, pattern: string) => Capability | undefined): { capability: Capability | undefined; entry: WriteEntry | undefined } {
  const answers = methods.map((m) => ({ capability: capabilityOf(m, pattern), entry: writePolicyForRoute(m, pattern) }));
  const first = answers[0] ?? { capability: undefined, entry: undefined };
  const same = (a: typeof first) => a.capability === first.capability && JSON.stringify(a.entry ?? null) === JSON.stringify(first.entry ?? null);
  if (!answers.every(same)) {
    throw new Error(`route ${methods.join('/')} ${pattern} has methods with different capabilities or write-policy entries; register them as separate routes (server/src/auth/branch-write-policy.ts)`);
  }
  return first;
}

/* ------------------------------------------------------- transport helpers */

/** What the transports know about the ref a call acts on (a branch context). */
export interface RefContext {
  name: string;
  isMain: boolean;
  readOnly: boolean;
}

// Ownership is read once per open branch context: the open commit never
// changes, and a discard or merge closes the context (a new branch of that name gets a new one).
// A failed read is not kept (the next call reads again) and owns nothing (fail closed).
const metaCache = new WeakMap<object, Promise<BranchMeta>>();

async function metaOf(mainRoot: string, name: string, cacheKey?: object): Promise<PolicyTarget['meta']> {
  if (!cacheKey) return readBranchMeta(mainRoot, name).catch(() => null);
  let m = metaCache.get(cacheKey);
  if (!m) {
    const read = readBranchMeta(mainRoot, name);
    m = read;
    metaCache.set(cacheKey, read);
    read.catch(() => {
      if (metaCache.get(cacheKey) === read) metaCache.delete(cacheKey);
    });
  }
  return m.catch(() => null);
}

/**
 * The HTTP wrapper's and the MCP dispatcher's one call: the decision for a ref
 * write (`entry.scope === 'ref'`) on the call's ref (main when `ref` is absent).
 */
export async function decideRefWrite(opts: {
  principal: Principal | null | undefined;
  ref: RefContext | null | undefined;
  entry: Extract<WriteEntry, { scope: 'ref' }>;
  capability: Capability | undefined;
  wantsDirect?: boolean;
  mainRoot: string;
  requestId: string;
}): Promise<PolicyDecision> {
  const name = opts.ref && !opts.ref.isMain ? opts.ref.name : MAIN_BRANCH;
  const meta = needsBranchMeta(opts.principal, name, opts.entry.action) ? await metaOf(opts.mainRoot, name, opts.ref ?? undefined) : null;
  return decideBranchWrite({
    principal: opts.principal,
    target: { name, readOnly: opts.ref?.readOnly === true, meta: meta ?? null },
    action: opts.entry.action,
    main: opts.entry.main,
    ...(opts.wantsDirect ? { wantsDirect: true } : {}),
    ...(opts.capability ? { capability: opts.capability } : {}),
    requestId: opts.requestId,
  });
}

/**
 * The refusal for a ref write decided by the ref's name alone, before the branch
 * is looked up or opened: someone else's workspace (`work/<user>/…` in any letter
 * case, with or without `refs/heads/`) is refused as `not_your_branch` whether or
 * not a branch of that spelling exists, so the answer never depends on the file
 * system's letter case (a case-insensitive one finds her branch under another
 * spelling, a case-sensitive one doesn't). Other names need the branch's facts:
 * null, and the full decision runs once the branch is open.
 */
export function refWriteRefusalByName(opts: {
  principal: Principal | null | undefined;
  name: string | null;
  entry: Extract<WriteEntry, { scope: 'ref' }>;
  capability: Capability | undefined;
  requestId: string;
}): ProblemDetails | null {
  if (!opts.name || workspaceUserOf(opts.name) === null) return null;
  const d = decideBranchWrite({
    principal: opts.principal,
    target: { name: opts.name },
    action: opts.entry.action,
    main: opts.entry.main,
    ...(opts.capability ? { capability: opts.capability } : {}),
    requestId: opts.requestId,
  });
  return d.outcome === 'refuse' ? d.problem : null;
}

/**
 * The branch executors' one call (discard, review, update, merge, undo): the
 * refusal for `action` on the branch `name` they name, or null. A missing branch
 * is left to the operation (404), except where its ownership must be read.
 */
export async function branchActionRefusal(opts: {
  principal: Principal | null | undefined;
  mainRoot: string;
  name: string;
  action: PolicyAction;
  requestId: string;
  title?: string;
}): Promise<ProblemDetails | null> {
  let meta: PolicyTarget['meta'] = null;
  if (needsBranchMeta(opts.principal, opts.name, opts.action)) {
    try {
      meta = await readBranchMeta(opts.mainRoot, opts.name);
    } catch (err) {
      if (err instanceof BranchError) return { ...problem({ type: err.status === 404 ? ERROR_TYPES.not_found : ERROR_TYPES.conflict, title: opts.title ?? 'Branch not changed', status: err.status, detail: `${err.code}: ${err.message}`, requestId: opts.requestId }), code: err.code } as ProblemDetails;
      throw err;
    }
  }
  const d = decideBranchWrite({ principal: opts.principal, target: { name: opts.name, meta }, action: opts.action, requestId: opts.requestId, ...(opts.title ? { title: opts.title } : {}) });
  return d.outcome === 'refuse' ? d.problem : null;
}

/**
 * How a write route runs a call, from the wrapper's decision: at once
 * (`direct`), or through the pipeline (staged on main, applied on a branch),
 * with `stagedDetail` when a `direct_execute` call was staged instead. No
 * decision (a route outside the wrapper) fails closed: the pipeline.
 */
export function writeModeOf(decision: PolicyDecision | null | undefined, wantsDirect: boolean): { direct: boolean; stagedDetail?: string } {
  if (!wantsDirect || !decision) return { direct: false };
  if (decision.outcome === 'direct') return { direct: true };
  if (decision.outcome === 'stage') return { direct: false, stagedDetail: decision.detail };
  return { direct: false };
}

declare module 'fastify' {
  interface FastifyRequest {
    /** The branch-write policy's decision for this request (ref writes only), set by the app.ts wrapper. */
    writeDecision: PolicyDecision | null;
  }
  interface FastifyContextConfig {
    /** The route accepts `direct_execute: true` (Epic 24; direct-write-policy.ts). */
    allowDirect?: boolean;
  }
}
