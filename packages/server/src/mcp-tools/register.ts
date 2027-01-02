import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { ServerContext } from '../context.js';
import { BranchError, LOCAL_PRINCIPAL, MAIN_BRANCH, newRequestId, perfEnabled, recordSpan, type Principal } from '@otlet/core';
import { allowed, capabilityForTool } from '../auth/permissions.js';
import { runAs } from '../auth/acting.js';
import { runAsTokenWrite } from '../auth/direct-write-policy.js';
import {
  ERROR_TYPES,
  internalProblem,
  isProblemDetails,
  problem,
  validationProblem,
  type ProblemDetails,
  safeServerProblem,
  serverErrorLogLevel,
} from '../problem-details.js';
import { thrownProblem } from '../problem-mapper.js';
import type { OperationRegistry } from '../operations/registry.js';
import { acquireBranch, branchHeader, parseBranchName, runInBranch } from '../branch/acting-branch.js';
import { branchErrorType } from '../routes/branches.js';
import { assertToolWritePolicyListed, decideRefWrite, isReadCapability, refWriteRefusalByName, writePolicyForTool } from '../auth/branch-write-policy.js';
import { buildToolTable, MAIN_ONLY_TOOLS } from './tool-table.js';
import { withBranchArg } from './schemas.js';
import type { ToolDef, ToolEntry } from './tool-entry.js';

export { MAIN_ONLY_TOOLS };

/**
 * Startup rules for the tool table: each name once, each tool in the permission
 * table (MCP_PERMISSIONS), each tool that isn't a read in the branch-write
 * policy with an entry of the right kind (ref exactly when it runs on the call's
 * ref), and each branch rule on a main-only tool that takes the arguments it names.
 */
export function assertToolTable(entries: readonly ToolEntry[]): void {
  const seen = new Set<string>();
  for (const { def, mainOnly, branch } of entries) {
    if (seen.has(def.name)) throw new Error(`MCP tool ${def.name} is in the tool table twice (server/src/mcp-tools/tool-table.ts)`);
    seen.add(def.name);
    const cap = capabilityForTool(def.name);
    if (cap === undefined) throw new Error(`MCP tool ${def.name} has no entry in MCP_PERMISSIONS (server/src/auth/permissions.ts)`);
    assertToolWritePolicyListed(def.name, cap, !mainOnly);
    assertBranchRule(def, mainOnly, branch);
  }
}

/**
 * A branch rule only makes sense on a main-only tool (a tool on the call's ref
 * takes `branch` as its lease), and only for arguments the tool publishes:
 * `fill` names one of its properties, `unless-name` compares with its `name`.
 */
function assertBranchRule(def: ToolDef, mainOnly: true | undefined, rule: ToolEntry['branch']): void {
  if (!rule) return;
  const where = `MCP tool ${def.name}: branch rule (server/src/mcp-tools/tool-table.ts)`;
  if (!mainOnly) throw new Error(`${where} on a tool that runs on the call's branch; only main-only tools take one`);
  const props = (def.inputSchema.properties ?? {}) as Record<string, unknown>;
  if (rule.fill && !Object.hasOwn(props, rule.fill)) throw new Error(`${where} fills '${rule.fill}', which the tool doesn't take`);
  if (rule.foreign?.refuse === 'unless-name' && !Object.hasOwn(props, 'name')) throw new Error(`${where} compares with 'name', which the tool doesn't take`);
}

/**
 * The branch a call works on, after applying the tool's branch rule to its
 * arguments (in place): the `branch` argument, else the X-Otlet-Branch
 * header (streamable HTTP), else main (null). In order: fill `at` from that
 * branch; refuse a foreign `branch` argument (BranchError 400 invalid_branch);
 * fill `name` from that branch. A main-only tool never opens a branch (null).
 */
export function branchForCall(entry: Pick<ToolEntry, 'mainOnly' | 'branch'> | undefined, branchArg: unknown, header: unknown, toolArgs: Record<string, unknown>): string | null {
  const named = () => parseBranchName(branchArg) ?? parseBranchName(header, { encoded: true });
  const rule = entry?.branch;
  if (rule?.fill === 'at' && toolArgs.at === undefined) {
    const at = named();
    if (at !== null) toolArgs.at = at;
  }
  if (rule?.foreign) {
    const given = parseBranchName(branchArg);
    const allowedHere = rule.foreign.refuse === 'unless-name' && (given === toolArgs.name || (rule.fill === 'name' && toolArgs.name === undefined));
    if (given !== null && given !== MAIN_BRANCH && !allowedHere) throw new BranchError(rule.foreign.detail, 400, 'invalid_branch');
  }
  if (rule?.fill === 'name' && toolArgs.name === undefined) {
    const on = named();
    if (on !== null) toolArgs.name = on;
  }
  // Main-only tools take refs explicitly; a branch never opens for them.
  return entry?.mainOnly ? null : named();
}

/**
 * Register the tool table on a raw MCP `Server` (not McpServer): the raw class
 * lets `tools/list` publish plain JSON Schema 2020-12 `inputSchema`s, which
 * McpServer's zod-only `registerTool()` can't.
 *
 * Every call: `_request_id` check → permission gate → the branch it works on
 * (leased, held until it returns) → the branch-write policy for tools on the
 * call's ref → the tool's run, as the caller's principal → its answer, or the
 * shared problem mapper for an expected thrown error, else a generic internal error.
 */
export function registerAllTools(
  server: Server,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  const table = buildToolTable(registry);
  assertToolTable(table);
  const byName = new Map(table.map((e) => [e.def.name, e]));
  // Every tool takes an optional `branch` (default main).
  const tools: ToolDef[] = table.map(({ def }) => ({ ...def, inputSchema: withBranchArg(def.inputSchema) }));

  // Only the tools the caller may use (`local` sees all).
  server.setRequestHandler(ListToolsRequestSchema, (_req, extra) => {
    const principal = principalFromAuthInfo(extra?.authInfo);
    if (!principal) throw new Error('not allowed: invalid credentials'); // refuse, don't list nothing
    if (principal.kind === 'local') return { tools };
    return { tools: tools.filter((t) => mcpToolGate(principal, t.name) === null) };
  });

  server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    const name = req.params.name;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    const suppliedId = args._request_id;
    const validSupplied =
      typeof suppliedId === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(suppliedId);
    const requestId = validSupplied ? suppliedId : newRequestId();
    // A malformed idempotency key ignored silently would turn the caller's "safe retry" into a duplicate.
    if (suppliedId !== undefined && !validSupplied) {
      return formatToolError(
        validationProblem(requestId, '_request_id must be a 26-character ULID (Crockford base32, uppercase)'),
      );
    }

    // The permission table (auth/permissions.ts); stdio and the shared token act as `local`.
    const principal = principalFromAuthInfo(extra?.authInfo);
    const gate = mcpToolGate(principal, name);
    if (gate !== null) {
      ctx.logger.warn({ tool: String(name).slice(0, 64), request_id: requestId, reason: gate }, 'mcp tool refused');
      return formatToolError(
        problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: gate, requestId }),
      );
    }
    const entry = byName.get(name);

    // The branch to work on: the `branch` argument, else the HTTP request's
    // X-Otlet-Branch (streamable HTTP), else main. Taken out of the args
    // before the run (schemas refuse unknown properties).
    const { branch: branchArg, ...toolArgs } = args;
    const cap = capabilityForTool(name);
    const policy = writePolicyForTool(name);
    let lease;
    try {
      const header = branchHeader(extra?.requestInfo?.headers as Record<string, unknown> | undefined);
      const wanted = branchForCall(entry, branchArg, header, toolArgs);
      // Someone else's workspace is refused by its name, before the branch is looked up.
      if (policy?.scope === 'ref' && !isReadCapability(cap)) {
        const refused = refWriteRefusalByName({ principal, name: wanted, entry: policy, capability: cap, requestId });
        if (refused) return formatToolError(refused as never);
      }
      lease = await acquireBranch(ctx.branches, wanted);
    } catch (err) {
      if (err instanceof BranchError) {
        const pd = { ...problem({ type: branchErrorType(err), title: 'Branch not available', status: err.status, detail: `${err.code}: ${err.message}`, requestId }), code: err.code } as ProblemDetails;
        logServerError(ctx, name, requestId, pd);
        return formatToolError(pd);
      }
      // Anything else (a git failure opening the worktree) is an internal fault: logged
      // (redacted) under the request id, a generic answer — never the raw message.
      ctx.logger.error({ err, tool: name, request_id: requestId }, 'unhandled MCP tool error');
      return formatToolError(internalProblem(requestId, 'internal error'));
    }
    const branchCtx = lease?.ctx;
    // The one branch-write policy (auth/branch-write-policy.ts) for every tool that changes
    // something on the call's ref: read-only refs, workspaces, ai/ ownership, main.
    // Main-only branch tools ask it in their executors.
    if (policy?.scope === 'ref' && !isReadCapability(cap)) {
      let decision;
      try {
        decision = await decideRefWrite({ principal, ref: branchCtx, entry: policy, capability: cap, mainRoot: ctx.main?.root ?? ctx.dataRepoRoot, requestId });
      } catch (err) {
        lease?.release();
        ctx.logger.error({ err, tool: name, request_id: requestId }, 'unhandled MCP tool error');
        return formatToolError(internalProblem(requestId, 'internal error'));
      }
      if (decision.outcome === 'refuse') {
        lease?.release();
        return formatToolError(decision.problem as never);
      }
    }

    // Per-tool timing for every transport (perf mode only).
    const perfOn = perfEnabled();
    const toolStart = perfOn ? performance.now() : 0;
    let toolOk = false;
    try {
      // Every call runs as its own principal (local included), so nothing from an
      // enclosing request context can change who a write is attributed to; a
      // token's call is recorded as the token in every write it makes (approvals too).
      const call = () => (entry ? entry.run({ ctx, registry, name, args: toolArgs, requestId }) : validationProblem(requestId, `unknown MCP tool '${name}'`));
      const run = () => runAs(principal!, () => runAsTokenWrite(principal, (toolArgs as Record<string, unknown> | undefined)?._provenance, requestId, async () => call()));
      const result = await (branchCtx ? runInBranch(branchCtx, run) : run());
      toolOk = !isProblemDetails(result);
      // A 5xx answer's original detail goes to the log (redacted); the agent gets the safe body.
      if (isProblemDetails(result)) logServerError(ctx, name, requestId, result);
      return formatToolResult(result);
    } catch (err) {
      // Busy, blob store, attachment content, request id reused: the shared mapper (as over HTTP).
      const mapped = thrownProblem(err, requestId, ctx.logger, { tool: name, request_id: requestId });
      if (mapped) return formatToolError(mapped);
      // Anything else is an internal fault (expected errors come back as Problems): logged, a 500.
      ctx.logger.error({ err, tool: name, request_id: requestId }, 'unhandled MCP tool error');
      return formatToolError(internalProblem(requestId, 'internal error'));
    } finally {
      lease?.release();
      if (perfOn) {
        const duration = performance.now() - toolStart;
        // Only published names, so a client can't grow the stats with arbitrary tool names.
        recordSpan(`mcp.tool.${byName.has(name) ? name : 'unknown'}`, duration);
        ctx.logger.info(
          { msg: 'mcp_tool', tool: name, request_id: requestId, duration_ms: Math.round(duration), ok: toolOk },
          'mcp_tool',
        );
      }
    }
  });
}

/**
 * A 5xx answer's original detail, logged once
 * (redacted by the logger) with the request id, type and status: `error` for
 * faults, `warn` for retryable answers (busy), none for setup answers.
 */
function logServerError(ctx: ServerContext, tool: string, requestId: string, pd: ProblemDetails): void {
  if (!(pd.status >= 500)) return;
  const level = serverErrorLogLevel(pd);
  if (level) ctx.logger[level]({ tool, request_id: requestId, type: pd.type, status: pd.status, detail: pd.detail, ...(typeof pd.code === 'string' ? { code: pd.code } : {}) }, 'server_error_response');
}

function formatToolResult(value: unknown): {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
} {
  if (isProblemDetails(value)) {
    return formatToolError(value);
  }
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
  };
}

function formatToolError(pd: ProblemDetails): {
  content: Array<{ type: 'text'; text: string }>;
  isError: true;
} {
  // 5xx bodies: generic for `internal`, redacted otherwise (the original is logged by the caller).
  return {
    content: [{ type: 'text', text: JSON.stringify(safeServerProblem(pd)) }],
    isError: true,
  };
}

/**
 * The caller's principal from the MCP transport's auth info: personal tokens
 * set `authInfo.extra.principal`; stdio and the shared /mcp token carry none
 * and act as `local`.
 */
export function principalFromAuthInfo(info: { extra?: Record<string, unknown> } | undefined): Principal | undefined {
  if (!info?.extra || !Object.hasOwn(info.extra, 'principal')) return LOCAL_PRINCIPAL;
  // A principal was supplied: it must be well formed, or nothing is allowed
  // (never fall back to `local` for a malformed one).
  return isPrincipal(info.extra.principal) ? info.extra.principal : undefined;
}

const ROLE_NAMES = new Set(['owner', 'editor', 'viewer']);
const SCOPE_NAMES = new Set(['read', 'write', 'approve']);
function isPrincipal(p: unknown): p is Principal {
  if (!p || typeof p !== 'object') return false;
  const v = p as Record<string, unknown>;
  switch (v.kind) {
    case 'local':
      return true;
    case 'user':
      return typeof v.username === 'string' && typeof v.role === 'string' && ROLE_NAMES.has(v.role);
    case 'token':
      return (
        typeof v.username === 'string' &&
        typeof v.role === 'string' &&
        ROLE_NAMES.has(v.role) &&
        Array.isArray(v.scopes) &&
        v.scopes.every((s) => typeof s === 'string' && SCOPE_NAMES.has(s))
      );
    case 'share':
      return typeof v.shareId === 'string';
    default:
      return false;
  }
}

/**
 * Null when `principal` may call `tool`, else the reason. Deny by default: a
 * name that isn't in the permission table is refused here (`not allowed:
 * unknown tool`), never passed on.
 */
export function mcpToolGate(principal: Principal | undefined, tool: string): string | null {
  if (!principal) return 'not allowed: invalid credentials';
  const cap = capabilityForTool(tool);
  if (cap === undefined) return 'not allowed: unknown tool';
  return allowed(principal, cap) ? null : `not allowed: ${cap}`;
}
