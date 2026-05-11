import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { ServerContext } from '../context.js';
import { stageOperation } from '../operations/execute.js';
import {
  validateProvenanceEnvelope,
  type ProvenanceEnvelope,
} from '../provenance/validate.js';
import {
  internalProblem,
  isProblemDetails,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import type { OperationRegistry } from '../operations/registry.js';
import { executeGetEntity } from '../routes/get-entity.js';
import { executeQuery } from '../routes/query.js';
import { executeSearch } from '../routes/search.js';
import { executeListStagedWrites } from '../routes/list-staged-writes.js';
import {
  executeApproveStagedWrite,
  executeRejectStagedWrite,
  parseApproveArgs,
  parseRejectArgs,
} from '../operations/approve.js';
import { newRequestId, validateBatchId } from '@ancestry-manager/core';

const READ_TOOL_DEFS: Array<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}> = [
  {
    name: 'get_entity',
    description: 'Fetch an entity by its stable ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', pattern: '^(P|S|A|E|PL)-[0-9A-HJKMNP-TV-Z]{26}$' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'query',
    description: 'Structured query over the entity index (filter by type, tags, dates, etc.).',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['person', 'source', 'artifact', 'place', 'event'] },
        tags: { type: 'array', items: { type: 'string' } },
        updated_since: { type: 'string', format: 'date-time' },
        ancestry_record_id: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
        offset: { type: 'integer', minimum: 0 },
        order_by: {
          type: 'string',
          enum: ['updated_desc', 'updated_asc', 'created_desc', 'created_asc', 'id'],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'search',
    description: 'Full-text search over entity bodies and display names (FTS5).',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_staged_writes',
    description: 'List staged AI-peer writes (review queue feed).',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          oneOf: [
            { type: 'string', enum: ['proposed', 'approved', 'rejected'] },
            {
              type: 'array',
              items: { type: 'string', enum: ['proposed', 'approved', 'rejected'] },
            },
          ],
        },
        batch_id: { type: 'string' },
        target_entity: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
  },
];

const PROVENANCE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  description:
    'AI provenance envelope (REQUIRED on every write tool). Per project-context Top 10 Rule 2.',
  properties: {
    model: { type: 'string', minLength: 1 },
    version: { type: 'string', minLength: 1 },
    prompt_template_id: { type: 'string', minLength: 1 },
  },
  required: ['model', 'version', 'prompt_template_id'],
  additionalProperties: false,
};

const STAGING_TOOL_DEFS: Array<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}> = [
  {
    name: 'approve_staged_write',
    description:
      'Approve a staged AI-peer write. Applies the proposed change via the operation registry; produces one git commit with the approval + the canonical write. ' +
      'For retry safety: callers SHOULD supply `approval_request_id` (a fresh ULID); without it, a retry after transport disconnect mints a NEW key and the second call will fail with a terminal-state error even though the first succeeded.',
    inputSchema: {
      type: 'object',
      properties: {
        staged_request_id: {
          type: 'string',
          pattern: '^[0-9A-HJKMNP-TV-Z]{26}$',
        },
        human_reasoning: { type: 'string', minLength: 1 },
        approval_request_id: {
          type: 'string',
          pattern: '^[0-9A-HJKMNP-TV-Z]{26}$',
        },
      },
      required: ['staged_request_id', 'human_reasoning'],
      additionalProperties: false,
    },
  },
  {
    name: 'reject_staged_write',
    description:
      'Reject a staged AI-peer write. The canonical store is unchanged; the staging file is flipped to rejected status in a separate commit.',
    inputSchema: {
      type: 'object',
      properties: {
        staged_request_id: {
          type: 'string',
          pattern: '^[0-9A-HJKMNP-TV-Z]{26}$',
        },
        human_reasoning: { type: 'string', minLength: 1 },
        rejection_request_id: {
          type: 'string',
          pattern: '^[0-9A-HJKMNP-TV-Z]{26}$',
        },
      },
      required: ['staged_request_id', 'human_reasoning'],
      additionalProperties: false,
    },
  },
];

/**
 * Register the 10-tool surface on a raw MCP `Server` (not McpServer).
 *
 * The raw Server class lets us set `setRequestHandler(CallToolRequestSchema, ...)`
 * directly and return whatever JSON Schema 2020-12 `inputSchema` shape we want
 * for `tools/list`. McpServer's higher-level `tool()`/`registerTool()` API
 * only accepts zod schemas for inputSchema, which conflicts with our story
 * AC2 requirement to publish plain JSON Schema 2020-12 — see Debug Log
 * References on the story file.
 */
export function registerAllTools(
  server: Server,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  const writeTools = registry.list().map((op) => ({
    name: op.name,
    description: op.description,
    inputSchema: buildWriteInputSchema(op.argsSchema),
  }));

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...READ_TOOL_DEFS, ...writeTools, ...STAGING_TOOL_DEFS],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    const requestId =
      typeof args._request_id === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(args._request_id)
        ? (args._request_id as string)
        : newRequestId();

    try {
      const result = await dispatchTool(ctx, registry, name, args, requestId);
      return formatToolResult(result);
    } catch (err) {
      // Unhandled throw — surface as a 500 (not a 400 validation). The
      // dispatch path returns ProblemDetails for *expected* errors;
      // anything reaching this catch is an internal fault.
      ctx.logger.error({ err, tool: name, request_id: requestId }, 'unhandled MCP tool error');
      const pd = internalProblem(requestId, (err as Error).message ?? 'internal error');
      return formatToolError(pd);
    }
  });
}

function buildWriteInputSchema(argsSchema: Record<string, unknown>): Record<string, unknown> {
  // Merge the operation's own argsSchema with the required `_provenance`
  // envelope. The result is the tool's discoverable inputSchema.
  const properties = {
    ...((argsSchema.properties as Record<string, unknown>) ?? {}),
    _provenance: PROVENANCE_SCHEMA,
    _batch_id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,100}$' },
  };
  const requiredArr = Array.isArray(argsSchema.required) ? [...(argsSchema.required as string[])] : [];
  if (!requiredArr.includes('_provenance')) requiredArr.push('_provenance');
  return {
    type: 'object',
    properties,
    required: requiredArr,
    additionalProperties: false,
  };
}

async function dispatchTool(
  ctx: ServerContext,
  registry: OperationRegistry,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
): Promise<unknown> {
  // Read tools — no provenance required.
  switch (name) {
    case 'get_entity':
      return executeGetEntity(ctx, requestId, args);
    case 'query':
      return executeQuery(ctx, requestId, args);
    case 'search':
      return executeSearch(ctx, requestId, args);
    case 'list_staged_writes':
      return executeListStagedWrites(ctx, requestId, args);
  }

  // Staging tools — human-initiated, no provenance envelope.
  if (name === 'approve_staged_write') {
    const parsed = parseApproveArgs(args, requestId);
    if (isProblemDetails(parsed)) return parsed;
    return executeApproveStagedWrite(ctx, registry, requestId, parsed);
  }
  if (name === 'reject_staged_write') {
    const parsed = parseRejectArgs(args, requestId);
    if (isProblemDetails(parsed)) return parsed;
    return executeRejectStagedWrite(ctx, requestId, parsed);
  }

  // Write tools — registry-driven; require AI provenance.
  const op = registry.get(name);
  if (!op) {
    return validationProblem(requestId, `unknown MCP tool '${name}'`);
  }
  const envelope = validateProvenanceEnvelope(args._provenance, requestId);
  if (isProblemDetails(envelope)) return envelope;
  let batchId: string | undefined;
  if (typeof args._batch_id === 'string') {
    // F8: validate _batch_id upfront (matches HTTP behavior).
    const batchErr = validateBatchId(args._batch_id);
    if (batchErr) {
      return validationProblem(requestId, `_batch_id: ${batchErr}`);
    }
    batchId = args._batch_id;
  }
  const rawArgs = omitMcpExtensions(args);
  return stageOperation({
    ctx,
    op,
    requestId,
    provenance: envelope as ProvenanceEnvelope,
    rawArgs,
    ...(batchId !== undefined ? { batchId } : {}),
  });
}

function omitMcpExtensions<T extends Record<string, unknown>>(args: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(args)) {
    if (k === '_provenance' || k === '_batch_id' || k === '_request_id') continue;
    out[k] = args[k];
  }
  return out as Partial<T>;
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
  return {
    content: [{ type: 'text', text: JSON.stringify(pd) }],
    isError: true,
  };
}
