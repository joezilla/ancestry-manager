import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { isProblemDetails } from '../problem-details.js';
import { validateProvenanceEnvelope, type ProvenanceEnvelope } from '../provenance/validate.js';

/** What `tools/list` publishes for a tool. */
export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** One tool call, as the table's `run` receives it (the `branch` argument already taken out). */
export interface ToolCall {
  ctx: ServerContext;
  registry: OperationRegistry;
  name: string;
  args: Record<string, unknown>;
  requestId: string;
}

/**
 * How a main-only tool treats the branch the call is on (the `branch` argument,
 * else the X-Rootline-Branch header):
 *   - `fill`: the argument that takes that branch when it is absent;
 *   - `foreign`: a `branch` argument naming another branch would be ignored
 *     silently, so it is refused with `detail` — `always` (any branch but
 *     main), or `unless-name` (unless it is the branch in `name`, or `name` is
 *     absent and filled from it).
 */
export interface BranchRule {
  fill?: 'at' | 'name';
  foreign?: { refuse: 'always' | 'unless-name'; detail: string };
}

/**
 * One row of the MCP tool table: the published definition and the code that
 * answers it. Capability (auth/permissions.ts MCP_PERMISSIONS) and branch-write
 * policy (auth/branch-write-policy.ts MCP_WRITE_POLICY) are joined by name and
 * checked at startup, so a tool can't skip the gate, the lease or the policy.
 * `mainOnly`: the tool reads refs explicitly and always runs on main (no branch lease).
 */
export interface ToolEntry {
  def: ToolDef;
  run: (call: ToolCall) => unknown;
  mainOnly?: true;
  branch?: BranchRule;
}

/** Entries for a group of definitions answered by one function (by tool name). */
export function group(defs: readonly ToolDef[], run: (call: ToolCall) => unknown): ToolEntry[] {
  return defs.map((def) => ({ def, run }));
}

/** Provenance required; `run` gets the rest of the arguments without `_provenance` and `_request_id`. */
export async function withProvenance(
  requestId: string,
  args: Record<string, unknown>,
  run: (rest: Record<string, unknown>, envelope: ProvenanceEnvelope) => Promise<unknown>,
): Promise<unknown> {
  const envelope = validateProvenanceEnvelope(args._provenance, requestId);
  if (isProblemDetails(envelope)) return envelope;
  const { _provenance: _ignored, _request_id: _rid, ...rest } = args;
  return run(rest, envelope as ProvenanceEnvelope);
}

/** The arguments without the MCP extensions (`_provenance`, `_batch_id`, `_request_id`). */
export function omitMcpExtensions<T extends Record<string, unknown>>(args: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(args)) {
    if (k === '_provenance' || k === '_batch_id' || k === '_request_id') continue;
    out[k] = args[k];
  }
  return out as Partial<T>;
}
