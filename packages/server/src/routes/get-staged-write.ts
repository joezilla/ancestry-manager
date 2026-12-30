import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {
  getStagedWriteRow,
  loadStagingFile,
  readStagedWriteAnyStatus,
  type StagedWriteFrontmatter,
  type StagedWriteRow,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  internalProblem,
  isProblemDetails,
  notFoundProblem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { idsIn, nameOf, namesFor } from '../names.js';

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

interface GetStagedWriteInput {
  request_id?: string;
}

/**
 * Story 7.4 — Full-detail fetch for ONE staged write. The list endpoint
 * (`list_staged_writes`) returns row metadata only; the proposed payload +
 * markdown body live on disk and aren't worth bloating list rows for (NFR7's
 * 500-rows-in-≤2s budget). The detail page is per-click — one extra HTTP
 * round-trip is cheap.
 *
 * No MCP tool surface (AC16): the AI peer that staged the write already
 * knows what it staged; re-fetching is not a v0.5 use case for AI.
 */
export interface StagedWriteDetailDto {
  request_id: string;
  batch_id: string;
  status: 'proposed' | 'approved' | 'rejected';
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
  target_entity: string | null;
  operation: string;
  payload: unknown;
  human_decision: 'approve' | 'reject' | null;
  human_reasoning: string | null;
  updated: string;
  updated_by: { kind: 'human' } | { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  body: string;
  file_path: string;
  /** Story 32.4: the target's name (null when it isn't in the archive, e.g. a record still to be created). */
  target_name?: string | null;
  /** Story 32.4: names of the records the target and payload mention, by ID. */
  names?: Record<string, string>;
}

export async function executeGetStagedWrite(
  ctx: ServerContext,
  requestId: string,
  input: GetStagedWriteInput,
): Promise<StagedWriteDetailDto | ProblemDetails> {
  const detail = await loadStagedWriteDetail(ctx, requestId, input);
  if (isProblemDetails(detail)) return detail;
  // Story 32.4: names for the target and every record the payload mentions.
  const ids = idsIn(detail.payload);
  if (detail.target_entity) ids.add(detail.target_entity);
  return { ...detail, target_name: nameOf(ctx, detail.target_entity), names: namesFor(ctx, ids) };
}

async function loadStagedWriteDetail(
  ctx: ServerContext,
  requestId: string,
  input: GetStagedWriteInput,
): Promise<StagedWriteDetailDto | ProblemDetails> {
  if (typeof input.request_id !== 'string' || !ULID_PATTERN.test(input.request_id)) {
    return validationProblem(
      requestId,
      'get_staged_write: request_id must be a 26-char Crockford ULID',
    );
  }
  // Short-circuit on missing row so the not-found path doesn't rely on
  // string-matching `loadStagingFile`'s error message. `loadStagingFile`'s
  // other failure modes (fs read, parse) bubble up as 500.
  const row = getStagedWriteRow(ctx.index, input.request_id);
  if (row === undefined) {
    return notFoundProblem(
      requestId,
      `get_staged_write: no staged write found for request_id ${input.request_id}`,
    );
  }
  // Story 26.9: a decided write's file was deleted by its decision commit;
  // read it from git history (or from disk while it is not archived yet).
  if (row.status !== 'proposed') return decidedDetail(ctx, requestId, row);
  let loaded: Awaited<ReturnType<typeof loadStagingFile>>;
  try {
    loaded = await loadStagingFile(ctx.index, ctx.dataRepoRoot, input.request_id);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    // ENOENT means the staging file was removed between the row lookup
    // above and this read (manual cleanup, parallel rebuild, etc.). The
    // resource is genuinely gone — surface as 404 so the AC14 "Try again"
    // button doesn't retry against an absent file. Other failures (YAML
    // parse, EIO) stay as 500.
    if (e.code === 'ENOENT') {
      return notFoundProblem(
        requestId,
        `get_staged_write: staging file no longer present for request_id ${input.request_id}`,
      );
    }
    return internalProblem(
      requestId,
      `get_staged_write: failed to load staging file (${e.message})`,
    );
  }
  return {
    request_id: loaded.frontmatter.request_id,
    batch_id: loaded.frontmatter.batch_id,
    status: loaded.frontmatter.status,
    proposed_by: loaded.frontmatter.proposed_by,
    proposed_at: loaded.frontmatter.proposed_at,
    target_entity: loaded.rowTargetEntity,
    operation: loaded.rowOperation,
    payload: loaded.frontmatter.payload,
    human_decision: loaded.frontmatter.human_decision,
    human_reasoning: loaded.frontmatter.human_reasoning,
    updated: loaded.frontmatter.updated,
    updated_by: loaded.frontmatter.updated_by as StagedWriteDetailDto['updated_by'],
    body: loaded.body,
    file_path: loaded.relativePath,
  };
}

async function decidedDetail(
  ctx: ServerContext,
  requestId: string,
  row: StagedWriteRow,
): Promise<StagedWriteDetailDto | ProblemDetails> {
  let found: { frontmatter: StagedWriteFrontmatter; body: string } | null;
  try {
    // Not archived yet: the decided file is still on disk; else from history.
    found = await readStagedWriteAnyStatus(ctx.dataRepoRoot, row.file_path);
  } catch (err) {
    return internalProblem(requestId, `get_staged_write: failed to load the decided write (${(err as Error).message})`);
  }
  if (found === null) {
    return notFoundProblem(
      requestId,
      `get_staged_write: the decided write ${row.request_id} is not on disk or in history`,
    );
  }
  const fm = found.frontmatter;
  return {
    request_id: fm.request_id,
    batch_id: fm.batch_id,
    status: fm.status,
    proposed_by: fm.proposed_by as StagedWriteDetailDto['proposed_by'],
    proposed_at: fm.proposed_at,
    target_entity: row.target_entity,
    operation: row.operation,
    payload: fm.payload,
    human_decision: fm.human_decision,
    human_reasoning: fm.human_reasoning,
    updated: fm.updated,
    updated_by: fm.updated_by as StagedWriteDetailDto['updated_by'],
    body: found.body,
    file_path: row.file_path,
  };
}

export function registerGetStagedWriteRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.get(
    '/api/get_staged_write',
    async (request: FastifyRequest<{ Querystring: GetStagedWriteInput }>, reply: FastifyReply) => {
      const result = await executeGetStagedWrite(ctx, request.requestId, request.query ?? {});
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
  app.post(
    '/api/get_staged_write',
    async (request: FastifyRequest<{ Body: GetStagedWriteInput }>, reply: FastifyReply) => {
      const result = await executeGetStagedWrite(ctx, request.requestId, request.body ?? {});
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
}
