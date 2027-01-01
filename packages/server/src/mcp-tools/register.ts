import { readTranslation } from '../operations/attachment-transcription.js';
import { PHOTO_READ_TOOL_DEFS, PHOTO_READ_TOOL_NAMES, executePhotoReadTool } from '../photos/mcp.js';
import { COLLECTION_READ_TOOL_DEFS, COLLECTION_READ_TOOL_NAMES, executeCollectionReadTool } from '../collections/mcp.js';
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
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { ServerContext } from '../context.js';
import { LOCAL_PRINCIPAL, type Principal, type SnapshotProvenance } from '@ancestry-manager/core';
import { allowed, capabilityForTool } from '../auth/permissions.js';
import { actingPrincipal, runAs } from '../auth/acting.js';
import { refProvenance, runAsTokenWrite } from '../auth/direct-write-policy.js';
import { requestFingerprint, stageOperation } from '../operations/execute.js';
import {
  validateProvenanceEnvelope,
  envelopeToAgentProvenance,
  type ProvenanceEnvelope,
} from '../provenance/validate.js';
import {
  attachmentContentProblem,
  blobIntegrityProblem,
  blobMissingProblem,
  blobUnavailableProblem,
  busyProblem,
  ERROR_TYPES,
  internalProblem,
  isProblemDetails,
  problem,
  validationProblem,
  type ProblemDetails,
  safeServerProblem,
  serverErrorLogLevel,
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
import { BranchError, DIFF_ENTITY_TYPES, getProcessedRequest, MAIN_BRANCH, recordProcessedRequest } from '@ancestry-manager/core';
import { acquireBranch, parseBranchName, runInBranch } from '../branch/acting-branch.js';
import { branchErrorType } from '../routes/branches.js';
import { executeDiffEntity, executeGetBranchChanges } from '../routes/diff.js';
import { executeCreateSnapshot, executeListSnapshots } from '../routes/snapshots.js';
import { executeDiscardBranch, executeOpenBranch, executeRequestReview, listBranches } from '../routes/branches.js';
import { executeListMerges, executeMergeBranch, executeUndoMerge, executeUpdateBranch } from '../routes/branch-merge.js';
import { RequestIdReusedError } from '@ancestry-manager/core';
import { requestIdReusedProblem } from '../plugins/error-handler.js';
import { assertToolWritePolicyListed, decideRefWrite, isReadCapability, writePolicyForTool } from '../auth/branch-write-policy.js';
import { AttachmentContentError, BlobIntegrityError, BlobNotFoundError, BlobUnavailableError, DuplicateBatchError, isRepoBusyError, newRequestId, perfEnabled, recordSpan, validateBatchId } from '@ancestry-manager/core';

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
        // Story 8.3 — category_prefix filter. Must start with `category:`.
        // Forbidden chars: NUL/control + backslash (SQL ESCAPE char).
        // `%` and `_` are escaped at the buildWhere layer (P-HIGH-1 review
        // patch — they're legitimate in tag values like `category:family_reppot`).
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
        // Story 7.3 — three new filters powering the review-queue page.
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
  // Story 7.1 — read-only `list_batches`. start_batch + end_batch are in
  // LIFECYCLE_TOOL_DEFS (write-ish — require AI provenance).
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
 * Story 7.1 — batch lifecycle tools. `start_batch` and `end_batch` REQUIRE
 * the `_provenance` envelope per Top-10 Rule 2 (write-ish: they mutate the
 * `batches` table). `list_batches` is in READ_TOOL_DEFS — no provenance.
 */
const LIFECYCLE_TOOL_DEFS: Array<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}> = [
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
 * Story 7.7 — `export_gedcom_7` tool. Direct-execute write committed as
 * `kind:'human'`; no `_provenance` envelope required (parallel to
 * approve_staged_write / reject_staged_write).
 */
const EXPORT_TOOL_DEFS: Array<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}> = [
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

  const tools = [
      ...READ_TOOL_DEFS,
      ...writeTools,
      ...STAGING_TOOL_DEFS,
      ...BULK_TOOL_DEFS,
      UPLOAD_TOOL_DEF,
      ...TODO_TOOL_DEFS,
      QUALITY_TOOL_DEF,
      ...BLOB_TOOL_DEFS,
      ...PHOTO_READ_TOOL_DEFS,
      ...COLLECTION_READ_TOOL_DEFS,
      {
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
      },
      ...LIFECYCLE_TOOL_DEFS,
      ...EXPORT_TOOL_DEFS,
      {
        name: 'list_branches',
        description:
          'List the branches of the archive: main (the research) first, then the others, each with its title, purpose, kind (ai, plain…), who opened it, how many changes it has that main lacks (ahead) and main has that it lacks (behind), whether review was requested, proposals still waiting on it, and whether it is open now. Pass a branch name as `branch` to any other tool to read or write on it. review_requested: true lists only the branches waiting for review (they appear in the researcher\'s review queue beside proposals; decide one record by record with merge_branch).',
        inputSchema: {
          type: 'object',
          properties: { review_requested: { type: 'boolean', description: 'true: only branches whose review was requested and that have not changed since; false: the other branches. Either way main is left out.' } },
          additionalProperties: false,
        },
      },
      // Story 29.3 — per-record diff.
      {
        name: 'diff_entity',
        description:
          'Compare one record (person, source, place…) between two points of the archive, field by field, with the notes as line changes. `from` and `to` each take main, a branch name, a snapshot tag (snap/…) or a commit SHA. The answer is added, deleted, modified, moved (same content, new folder) or unchanged, with `names` for the records it mentions. The branch argument is not used here; pass refs.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', maxLength: 40, description: 'Record id, e.g. P-…' },
            from: { type: 'string', maxLength: 250, description: 'main, a branch, snap/<slug>, or a commit SHA.' },
            to: { type: 'string', maxLength: 250, description: 'main, a branch, snap/<slug>, or a commit SHA.' },
          },
          required: ['id', 'from', 'to'],
          additionalProperties: false,
        },
      },
      {
        name: 'get_branch_changes',
        description:
          'What a branch changed, compared with where it left main: counts per record type and all changed ids (first page), then the changes field by field, a page at a time. Pass the returned next_cursor to get the next page. The branch argument is not used here; pass the branch as `name`.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', maxLength: 200, description: 'The branch (not main).' },
            types: { type: 'array', items: { type: 'string', enum: [...DIFF_ENTITY_TYPES] }, maxItems: DIFF_ENTITY_TYPES.length, description: 'Only these record types (person, source, place…).' },
            cursor: { type: 'string', maxLength: 1000, description: 'next_cursor from the previous page.' },
            limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Changes per page (default 50).' },
          },
          required: ['name'],
          additionalProperties: false,
        },
      },
      // Story 29.5 — an agent's own branch (git-refs-spec §4, §6, §11).
      {
        name: 'open_branch',
        description:
          'Open your own branch for bulk or coherent work (an import, a family line, more than about 20 writes). It is named ai/<you>/<title> and starts from main (or from a snapshot, `from: "snap/<slug>"`). Then pass its name as `branch` on every call: your writes there apply at once (status "applied"), nothing is staged, and main is untouched until the researcher merges the branch. Call request_branch_review when done. Opening the same title again answers status "exists" with the same branch.',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', minLength: 1, maxLength: 200, description: 'One line, e.g. "Smith letters import". The branch name is made from it.' },
            purpose: { type: 'string', maxLength: 2000, description: 'What you will do on the branch and why.' },
            from: { type: 'string', maxLength: 100, description: 'main (default) or a snapshot, snap/<slug>.' },
            _provenance: PROVENANCE_SCHEMA,
            _request_id: REQUEST_ID_SCHEMA,
          },
          required: ['title', '_provenance'],
          additionalProperties: false,
        },
      },
      {
        name: 'request_branch_review',
        description:
          'Ask the researcher to review a branch you finished: the branch is `name`, else the `branch` you pass. The summary says what it holds (what you added or changed, the sources, anything uncertain). Writing to the branch afterwards withdraws the request until you ask again.',
        inputSchema: {
          type: 'object',
          properties: {
            summary: { type: 'string', minLength: 1, maxLength: 2000 },
            name: { type: 'string', maxLength: 200, description: 'The branch (not main). Default: the branch argument.' },
            _provenance: PROVENANCE_SCHEMA,
            _request_id: REQUEST_ID_SCHEMA,
          },
          required: ['summary', '_provenance'],
          additionalProperties: false,
        },
      },
      {
        name: 'discard_branch',
        description:
          'Throw away one of your branches, with your reasoning: its changes leave the app (main is not touched) and its last state is kept as a tag (discarded/…), so it can be brought back. Only your own branches, unless you may approve.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 200 },
            reasoning: { type: 'string', minLength: 1, maxLength: 2000 },
            _provenance: PROVENANCE_SCHEMA,
            _request_id: REQUEST_ID_SCHEMA,
          },
          required: ['name', 'reasoning', '_provenance'],
          additionalProperties: false,
        },
      },
      // Story 29.6 — merge a branch into main per record (git-refs-spec §9).
      {
        name: 'merge_branch',
        description:
          'Merge a branch into main, record by record, with your reasoning. Call it first with dry_run: true: the answer lists every record the branch changed (added, deleted, modified), whether main changed it too, and its conflicts (field paths such as /display_name, /relations/parent:P-…, body, entity, file:translations/…). Then call it again with tip (required: the tip from the dry run, so a branch that moved since is refused; main likewise refuses a moved main), a decision per record (approve or reject, with reasoning) or all: "approve" for every record without conflicts, and resolutions for each conflict you approve (path → "main", "branch" or {"value": …}). The result is one commit on main that records every decision; the branch is deleted (its last state kept as a merged/… tag) unless keep_branch. Refused while the branch has proposals waiting, or when the merged archive would break (a missing or dangling reference, a one-sided relation, more than two birth parents, an ancestry cycle, a schema error). Needs the approve capability; agents that have it may merge.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 200, description: 'The branch to merge (not main).' },
            dry_run: { type: 'boolean', description: 'Only answer the plan; nothing changes.' },
            decisions: {
              type: 'array',
              maxItems: 5000,
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', maxLength: 40 },
                  decision: { type: 'string', enum: ['approve', 'reject'] },
                  reasoning: { type: 'string', maxLength: 2000 },
                  resolutions: { type: 'object', description: 'Conflict path → "main", "branch" or {"value": …}.' },
                },
                required: ['id', 'decision'],
                additionalProperties: false,
              },
            },
            all: { type: 'string', enum: ['approve'], description: 'Approve every record without conflicts that has no decision.' },
            reasoning: { type: 'string', minLength: 1, maxLength: 4000, description: 'Why the merge is right (required unless dry_run).' },
            keep_branch: { type: 'boolean', description: 'Keep the branch after the merge (default: delete it).' },
            tip: { type: 'string', maxLength: 64, description: 'The branch tip the dry run answered (required unless dry_run).' },
            main: { type: 'string', maxLength: 64, description: 'Main\'s tip the dry run answered: a main that moved since is refused (409 main_moved).' },
            _provenance: PROVENANCE_SCHEMA,
            _request_id: REQUEST_ID_SCHEMA,
          },
          required: ['name', '_provenance'],
          additionalProperties: false,
        },
      },
      {
        name: 'update_branch_from_main',
        description:
          'Bring main\'s newer changes into a branch (your own, unless you may approve), so it is reviewed against today\'s main. dry_run: true answers what would come in and the conflicts; give resolutions per record (record id → path → "main", "branch" or {"value": …}). Main is not touched.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 200, description: 'The branch (not main). Default: the branch argument.' },
            dry_run: { type: 'boolean' },
            resolutions: { type: 'object', description: 'Record id → { conflict path → "main" | "branch" | {"value": …} }.' },
            tip: { type: 'string', maxLength: 64, description: 'The branch tip the dry run answered (optional): a branch that moved since is refused (409 branch_moved).' },
            main: { type: 'string', maxLength: 64, description: 'Main\'s tip the dry run answered (optional): a main that moved since is refused (409 main_moved).' },
            _provenance: PROVENANCE_SCHEMA,
            _request_id: REQUEST_ID_SCHEMA,
          },
          required: ['_provenance'],
          additionalProperties: false,
        },
      },
      {
        name: 'undo_merge',
        description:
          'Undo a merge on main (see list_merges), or only one record of it (id): each record goes back to its version just before the merge, as a new change on main with your reasoning. Refused for a record changed on main since the merge, or when putting it back would leave a broken reference or a one-sided relation. Needs the approve capability; agents that have it may undo.',
        inputSchema: {
          type: 'object',
          properties: {
            commit: { type: 'string', minLength: 7, maxLength: 40, description: 'The merge commit (from list_merges).' },
            id: { type: 'string', maxLength: 40, description: 'Only this record.' },
            reasoning: { type: 'string', minLength: 1, maxLength: 4000 },
            _provenance: PROVENANCE_SCHEMA,
            _request_id: REQUEST_ID_SCHEMA,
          },
          required: ['commit', 'reasoning', '_provenance'],
          additionalProperties: false,
        },
      },
      {
        name: 'list_merges',
        description: 'The merges into main, newest first: the branch, who decided, the reasoning, each record\'s decision with its reasoning, names, and which records were undone since.',
        inputSchema: {
          type: 'object',
          properties: { limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Default 20.' } },
          additionalProperties: false,
        },
      },
      // Story 29.2 — snapshots.
      {
        name: 'list_snapshots',
        description:
          'List the snapshots of the archive, newest first: each a named point of the research with a title, the reasoning, who took it and when. View one read-only by passing its name (snap/<slug>) as `branch` to any read tool; compare a record with it through diff_entity { from: "snap/<slug>", to: "main" }.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      },
      {
        name: 'create_snapshot',
        description:
          'Take a snapshot: name the state of the research now (or of a branch or commit given as `at`), with your reasoning. Take one before a large import or a risky change, so the researcher can always see and compare what was known before. Applied at once (a snapshot changes no record and is never moved). Repeating the same title on the same point answers status "exists".',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', minLength: 1, maxLength: 200, description: 'One line, e.g. "Before the DNA results".' },
            reasoning: { type: 'string', minLength: 1, maxLength: 2000, description: 'Why this point matters.' },
            at: { type: 'string', maxLength: 250, description: 'main, a branch name or a commit SHA (7–40 hex). Default: the branch you work on (`branch`), else main. Tags are refused.' },
            _provenance: PROVENANCE_SCHEMA,
            _request_id: REQUEST_ID_SCHEMA,
          },
          required: ['title', 'reasoning', '_provenance'],
          additionalProperties: false,
        },
      },
  ];
  // Story 29.4 — every tool takes an optional `branch` (default main).
  // Copies: the schema objects may be shared with other callers.
  for (let i = 0; i < tools.length; i++) {
    const t = tools[i]!;
    const schema = t.inputSchema as { properties?: Record<string, unknown> };
    tools[i] = { ...t, inputSchema: { ...schema, properties: { ...(schema.properties ?? {}), branch: BRANCH_ARG_SCHEMA } } as typeof t.inputSchema };
  }
  // Story 35.3 — every tool that isn't a read has an entry in the branch-write policy's table.
  for (const t of tools) assertToolWritePolicyListed(t.name, capabilityForTool(t.name), !MAIN_ONLY_TOOLS.has(t.name));
  // Story 25.1 — per-tool spans use only published names, so a client can't
  // grow the stats with arbitrary tool names.
  const knownToolNames = new Set(tools.map((t) => t.name));

  // Story 27.4: list only the tools the caller may use (`local` sees all).
  server.setRequestHandler(ListToolsRequestSchema, (_req, extra) => {
    const principal = principalFromAuthInfo(extra?.authInfo);
    if (!principal) throw new Error('not allowed: invalid credentials'); // 27.4 review: refuse, don't list nothing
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
    // Story 20.1: a malformed idempotency key used to be ignored silently,
    // which turned the caller's "safe retry" into a duplicate. Refuse it.
    if (suppliedId !== undefined && !validSupplied) {
      return formatToolError(
        validationProblem(requestId, '_request_id must be a 26-character ULID (Crockford base32, uppercase)'),
      );
    }

    // Story 27.3 — the permission table (auth/permissions.ts). Every caller is
    // `local` until Story 27.4 puts a token principal in the transport's auth info.
    const principal = principalFromAuthInfo(extra?.authInfo);
    const gate = mcpToolGate(principal, name);
    if (gate !== null) {
      ctx.logger.warn({ tool: String(name).slice(0, 64), request_id: requestId, reason: gate }, 'mcp tool refused');
      return formatToolError(
        problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: gate, requestId }),
      );
    }

    // Story 29.4 — the branch to work on: the `branch` argument, else the
    // HTTP request's X-Rootline-Branch (streamable HTTP), else main. Taken out
    // of the args before dispatch (schemas refuse unknown properties). The
    // context is held open until the call returns.
    const { branch: branchArg, ...toolArgs } = args;
    let lease;
    try {
      const header = extra?.requestInfo?.headers?.['x-rootline-branch'];
      const named = () => parseBranchName(branchArg) ?? parseBranchName(header, { encoded: true });
      // Review 29.2 — create_snapshot takes the branch it is called on as `at` when `at` is absent.
      if (name === 'create_snapshot' && toolArgs.at === undefined) {
        const at = named();
        if (at !== null) toolArgs.at = at;
      }
      // Review 29.5 — open_branch starts from `from` and discard_branch acts on
      // `name`; a `branch` argument naming another branch would be ignored
      // silently, so it is refused with the argument to use instead.
      if (name === 'open_branch' || name === 'discard_branch' || name === 'merge_branch' || name === 'update_branch_from_main') {
        const given = parseBranchName(branchArg);
        if (given !== null && given !== MAIN_BRANCH && !(name !== 'open_branch' && (given === toolArgs.name || (name === 'update_branch_from_main' && toolArgs.name === undefined)))) {
          throw new BranchError(
            name === 'open_branch'
              ? 'open_branch starts from main; to start from a snapshot pass `from: "snap/<slug>"`, not `branch`'
              : `${name} acts on the branch in \`name\`; leave \`branch\` out`,
            400,
            'invalid_branch',
          );
        }
      }
      // Story 29.5 — request_branch_review (29.6: and update_branch_from_main) acts on the branch it is called on when `name` is absent.
      if ((name === 'request_branch_review' || name === 'update_branch_from_main') && toolArgs.name === undefined) {
        const on = named();
        if (on !== null) toolArgs.name = on;
      }
      // Story 29.3 — main-only tools take refs explicitly; a branch never opens for them.
      const wanted = MAIN_ONLY_TOOLS.has(name) ? null : named();
      lease = await acquireBranch(ctx.branches, wanted);
    } catch (err) {
      if (err instanceof BranchError) {
        const pd = { ...problem({ type: branchErrorType(err), title: 'Branch not available', status: err.status, detail: `${err.code}: ${err.message}`, requestId }), code: err.code } as ProblemDetails;
        logServerError(ctx, name, requestId, pd);
        return formatToolError(pd);
      }
      // Review 35.6 — anything else (a git failure opening the worktree) is an internal fault:
      // logged (redacted) under the request id, a generic answer — never the raw message through the SDK.
      ctx.logger.error({ err, tool: name, request_id: requestId }, 'unhandled MCP tool error');
      return formatToolError(internalProblem(requestId, 'internal error'));
    }
    const branchCtx = lease?.ctx;
    // Story 35.3 — the one branch-write policy (auth/branch-write-policy.ts) for every tool that
    // changes something on the call's ref: read-only refs, workspaces, ai/ ownership, main.
    // Branch tools that name their branch (main-only) ask it in their executors.
    const cap = capabilityForTool(name);
    const policy = writePolicyForTool(name);
    if (policy?.scope === 'ref' && !isReadCapability(cap)) {
      let decision;
      try {
        decision = await decideRefWrite({ principal, ref: branchCtx, entry: policy, capability: cap, mainRoot: ctx.main?.root ?? ctx.dataRepoRoot, requestId });
      } catch (err) {
        lease?.release();
        // Review 35.6 — as above: logged, generic answer.
        ctx.logger.error({ err, tool: name, request_id: requestId }, 'unhandled MCP tool error');
        return formatToolError(internalProblem(requestId, 'internal error'));
      }
      if (decision.outcome === 'refuse') {
        lease?.release();
        return formatToolError(decision.problem as never);
      }
    }

    // Story 25.1 — per-tool timing for every transport (perf mode only).
    const perfOn = perfEnabled();
    const toolStart = perfOn ? performance.now() : 0;
    let toolOk = false;
    try {
      // Every call runs as its own principal (local included), so nothing from an
      // enclosing request context can change who a write is attributed to.
      // Review 35.2 — a token's tool call is recorded as the token in every write it makes (approvals too).
      const run = () => runAs(principal!, () => runAsTokenWrite(principal, (toolArgs as Record<string, unknown> | undefined)?._provenance, requestId, () => dispatchTool(ctx, registry, name, toolArgs, requestId)));
      const result = await (branchCtx ? runInBranch(branchCtx, run) : run());
      toolOk = !isProblemDetails(result);
      // Story 35.6 — a 5xx answer's original detail goes to the log (redacted); the agent gets the safe body.
      if (isProblemDetails(result)) logServerError(ctx, name, requestId, result);
      return formatToolResult(result);
    } catch (err) {
      // Story 25.2 — waited too long for the repo write lock: busy, not internal.
      if (isRepoBusyError(err)) {
        ctx.logger.warn({ tool: name, request_id: requestId, label: err.label, waited_ms: Math.round(err.waitedMs) }, 'write queue busy');
        return formatToolError(busyProblem(requestId, err.waitedMs));
      }
      // Story 26.3 — the blob store is unreachable and the file isn't cached: retryable, not internal.
      if (err instanceof BlobUnavailableError) {
        ctx.logger.warn({ tool: name, request_id: requestId, err: err.message }, 'blob store unavailable');
        return formatToolError(blobUnavailableProblem(requestId, err.message));
      }
      // Story 26.4 — a record whose blob is missing or damaged.
      if (err instanceof BlobNotFoundError) {
        ctx.logger.error({ tool: name, request_id: requestId, err: err.message }, 'blob missing from the store');
        return formatToolError(blobMissingProblem(requestId));
      }
      if (err instanceof BlobIntegrityError) {
        ctx.logger.error({ tool: name, request_id: requestId, err: err.message }, 'blob integrity failure');
        return formatToolError(blobIntegrityProblem(requestId, err.message));
      }
      if (err instanceof AttachmentContentError) {
        ctx.logger.error({ tool: name, request_id: requestId, code: err.code }, 'attachment content unavailable');
        return formatToolError(attachmentContentProblem(requestId, err));
      }
      // Story 29.5 — the request id was already used on another branch.
      if (err instanceof RequestIdReusedError) return formatToolError(requestIdReusedProblem(requestId, err));
      // Unhandled throw — surface as a 500 (not a 400 validation). The
      // dispatch path returns ProblemDetails for *expected* errors;
      // anything reaching this catch is an internal fault.
      ctx.logger.error({ err, tool: name, request_id: requestId }, 'unhandled MCP tool error');
      const pd = internalProblem(requestId, 'internal error');
      return formatToolError(pd);
    } finally {
      lease?.release();
      if (perfOn) {
        const duration = performance.now() - toolStart;
        recordSpan(`mcp.tool.${knownToolNames.has(name) ? name : 'unknown'}`, duration);
        ctx.logger.info(
          { msg: 'mcp_tool', tool: name, request_id: requestId, duration_ms: Math.round(duration), ok: toolOk },
          'mcp_tool',
        );
      }
    }
  });
}

/**
 * Story 20.1 — published so agents know retries are safe. Without it in the
 * schema (which sets additionalProperties:false) strict clients strip the
 * field and every retry stages a duplicate.
 */
const REQUEST_ID_SCHEMA = {
  type: 'string',
  pattern: '^[0-9A-HJKMNP-TV-Z]{26}$',
  description:
    'Optional idempotency key: a fresh ULID per logical write. Retrying with the same _request_id and the same arguments returns the original result instead of staging a duplicate; reusing it with different arguments is refused (409). Omit it and the server mints one, so a retry after a dropped connection would stage a second copy.',
} as const;

function buildWriteInputSchema(argsSchema: Record<string, unknown>): Record<string, unknown> {
  // Merge the operation's own argsSchema with the required `_provenance`
  // envelope. The result is the tool's discoverable inputSchema.
  const properties = {
    ...((argsSchema.properties as Record<string, unknown>) ?? {}),
    _provenance: PROVENANCE_SCHEMA,
    _batch_id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,100}$' },
    _request_id: REQUEST_ID_SCHEMA,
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

/** Story 29.3 — tools that read refs explicitly and always run on main (no branch lease). */
export const MAIN_ONLY_TOOLS: ReadonlySet<string> = new Set(['diff_entity', 'get_branch_changes', 'list_snapshots', 'create_snapshot', 'list_branches', 'open_branch', 'request_branch_review', 'discard_branch', 'merge_branch', 'update_branch_from_main', 'undo_merge', 'list_merges']);


const BRANCH_ARG_SCHEMA = {
  type: 'string',
  maxLength: 200,
  description: 'Branch to work on (default main). See list_branches.',
} as const;

/** Story 35.3 — a branch or snapshot tool's provenance; a token's `human-ui` shim is the token's own. */
const agentRef = (envelope: ProvenanceEnvelope): SnapshotProvenance => refProvenance(actingPrincipal(), { kind: 'agent', ...envelope });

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
    case 'list_branches':
      // Review 29.7 — as the route: a value that is not true or false is refused, not ignored.
      if (args.review_requested !== undefined && typeof args.review_requested !== 'boolean') return validationProblem(requestId, 'list_branches: review_requested must be true or false');
      return listBranches(ctx, typeof args.review_requested === 'boolean' ? { reviewRequested: args.review_requested } : {});
    case 'diff_entity':
      return executeDiffEntity(ctx, requestId, args);
    case 'get_branch_changes':
      return executeGetBranchChanges(ctx, requestId, args);
    case 'list_snapshots':
      return executeListSnapshots(ctx);
    case 'create_snapshot':
      return withToolLedger(ctx, requestId, name, args, (rest, envelope) => executeCreateSnapshot(ctx, requestId, rest, agentRef(envelope)));
    // Story 29.5 — an agent's branch. Applied at once (refs), so the retry
    // ledger keeps each result like create_snapshot's.
    case 'open_branch':
      return withToolLedger(ctx, requestId, name, args, (rest, envelope) => executeOpenBranch(ctx, requestId, rest, agentRef(envelope), { agent: true }));
    case 'request_branch_review':
      return withToolLedger(ctx, requestId, name, args, (rest) => executeRequestReview(ctx, requestId, rest));
    case 'discard_branch':
      return withToolLedger(ctx, requestId, name, args, (rest) => executeDiscardBranch(ctx, requestId, rest));
    // Story 29.6 — merge per record. The core keeps each result in the retry
    // ledger itself (a dry run uses none), so no withToolLedger here.
    case 'merge_branch':
      return withProvenance(requestId, args, (rest, envelope) => executeMergeBranch(ctx, requestId, rest, agentRef(envelope)));
    case 'update_branch_from_main':
      return withProvenance(requestId, args, (rest, envelope) => executeUpdateBranch(ctx, requestId, rest, agentRef(envelope)));
    case 'undo_merge':
      return withProvenance(requestId, args, (rest, envelope) => executeUndoMerge(ctx, requestId, rest, agentRef(envelope)));
    case 'list_merges':
      return executeListMerges(ctx, requestId, args);
    case 'list_batches': {
      // Story 7.1: read tool, no provenance required.
      const parsed = parseListBatchesArgs(args, requestId);
      if (isProblemDetails(parsed)) return parsed;
      return executeListBatches(ctx, parsed);
    }
  }

  // Story 7.7 — `export_gedcom_7` direct-execute tool. No `_provenance`
  // envelope (parallel to approve/reject_staged_write); commits as kind:'human'.
  if (name === 'export_gedcom_7') {
    const parsed = parseExportGedcom7Args(args, requestId);
    if (isProblemDetails(parsed)) return parsed;
    return executeExportGedcom7(ctx, requestId, parsed);
  }

  // Staging tools — human-initiated, no provenance envelope.
  if (name === 'approve_staged_write') {
    const parsed = parseApproveArgs(args, requestId);
    if (isProblemDetails(parsed)) return parsed;
    return executeApproveStagedWrite(ctx, registry, requestId, parsed);
  }
  // Epic 23 — tree quality (read-only).
  if (name === 'get_tree_quality') return executeQualityTool(ctx, requestId, args);
  // Story 26.4 — read-only blob audit tools (no delete over MCP).
  if (name === 'audit_blobs' || name === 'find_unreferenced_attachments') return executeBlobTool(ctx, requestId, name, args);
  // Epic 24 — albums and photos (read-only; writes are registry operations).
  if (PHOTO_READ_TOOL_NAMES.has(name)) return executePhotoReadTool(ctx, name, requestId, args);
  // Collections and people on sources (read-only; writes are registry operations).
  if (COLLECTION_READ_TOOL_NAMES.has(name)) return executeCollectionReadTool(ctx, name, requestId, args);
  if (name === 'get_attachment_translation') {
    const t = await readTranslation(ctx, String(args.attachment_id ?? ''), String(args.language ?? ''));
    return t ?? validationProblem(requestId, `get_attachment_translation: no ${String(args.language)} translation of ${String(args.attachment_id)}`);
  }

  // Story 22.1 — research to-dos: written directly (not staged), with provenance.
  if (name === 'list_todos') {
    const parsed = parseListTodosArgs(args, requestId);
    if (isProblemDetails(parsed)) return parsed;
    return executeListTodos(ctx, parsed);
  }
  if (name === 'add_todo' || name === 'update_todo') {
    const envelope = validateProvenanceEnvelope(args._provenance, requestId);
    if (isProblemDetails(envelope)) return envelope;
    const by = envelopeToAgentProvenance(envelope as ProvenanceEnvelope);
    if (name === 'add_todo') {
      const parsed = parseCreateTodoArgs(args, requestId);
      if (isProblemDetails(parsed)) return parsed;
      return executeCreateTodo(ctx, requestId, parsed, by);
    }
    const parsed = parseUpdateTodoArgs(args, requestId);
    if (isProblemDetails(parsed)) return parsed;
    return executeUpdateTodo(ctx, requestId, parsed, by);
  }

  // Story 20.4 — binary upload (not staged, like POST /api/upload_attachment).
  if (name === 'upload_attachment') {
    return executeUploadAttachmentTool(ctx, requestId, args);
  }

  // Story 20.3 — bulk approve / reject (by batch_id or id list).
  if (name === 'bulk_approve_staged_writes') {
    return executeMcpBulk('approve', ctx, registry, requestId, args);
  }
  if (name === 'bulk_reject_staged_writes') {
    return executeMcpBulk('reject', ctx, registry, requestId, args);
  }
  if (name === 'reject_staged_write') {
    const parsed = parseRejectArgs(args, requestId);
    if (isProblemDetails(parsed)) return parsed;
    return executeRejectStagedWrite(ctx, requestId, parsed);
  }

  // Story 7.1 — batch lifecycle tools. Require `_provenance` envelope.
  if (name === 'start_batch') {
    const envelope = validateProvenanceEnvelope(args._provenance, requestId);
    if (isProblemDetails(envelope)) return envelope;
    const stripped = omitMcpExtensions(args);
    const parsed = parseStartBatchArgs(stripped, requestId);
    if (isProblemDetails(parsed)) return parsed;
    // P6 review patch: map DuplicateBatchError to a problem-details
    // 409. Symmetric with the HTTP route.
    try {
      return executeStartBatch(ctx, parsed, envelope as ProvenanceEnvelope);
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
  }
  if (name === 'end_batch') {
    const envelope = validateProvenanceEnvelope(args._provenance, requestId);
    if (isProblemDetails(envelope)) return envelope;
    const stripped = omitMcpExtensions(args);
    const parsed = parseEndBatchArgs(stripped, requestId);
    if (isProblemDetails(parsed)) return parsed;
    return executeEndBatch(ctx, requestId, parsed);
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

/** Story 29.6 — provenance required; the rest of the arguments without the MCP extensions. */
async function withProvenance(
  requestId: string,
  args: Record<string, unknown>,
  run: (rest: Record<string, unknown>, envelope: ProvenanceEnvelope) => Promise<unknown>,
): Promise<unknown> {
  const envelope = validateProvenanceEnvelope(args._provenance, requestId);
  if (isProblemDetails(envelope)) return envelope;
  const { _provenance: _ignored, _request_id: _rid, ...rest } = args;
  return run(rest, envelope as ProvenanceEnvelope);
}

/**
 * Review 29.2, Story 29.5 — a main-only tool applied at once (snapshots,
 * branches): provenance required, and the retry ledger (`processed_requests`,
 * main's) keeps the result, so the same call with the same `_request_id`
 * answers it again and other arguments are `409 request_id_reused`.
 */
async function withToolLedger(
  ctx: ServerContext,
  requestId: string,
  tool: string,
  args: Record<string, unknown>,
  run: (rest: Record<string, unknown>, envelope: ProvenanceEnvelope) => Promise<unknown>,
): Promise<unknown> {
  const envelope = validateProvenanceEnvelope(args._provenance, requestId);
  if (isProblemDetails(envelope)) return envelope;
  const { _provenance: _ignored, _request_id: _rid, ...rest } = args;
  const ledger = ctx.main?.index ?? ctx.index;
  const fingerprint = requestFingerprint(tool, rest);
  const prior = getProcessedRequest(ledger, requestId) as { operation?: string; fingerprint?: string; result?: unknown } | null;
  if (prior !== null) {
    if (prior.operation === tool && prior.fingerprint === fingerprint) return prior.result;
    return {
      ...problem({ type: ERROR_TYPES.conflict, title: 'Request id reused', status: 409, detail: `request_id_reused: _request_id ${requestId} was already used for another call; reuse a request id only to retry the identical call`, requestId }),
      code: 'request_id_reused',
    };
  }
  const made = await run(rest, envelope as ProvenanceEnvelope);
  if (!isProblemDetails(made)) recordProcessedRequest(ledger, requestId, { operation: tool, fingerprint, result: made });
  return made;
}

function omitMcpExtensions<T extends Record<string, unknown>>(args: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(args)) {
    if (k === '_provenance' || k === '_batch_id' || k === '_request_id') continue;
    out[k] = args[k];
  }
  return out as Partial<T>;
}

/**
 * Story 35.6 / review 35.6 — a 5xx answer's original detail, logged once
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
  // Story 35.6 — 5xx bodies: generic for `internal`, redacted otherwise (the original is logged by the caller).
  return {
    content: [{ type: 'text', text: JSON.stringify(safeServerProblem(pd)) }],
    isError: true,
  };
}

/**
 * Story 27.3 — the caller's principal from the MCP transport's auth info.
 * Story 27.4 sets `authInfo.extra.principal` for personal tokens; stdio and the
 * Story 11.4 shared /mcp token carry none and act as `local`, as before.
 */
export function principalFromAuthInfo(info: { extra?: Record<string, unknown> } | undefined): Principal | undefined {
  if (!info?.extra || !Object.hasOwn(info.extra, 'principal')) return LOCAL_PRINCIPAL;
  // A principal was supplied: it must be well formed, or nothing is allowed
  // (27.3 review: never fall back to `local` for a malformed one).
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
 * Null when `principal` may call `tool`, else the reason. Story 35.3 (review
 * I-17) — deny by default: a name that isn't in the permission table is refused
 * here (`not allowed: unknown tool`), never passed on.
 */
export function mcpToolGate(principal: Principal | undefined, tool: string): string | null {
  if (!principal) return 'not allowed: invalid credentials';
  const cap = capabilityForTool(tool);
  if (cap === undefined) return 'not allowed: unknown tool';
  return allowed(principal, cap) ? null : `not allowed: ${cap}`;
}
