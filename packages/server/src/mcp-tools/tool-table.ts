import {
  DuplicateBatchError,
  validateBatchId,
} from '@ancestry-manager/core';
import { readTranslation } from '../operations/attachment-transcription.js';
import { PHOTO_READ_TOOL_DEFS, executePhotoReadTool } from '../photos/mcp.js';
import { COLLECTION_READ_TOOL_DEFS, executeCollectionReadTool } from '../collections/mcp.js';
import { QUALITY_TOOL_DEF, executeQualityTool } from '../quality/mcp.js';
import { BLOB_TOOL_DEFS, executeBlobTool } from '../attachments/blob-mcp.js';
import {
  TODO_TOOL_DEFS,
  executeCreateTodo,
  executeListTodos,
  executeUpdateTodo,
  parseCreateTodoArgs,
  parseListTodosArgs,
  parseUpdateTodoArgs,
} from '../operations/todos.js';
import { UPLOAD_TOOL_DEF, executeUploadAttachmentTool } from './upload-attachment-tool.js';
import { BULK_TOOL_DEFS, executeMcpBulk } from '../operations/bulk-mcp.js';
import { stageOperation } from '../operations/execute.js';
import {
  validateProvenanceEnvelope,
  envelopeToAgentProvenance,
  type ProvenanceEnvelope,
} from '../provenance/validate.js';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';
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
import {
  executeEndBatch,
  executeListBatches,
  executeStartBatch,
  parseEndBatchArgs,
  parseListBatchesArgs,
  parseStartBatchArgs,
} from '../operations/batch-lifecycle.js';
import {
  executeExportGedcom7,
  parseExportGedcom7Args,
} from '../operations/export-gedcom-7.js';
import { BRANCH_TOOL_ENTRIES } from './branch-tools.js';
import { PROVENANCE_SCHEMA, buildWriteInputSchema } from './schemas.js';
import { group, omitMcpExtensions, type ToolCall, type ToolDef, type ToolEntry } from './tool-entry.js';

/*
 * The MCP tool table: every tool's published definition with the code that
 * answers it, in `tools/list` order. Capabilities live in auth/permissions.ts
 * (MCP_PERMISSIONS) and the branch-write policy in auth/branch-write-policy.ts
 * (MCP_WRITE_POLICY); register.ts joins them by name and refuses to start when
 * a tool is missing from either (tool-table.test.ts checks every direction).
 */

const READ_TOOL_DEFS: ToolDef[] = [
  {
    name: 'get_entity',
    description: 'Fetch an entity by its stable ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', pattern: '^(P|S|A|AR|E|PL|SG|AT|TD)-[0-9A-HJKMNP-TV-Z]{26}$' },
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
        type: { type: 'string', enum: ['person', 'source', 'artifact', 'place', 'event', 'smart_group'] },
        tags: { type: 'array', items: { type: 'string' } },
        updated_since: { type: 'string', format: 'date-time' },
        ancestry_record_id: { type: 'string' },
        // Must start with `category:`.
        // Forbidden chars: NUL/control + backslash (SQL ESCAPE char).
        // `%` and `_` are escaped at the buildWhere layer (they're legitimate
        // in tag values like `category:family_reppot`).
        category_prefix: {
          type: 'string',
          minLength: 'category:'.length + 1,
          maxLength: 200,
          pattern: '^category:[^\\x00-\\x1f\\\\]+$',
          description:
            "Match entities tagged with this `category:`-prefixed tag (exact or nested via `/`). E.g., 'category:family' matches 'category:family' AND 'category:family/reppot'.",
        },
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
        proposed_by_agent: { type: 'string', description: 'Substring match on the proposed_by_agent string.' },
        entity_type: {
          type: 'string',
          enum: ['person', 'source', 'artifact', 'place', 'event'],
          description: 'Filters by target_entity ID prefix.',
        },
        surety: {
          type: 'string',
          enum: ['negligible', 'low', 'medium', 'high'],
          description: 'Exact match on the denormalized surety column. Only matches rows whose payload had a surety field.',
        },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
  },
  // list_batches is a read; start_batch and end_batch are in LIFECYCLE_TOOL_DEFS (they need provenance).
  {
    name: 'list_batches',
    description:
      'List AI-peer batches. Filter by status (open / closed / all). Returns paginated batch metadata for the review queue UI.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['open', 'closed', 'all'] },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
  },
];

const STAGING_TOOL_DEFS: ToolDef[] = [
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
 * Batch lifecycle tools. `start_batch` and `end_batch` REQUIRE
 * the `_provenance` envelope per Top-10 Rule 2 (write-ish: they mutate the
 * `batches` table). `list_batches` is in READ_TOOL_DEFS — no provenance.
 */
const LIFECYCLE_TOOL_DEFS: ToolDef[] = [
  {
    name: 'start_batch',
    description:
      'Open a new AI-peer batch. Returns a `batch_id` that subsequent write tool calls can pass as `_batch_id` to group their staged writes together. Close the batch with `end_batch` when done.',
    inputSchema: {
      type: 'object',
      properties: {
        description: { type: 'string', maxLength: 500 },
        _provenance: PROVENANCE_SCHEMA,
      },
      required: ['_provenance'],
      additionalProperties: false,
    },
  },
  {
    name: 'end_batch',
    description:
      'Close an open batch. After end_batch, no further write tool calls may stage against this batch_id (409 if attempted). Returns the final `total_writes` count.',
    inputSchema: {
      type: 'object',
      properties: {
        batch_id: { type: 'string', pattern: '^[0-9A-HJKMNP-TV-Z]{26}$' },
        _provenance: PROVENANCE_SCHEMA,
      },
      required: ['batch_id', '_provenance'],
      additionalProperties: false,
    },
  },
];

/**
 * `export_gedcom_7`. Direct-execute write committed as
 * `kind:'human'`; no `_provenance` envelope required (parallel to
 * approve_staged_write / reject_staged_write).
 */
const EXPORT_TOOL_DEFS: ToolDef[] = [
  {
    name: 'export_gedcom_7',
    description:
      'Export the canonical archive as GEDCOM 7. Commits a .ged file under exports/ and a markdown fidelity report under reports/ in one atomic git commit. Returns paths + fidelity summary.',
    inputSchema: {
      type: 'object',
      properties: {
        output_relative_path: {
          type: 'string',
          // `exports/`, then at least one non-null/non-slash char (the stem),
          // then `.ged`. Disallows `exports/.ged` and `exports/sub/.ged`.
          pattern: '^exports/(?:[^/\\0]+/)*[^/\\0]+\\.ged$',
          description:
            'Optional. Path inside the data repo (must start with exports/, basename must be "<stem>.ged"). Defaults to exports/ancestry-manager-<iso>.ged.',
        },
      },
      additionalProperties: false,
    },
  },
];

const GET_ATTACHMENT_TRANSLATION_DEF: ToolDef = {
    name: 'get_attachment_translation',
    description:
      "One translation of a document attachment, as Markdown. get_entity on the attachment lists its translations (translations[]: language, path) and holds the transcription as its body.",
    inputSchema: {
      type: 'object',
      properties: {
        attachment_id: { type: 'string', pattern: '^AT-[0-9A-HJKMNP-TV-Z]{26}$' },
        language: { type: 'string', description: 'BCP 47 code: en, de, en-GB.' },
      },
      required: ['attachment_id', 'language'],
      additionalProperties: false,
    },
  };

/** Runs a parse step; a Problem answers at once, else `run` gets the parsed arguments. */
function parsed<T>(value: T | ProblemDetails, run: (args: T) => unknown): unknown {
  return isProblemDetails(value) ? value : run(value);
}

/** The provenance envelope or its Problem. */
function envelopeOf(call: ToolCall): ProvenanceEnvelope | ProblemDetails {
  return validateProvenanceEnvelope(call.args._provenance, call.requestId) as ProvenanceEnvelope | ProblemDetails;
}

/** Reads: no provenance required. */
const READ_TOOL_RUNS: Record<string, (call: ToolCall) => unknown> = {
  get_entity: ({ ctx, requestId, args }) => executeGetEntity(ctx, requestId, args),
  query: ({ ctx, requestId, args }) => executeQuery(ctx, requestId, args),
  search: ({ ctx, requestId, args }) => executeSearch(ctx, requestId, args),
  list_staged_writes: ({ ctx, requestId, args }) => executeListStagedWrites(ctx, requestId, args),
  list_batches: ({ ctx, requestId, args }) => parsed(parseListBatchesArgs(args, requestId), (p) => executeListBatches(ctx, p)),
};

/** Approve and reject: the caller decides (no provenance envelope). */
const STAGING_TOOL_RUNS: Record<string, (call: ToolCall) => unknown> = {
  approve_staged_write: ({ ctx, registry, requestId, args }) => parsed(parseApproveArgs(args, requestId), (p) => executeApproveStagedWrite(ctx, registry, requestId, p)),
  reject_staged_write: ({ ctx, requestId, args }) => parsed(parseRejectArgs(args, requestId), (p) => executeRejectStagedWrite(ctx, requestId, p)),
};

/** Research to-dos: written directly (not staged), with provenance; list_todos is a read. */
const TODO_TOOL_RUNS: Record<string, (call: ToolCall) => unknown> = {
  list_todos: ({ ctx, args, requestId }) => parsed(parseListTodosArgs(args, requestId), (p) => executeListTodos(ctx, p)),
  add_todo: (call) => withAgentBy(call, (by) => parsed(parseCreateTodoArgs(call.args, call.requestId), (p) => executeCreateTodo(call.ctx, call.requestId, p, by))),
  update_todo: (call) => withAgentBy(call, (by) => parsed(parseUpdateTodoArgs(call.args, call.requestId), (p) => executeUpdateTodo(call.ctx, call.requestId, p, by))),
};

/** The provenance envelope as the to-do's author, or its Problem. */
function withAgentBy(call: ToolCall, run: (by: ReturnType<typeof envelopeToAgentProvenance>) => unknown): unknown {
  const envelope = envelopeOf(call);
  if (isProblemDetails(envelope)) return envelope;
  return run(envelopeToAgentProvenance(envelope));
}

/** Batch lifecycle: they change the `batches` table, so provenance is required. */
const LIFECYCLE_TOOL_RUNS: Record<string, (call: ToolCall) => unknown> = {
  start_batch: (call) => {
    const { ctx, args, requestId } = call;
    const envelope = envelopeOf(call);
    if (isProblemDetails(envelope)) return envelope;
    return parsed(parseStartBatchArgs(omitMcpExtensions(args), requestId), (p) => {
      // A duplicate batch id is a 409, as over HTTP.
      try {
        return executeStartBatch(ctx, p, envelope);
      } catch (err) {
        if (err instanceof DuplicateBatchError) {
          return {
            type: 'https://ancestry-manager.dev/errors/conflict',
            title: 'Duplicate batch_id',
            status: 409,
            detail: `start_batch: a batch with id ${err.batchId} already exists`,
            instance: `request:${requestId}`,
          } satisfies ProblemDetails;
        }
        throw err;
      }
    });
  },
  end_batch: (call) => {
    const { ctx, args, requestId } = call;
    const envelope = envelopeOf(call);
    if (isProblemDetails(envelope)) return envelope;
    return parsed(parseEndBatchArgs(omitMcpExtensions(args), requestId), (p) => executeEndBatch(ctx, requestId, p));
  },
};

/**
 * Entries for definitions answered by a map of runs, joined by name and checked
 * both ways at load: a definition with no run, or a run with no definition
 * (a misspelt or removed tool), stops the server from starting.
 */
export function entriesOf(defs: readonly ToolDef[], runs: Record<string, (call: ToolCall) => unknown>): ToolEntry[] {
  const names = new Set(defs.map((d) => d.name));
  const orphan = Object.keys(runs).find((n) => !names.has(n));
  if (orphan !== undefined) throw new Error(`MCP tool run ${orphan} has no definition`);
  return defs.map((def) => {
    const run = runs[def.name];
    if (!run) throw new Error(`MCP tool ${def.name} has no run`);
    return { def, run };
  });
}

/**
 * Registry operations: always staged over MCP, AI provenance required; the
 * schema is the operation's argsSchema plus the MCP extensions.
 */
function registryEntries(registry: OperationRegistry): ToolEntry[] {
  return registry.list().map((op) => ({
    def: { name: op.name, description: op.description, inputSchema: buildWriteInputSchema(op.argsSchema) },
    run: (call: ToolCall) => {
      const { ctx, args, requestId } = call;
      const envelope = envelopeOf(call);
      if (isProblemDetails(envelope)) return envelope;
      let batchId: string | undefined;
      if (typeof args._batch_id === 'string') {
        // Checked up front, as over HTTP.
        const batchErr = validateBatchId(args._batch_id);
        if (batchErr) return validationProblem(requestId, `_batch_id: ${batchErr}`);
        batchId = args._batch_id;
      }
      return stageOperation({
        ctx,
        op,
        requestId,
        provenance: envelope,
        rawArgs: omitMcpExtensions(args),
        ...(batchId !== undefined ? { batchId } : {}),
      });
    },
  }));
}

/** The tools that come before the registry operations in `tools/list`. */
const LEADING_ENTRIES: ToolEntry[] = entriesOf(READ_TOOL_DEFS, READ_TOOL_RUNS);

/** The tools that come after them. */
const TRAILING_ENTRIES: ToolEntry[] = [
  ...entriesOf(STAGING_TOOL_DEFS, STAGING_TOOL_RUNS),
  // Bulk approve / reject, by batch_id or id list.
  ...entriesOf(BULK_TOOL_DEFS, {
    bulk_approve_staged_writes: ({ ctx, registry, args, requestId }) => executeMcpBulk('approve', ctx, registry, requestId, args),
    bulk_reject_staged_writes: ({ ctx, registry, args, requestId }) => executeMcpBulk('reject', ctx, registry, requestId, args),
  }),
  // Binary upload: stored at once, not staged (like POST /api/upload_attachment).
  { def: UPLOAD_TOOL_DEF, run: ({ ctx, requestId, args }) => executeUploadAttachmentTool(ctx, requestId, args) },
  ...entriesOf(TODO_TOOL_DEFS, TODO_TOOL_RUNS),
  { def: QUALITY_TOOL_DEF, run: ({ ctx, requestId, args }) => executeQualityTool(ctx, requestId, args) },
  // Read-only blob audits (no delete over MCP).
  ...entriesOf(BLOB_TOOL_DEFS, {
    audit_blobs: ({ ctx, requestId, name, args }) => executeBlobTool(ctx, requestId, name, args),
    find_unreferenced_attachments: ({ ctx, requestId, name, args }) => executeBlobTool(ctx, requestId, name, args),
  }),
  // Albums, photos and collections: the reads (their writes are registry operations).
  ...group(PHOTO_READ_TOOL_DEFS, ({ ctx, name, requestId, args }) => executePhotoReadTool(ctx, name, requestId, args)),
  ...group(COLLECTION_READ_TOOL_DEFS, ({ ctx, name, requestId, args }) => executeCollectionReadTool(ctx, name, requestId, args)),
  {
    def: GET_ATTACHMENT_TRANSLATION_DEF,
    run: async ({ ctx, requestId, args }) => {
      const t = await readTranslation(ctx, String(args.attachment_id ?? ''), String(args.language ?? ''));
      return t ?? validationProblem(requestId, `get_attachment_translation: no ${String(args.language)} translation of ${String(args.attachment_id)}`);
    },
  },
  ...entriesOf(LIFECYCLE_TOOL_DEFS, LIFECYCLE_TOOL_RUNS),
  // Direct-execute export, committed as kind:'human'.
  ...entriesOf(EXPORT_TOOL_DEFS, {
    export_gedcom_7: ({ ctx, requestId, args }) => parsed(parseExportGedcom7Args(args, requestId), (p) => executeExportGedcom7(ctx, requestId, p)),
  }),
  ...BRANCH_TOOL_ENTRIES,
];

/** The whole table, in `tools/list` order. */
export function buildToolTable(registry: OperationRegistry): ToolEntry[] {
  return [...LEADING_ENTRIES, ...registryEntries(registry), ...TRAILING_ENTRIES];
}

/** Tools that read refs explicitly and always run on main (no branch lease). */
export const MAIN_ONLY_TOOLS: ReadonlySet<string> = new Set([...LEADING_ENTRIES, ...TRAILING_ENTRIES].filter((e) => e.mainOnly).map((e) => e.def.name));
