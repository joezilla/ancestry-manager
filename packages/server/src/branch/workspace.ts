import { LOCAL_PRINCIPAL, MAIN_BRANCH, workspaceUserOf, type Principal } from '@ancestry-manager/core';
import { ERROR_TYPES, problem, type ProblemDetails } from '../problem-details.js';

/**
 * Story 29.9 (git-refs-spec §2, §6, §11; ADR-P6 decisions 6 and 13) — per-person
 * workspaces, enforced on the server.
 *
 *  - `work/<user>/…` belongs to that account: only it (session or its own
 *    tokens) and an owner (role owner, or local mode) change it. `approve`
 *    alone is not enough: `403 not_your_branch`.
 *  - A workspace user (an editor whose owner turned the workspace on) cannot
 *    change main directly: their changes reach main only through someone
 *    else's review (`403 workspace_only`). MCP writes on main still stage
 *    proposals, which are reviewed.
 *
 * Every write path asks `workspaceRefusal`: the HTTP branch wrapper (app.ts),
 * the MCP tool wrapper (mcp-tools/register.ts) and `branchWriteRefusal`
 * (operations). Branch routes that act on a named branch (discard, review,
 * update, merge) check in `routes/branches.ts` / `routes/branch-merge.ts`.
 */

/** Capabilities that only read (never refused here). */
const READ_CAPS: ReadonlySet<string> = new Set(['read', 'public', 'share_read', 'review']);

/** MCP tools that change main directly (not staged): refused for a workspace user on main. */
const MAIN_DIRECT_TOOLS: ReadonlySet<string> = new Set(['add_todo', 'update_todo']);

/** No principal (local mode over HTTP), local mode, or an account with the owner role. */
export function isOwnerPrincipal(p: Principal | undefined): boolean {
  if (!p || p.kind === 'local') return true;
  return (p.kind === 'user' || p.kind === 'token') && p.role === 'owner';
}

/** The account's username (session or token), else null. */
function usernameOf(p: Principal | undefined): string | null {
  return p && (p.kind === 'user' || p.kind === 'token') ? p.username : null;
}

/** Is `name` the principal's own workspace branch (`work/<their username>/…`)? Owners are not "own" unless it is theirs. */
export function isOwnWorkspaceBranch(name: string, p: Principal | undefined): boolean {
  const u = workspaceUserOf(name);
  return u !== null && u === usernameOf(p);
}

/** May `p` change branch `name`? True for every branch that is not a workspace. */
export function mayChangeWorkspaceBranch(name: string, p: Principal | undefined): boolean {
  if (workspaceUserOf(name) === null) return true;
  return isOwnerPrincipal(p) || isOwnWorkspaceBranch(name, p);
}

/** The effective workspace of a non-owner account, else null (main is open to them). */
export function workspaceOfPrincipal(p: Principal | undefined): string | null {
  if (!p || (p.kind !== 'user' && p.kind !== 'token') || p.role === 'owner') return null;
  return typeof p.workspace === 'string' && p.workspace ? p.workspace : null;
}

const forbidden = (requestId: string, title: string, code: string, detail: string): ProblemDetails =>
  ({ ...problem({ type: ERROR_TYPES.forbidden, title, status: 403, detail: `${code}: ${detail}`, requestId }), code }) as ProblemDetails;

export function notYourWorkspaceProblem(name: string, requestId: string, title = 'Not written'): ProblemDetails {
  return forbidden(requestId, title, 'not_your_branch', `branch "${name}" is someone else’s workspace; only they and the owner change it`);
}

export function workspaceOnlyProblem(workspace: string, requestId: string, title = 'Not written'): ProblemDetails {
  return forbidden(
    requestId,
    title,
    'workspace_only',
    `your changes go to your workspace (${workspace}); the owner reviews them before they reach main. Work on your workspace, or ask the owner`,
  );
}

/**
 * The guard for one write: `branch` is the branch the request acts on (main
 * when null), `cap` its capability, `tool` the MCP tool name (MCP only).
 */
export function workspaceRefusal(
  principal: Principal | undefined,
  branch: string | null,
  cap: string,
  requestId: string,
  via: { transport: 'http' } | { transport: 'mcp'; tool: string },
): ProblemDetails | null {
  if (READ_CAPS.has(cap)) return null;
  const p = principal ?? LOCAL_PRINCIPAL;
  if (branch !== null && branch !== MAIN_BRANCH) {
    return mayChangeWorkspaceBranch(branch, p) ? null : notYourWorkspaceProblem(branch, requestId);
  }
  const ws = workspaceOfPrincipal(p);
  if (!ws) return null;
  if (via.transport === 'http') return cap === 'write' || cap === 'approve' ? workspaceOnlyProblem(ws, requestId) : null;
  // MCP: writes on main stage proposals (reviewed); approvals and direct to-dos change main.
  return cap === 'approve' || MAIN_DIRECT_TOOLS.has(via.tool) ? workspaceOnlyProblem(ws, requestId) : null;
}
