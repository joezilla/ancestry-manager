import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { getStagedWriteRow, loadStagingFile } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  internalProblem,
  isProblemDetails,
  notFoundProblem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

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
}

export async function executeGetStagedWrite(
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
  if (getStagedWriteRow(ctx.index, input.request_id) === undefined) {
    return notFoundProblem(
      requestId,
      `get_staged_write: no staged write found for request_id ${input.request_id}`,
    );
  }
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
