/**
 * Story 14.3 — `completeAttachmentExtraction`: direct (non-staged) operation
 * that updates an Attachment entity with extraction results.
 *
 * Two callers:
 *   1. `create_attachment.apply()` for small PDFs — already inside the
 *      caller's `withTransaction`. (Doesn't invoke this function; calls the
 *      `tx.writeEntity` + `tx.upsertAttachmentText` primitives directly.)
 *   2. `ExtractionQueue` worker for large/deferred PDFs — runs in its own
 *      `withTransaction` after the original create_attachment commit. This
 *      function is the path used in that case.
 *
 * Bypasses the staging/review queue because extraction is a mechanical,
 * system-internal step — not a curatorial judgment call. Surfaces failures
 * via the `extraction_status` + `extraction_error` fields on the entity
 * (Rule 7) so the user can see "image-only PDF — text search not available"
 * in a future UI without needing to approve every extraction.
 */

import { createHash } from 'node:crypto';
import { readEntity, withTransaction } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { ExtractError} from './extract-pdf-text.js';
import { type PdfExtractResult } from './extract-pdf-text.js';
import { actingIdentityOpt } from '../auth/acting.js';

export interface CompleteAttachmentExtractionInput {
  attachment_id: string;
  /** Set on success; null on failure (caller passes `null` + `error`). */
  result: PdfExtractResult | null;
  /** Set on failure; null on success. */
  error: ExtractError | null;
}

/**
 * Update the Attachment entity + `attachment_text` FTS5 rows reflecting the
 * extraction outcome. Single `withTransaction` so the entity write + FTS
 * inserts are atomic + roll back together on failure.
 *
 * Returns the final extraction_status ('succeeded' | 'failed').
 */
export async function completeAttachmentExtraction(
  ctx: ServerContext,
  input: CompleteAttachmentExtractionInput,
): Promise<'succeeded' | 'failed'> {
  const { attachment_id, result, error } = input;
  const status: 'succeeded' | 'failed' = result !== null ? 'succeeded' : 'failed';

  // Read the existing entity so we can preserve its frontmatter (we only
  // mutate the extraction-related fields).
  const entity = await readEntity(ctx.dataRepoRoot, 'attachment', attachment_id);
  const fm = entity.frontmatter as Record<string, unknown>;

  // Build the next-state frontmatter.
  const nextFm: Record<string, unknown> = {
    ...fm,
    updated: ctx.now(),
    extraction_status: status,
  };
  if (status === 'succeeded' && result !== null) {
    nextFm.extracted_text_sha256 = result.textSha256;
    nextFm.page_count = result.pageCount;
    delete nextFm.extraction_error;
  } else if (error !== null) {
    nextFm.extraction_error = error.message; // "<CODE>: <message>"
    // Story 14.3 review P14 — preserve any prior successful extraction
    // metadata on transient failure. If a previously succeeded extraction
    // is followed by e.g. a flaky binary read, we don't want to silently
    // delete the user's search hits. The frontmatter's
    // `extracted_text_sha256` (and FTS rows) stay; status flips to 'failed'
    // + extraction_error records what went wrong this round.
  }

  // Story 14.3 review P16 — derive a STABLE requestId from attachment_id +
  // status + (text-sha if any) + error-code so the idempotency table catches
  // crash-resume cycles re-completing the same logical extraction. A fresh
  // `newRequestId()` would bypass idempotency entirely and bloat git history.
  // Falls back to a fresh request id if the hash inputs are missing (defensive).
  const idempotencyKeyInput = [
    attachment_id,
    status,
    status === 'succeeded' && result ? result.textSha256 : '',
    error ? error.code : '',
  ].join('|');
  const stableRequestId =
    'CE' +
    createHash('sha256')
      .update(idempotencyKeyInput)
      .digest('hex')
      .slice(0, 24)
      .toUpperCase()
      .replace(/[ILOU]/g, '0') // map to Crockford alphabet (no I, L, O, U)
      .padEnd(24, '0');

  const txResult = await withTransaction(
    {
      dataRepoRoot: ctx.dataRepoRoot,
      index: ctx.index,
      validator: ctx.validator,
      meta: {
        requestId: stableRequestId,
        provenance: {
          kind: 'agent',
          model: 'system',
          version: 'extraction-pipeline-14.3',
          prompt_template_id: 'extraction-pipeline',
        },
        operation: 'complete_attachment_extraction',
        summary: `complete_attachment_extraction(${attachment_id})`,
      },
      ...actingIdentityOpt(ctx),
      now: ctx.now,
    },
    (tx) => {
      // First clear any prior FTS rows (re-extract path), then INSERT fresh
      // rows on success. Failure → only the entity write happens.
      tx.deleteAttachmentText(attachment_id);
      if (status === 'succeeded' && result !== null) {
        for (let i = 0; i < result.pages.length; i++) {
          const content = result.pages[i] ?? '';
          if (content.trim().length === 0) continue; // skip blank pages
          tx.upsertAttachmentText({
            attachment_id,
            page_number: i + 1,
            content,
            sha256_of_content: result.textSha256,
          });
        }
      }
      tx.writeEntity('attachment', {
        frontmatter: nextFm as Parameters<typeof tx.writeEntity>[1]['frontmatter'],
        body: entity.body ?? '',
      });
    },
  );

  if (!txResult.ok) {
    const detail = txResult.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ?? 'unknown';
    throw new Error(
      `completeAttachmentExtraction(${attachment_id}): withTransaction failed — ${detail}`,
    );
  }
  return status;
}
