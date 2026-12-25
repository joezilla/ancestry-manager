import path from 'node:path';
import { open, realpath, unlink } from 'node:fs/promises';
import {
  bulkReject as coreBulkReject,
  BULK_MAX_ITEMS,
  getStagedWriteRow,
  getStagedWritesByBatchAndOperation,
  newRequestId,
  parseFrontmatter,
  type BulkRejectResult,
} from '@ancestry-manager/core';

/**
 * Story 13.6 review P3: cap staged-frontmatter reads to 1 MB. Staging files
 * carry a small frontmatter block + an empty body; a multi-MB file is either
 * malformed or attempting a YAML-bomb / OOM attack.
 */
const STAGED_FRONTMATTER_MAX_BYTES = 1024 * 1024;

/**
 * Story 13.6 review P1: a `local_path` we'll `unlink()` must match the same
 * shape as Story 13.1's attachment.schema.json `local_path` regex — strictly
 * `attachments/<kind>/<basename>.<ext>` with no traversal, no nested dirs,
 * no path separators in the basename. Manually-crafted staging files or
 * future schema-drift could insert `../` segments; this is the defensive
 * gate before unlink ever touches a path.
 */
const SAFE_LOCAL_PATH_PATTERN =
  /^attachments\/(img|doc|audio|video|text|gedcom|bin)\/[A-Za-z0-9._-]+\.[A-Za-z0-9]+$/;

async function readStagedFrontmatterSafe(
  absStagingPath: string,
): Promise<{ payload: Record<string, unknown> } | null> {
  let fh: import('node:fs/promises').FileHandle | null = null;
  try {
    fh = await open(absStagingPath, 'r');
    const stats = await fh.stat();
    if (!stats.isFile() || stats.size > STAGED_FRONTMATTER_MAX_BYTES) return null;
    const raw = await fh.readFile('utf8');
    const { frontmatter } = parseFrontmatter(raw);
    const payload = frontmatter['payload'];
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      return { payload: payload as Record<string, unknown> };
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fh !== null) {
      try {
        await fh.close();
      } catch {
        /* ignore */
      }
    }
  }
}
import type { ServerContext } from '../context.js';
import {
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { actingIdentityOpt, decidedByOpt } from '../auth/acting.js';
import { flushBatchesOf } from './flush-batch.js';

/**
 * Story 13.6 — outcome of best-effort binary unlink for a rejected create_attachment.
 * Story 26.4 — `'not_applicable'`: a blob upload. Rejecting never deletes a blob
 * (another record may share it; GC removes unreferenced blobs, ADR-P1 d).
 */
export type BinaryUnlinkOutcome = true | false | 'missing' | 'not_applicable';

/** Story 13.6 — server-augmented per-item shape with the optional `binary_unlinked` field. */
export interface BulkRejectPerItemAugmented {
  staged_request_id: string;
  status: 'rejected' | 'failed' | 'skipped_terminal';
  problem?: { type: string; title: string; status: number; detail: string };
  /** Set ONLY for rejected `create_attachment` ops; omitted otherwise. */
  binary_unlinked?: BinaryUnlinkOutcome;
}

/** Story 13.6 — augmented result that includes per-item binary_unlinked field. */
export interface BulkRejectResultAugmented extends Omit<BulkRejectResult, 'per_item'> {
  per_item: BulkRejectPerItemAugmented[];
}

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const MAX_REASONING_CHARS = 4000;

export interface BulkRejectStagedWritesArgs {
  staged_request_ids: string[];
  human_reasoning: string;
  bulk_request_id?: string;
}

export function parseBulkRejectArgs(
  input: unknown,
  requestId: string,
): BulkRejectStagedWritesArgs | ProblemDetails {
  if (!input || typeof input !== 'object') {
    return validationProblem(requestId, 'bulk_reject_staged_writes: args must be an object');
  }
  const v = input as Record<string, unknown>;

  if (!Array.isArray(v.staged_request_ids)) {
    return validationProblem(
      requestId,
      'bulk_reject_staged_writes: staged_request_ids must be an array',
    );
  }
  if (v.staged_request_ids.length === 0) {
    return validationProblem(
      requestId,
      'bulk_reject_staged_writes: staged_request_ids must contain at least 1 item',
    );
  }
  if (v.staged_request_ids.length > BULK_MAX_ITEMS) {
    return validationProblem(
      requestId,
      `bulk_reject_staged_writes: staged_request_ids exceeds limit (${BULK_MAX_ITEMS})`,
    );
  }
  for (const id of v.staged_request_ids) {
    if (typeof id !== 'string' || !ULID_PATTERN.test(id)) {
      return validationProblem(
        requestId,
        `bulk_reject_staged_writes: invalid staged_request_id '${String(id)}' (must be 26-char Crockford ULID)`,
      );
    }
  }
  // Reject duplicates so the bulk operation can never reject the same
  // staged_request_id twice within one call.
  const idSet = new Set(v.staged_request_ids as string[]);
  if (idSet.size !== v.staged_request_ids.length) {
    return validationProblem(
      requestId,
      'bulk_reject_staged_writes: duplicate staged_request_ids in input',
    );
  }

  // Required reasoning per AC8 / AC10. Trimmed-non-empty check matches the
  // BulkRejectDialog client-side enforcement.
  if (typeof v.human_reasoning !== 'string' || v.human_reasoning.trim().length === 0) {
    return validationProblem(
      requestId,
      'bulk_reject_staged_writes: human_reasoning is required (non-empty after trim)',
    );
  }
  if (v.human_reasoning.length > MAX_REASONING_CHARS) {
    return validationProblem(
      requestId,
      `bulk_reject_staged_writes: human_reasoning exceeds ${MAX_REASONING_CHARS} chars`,
    );
  }

  let bulk_request_id: string | undefined;
  if (v.bulk_request_id !== undefined) {
    if (typeof v.bulk_request_id !== 'string' || !ULID_PATTERN.test(v.bulk_request_id)) {
      return validationProblem(
        requestId,
        'bulk_reject_staged_writes: bulk_request_id must be a 26-char Crockford ULID',
      );
    }
    bulk_request_id = v.bulk_request_id;
  }

  return {
    staged_request_ids: v.staged_request_ids as string[],
    human_reasoning: v.human_reasoning,
    ...(bulk_request_id !== undefined ? { bulk_request_id } : {}),
  };
}

export async function executeBulkRejectStagedWrites(
  ctx: ServerContext,
  requestId: string,
  args: BulkRejectStagedWritesArgs,
): Promise<BulkRejectResultAugmented | ProblemDetails> {
  void requestId;
  const bulkRequestId = args.bulk_request_id ?? newRequestId();

  // Story 13.6 AC #5: PRE-scan for create_attachment ops. Build a map from
  // staged_request_id → {batch_id, local_path, proposed_attachment_id} so we
  // can post-process binary cleanup after the rejection commit AND skip a
  // duplicate read in the orphan-risk loop (Story 13.6 review P5).
  // Story 13.6 review P1: validate `local_path` matches the safe regex before
  // recording it. A staged frontmatter with a traversal segment is skipped
  // entirely — the path is too dangerous to unlink even with realpath defense.
  // Story 26.4 — rejected blob uploads (reported as not_applicable, never unlinked).
  const blobRejects = new Set<string>();
  const cleanupTargets = new Map<
    string,
    { batchId: string; localPath: string; proposedAttachmentId: string | null }
  >();
  for (const stagedId of args.staged_request_ids) {
    const row = getStagedWriteRow(ctx.index, stagedId);
    // Story 26.9: a decided write has no staged file to scan (and is skipped
    // as terminal by core anyway).
    if (!row || row.operation !== 'create_attachment' || row.status !== 'proposed') continue;
    const fm = await readStagedFrontmatterSafe(
      path.join(ctx.dataRepoRoot, row.file_path),
    );
    if (!fm) {
      ctx.logger.warn(
        {
          msg: 'bulk_reject_prescan_failed',
          staged_request_id: stagedId,
          file_path: row.file_path,
        },
        'bulk_reject_prescan_failed',
      );
      continue;
    }
    // Story 26.4 — blob uploads are never unlinked on reject (`storage: blob`,
    // or no local_path at all: there is no repo file to unlink).
    if (fm.payload['storage'] === 'blob' || fm.payload['local_path'] === undefined) {
      blobRejects.add(stagedId);
      continue;
    }
    const localPath = fm.payload['local_path'];
    if (typeof localPath !== 'string' || !SAFE_LOCAL_PATH_PATTERN.test(localPath)) {
      ctx.logger.warn(
        {
          msg: 'bulk_reject_unsafe_local_path',
          staged_request_id: stagedId,
          local_path: typeof localPath === 'string' ? localPath : '(not a string)',
        },
        'bulk_reject_unsafe_local_path',
      );
      continue;
    }
    const propId = fm.payload['attachment_id'];
    cleanupTargets.set(stagedId, {
      batchId: row.batch_id,
      localPath,
      proposedAttachmentId: typeof propId === 'string' ? propId : null,
    });
  }

  // 27.3 review: commit the proposals' waiting batches as their proposers first.
  await flushBatchesOf(ctx, args.staged_request_ids.map((id) => getStagedWriteRow(ctx.index, id)?.batch_id));
  const result = await coreBulkReject({
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    ...actingIdentityOpt(ctx),
    ...decidedByOpt(),
    now: ctx.now,
    args: {
      stagedRequestIds: args.staged_request_ids,
      humanReasoning: args.human_reasoning,
      bulkRequestId,
    },
  });

  // Story 13.6 AC #5: POST-process — unlink the binary for each successfully
  // rejected create_attachment. Best-effort: failures are logged but do not
  // block the rejection (it's already committed).
  // Story 13.6 review P2: realpath the data root + per-path so a symlinked
  // `attachments/<kind>/` directory cannot redirect the unlink outside the
  // data repo (defense-in-depth — the upload route's Story 13.3 realpath
  // guard should prevent this, but the bulk-reject side is the final
  // backstop before deletion).
  // Story 13.6 review P7: dedup unlinked paths. Two rejected create_attachment
  // ops referencing the same on-disk binary should both report `true` (not
  // `'missing'` on the second).
  let realDataRoot: string;
  try {
    realDataRoot = await realpath(ctx.dataRepoRoot);
  } catch {
    realDataRoot = path.resolve(ctx.dataRepoRoot);
  }
  const realDataRootWithSep = realDataRoot.endsWith(path.sep)
    ? realDataRoot
    : realDataRoot + path.sep;
  const successfullyUnlinkedPaths = new Set<string>();
  const augmentedPerItem: BulkRejectPerItemAugmented[] = result.per_item.map((item) => ({
    staged_request_id: item.staged_request_id,
    status: item.status,
    ...(item.problem !== undefined ? { problem: item.problem } : {}),
  }));
  const rejectedAttachmentIds: string[] = [];
  for (const item of augmentedPerItem) {
    if (item.status !== 'rejected') continue;
    if (blobRejects.has(item.staged_request_id)) {
      item.binary_unlinked = 'not_applicable';
      continue;
    }
    const target = cleanupTargets.get(item.staged_request_id);
    if (!target) continue;
    const absPath = path.resolve(realDataRoot, target.localPath);
    // Containment check on the LEXICAL path. realpath would also catch
    // symlink escapes, but the path may not exist (already deleted, missing)
    // so we only realpath the parent directory.
    if (!absPath.startsWith(realDataRootWithSep)) {
      ctx.logger.warn(
        {
          msg: 'binary_unlink_escape_rejected',
          staged_request_id: item.staged_request_id,
          local_path: target.localPath,
        },
        'binary_unlink_escape_rejected',
      );
      item.binary_unlinked = false;
      continue;
    }
    // Verify the resolved parent dir is inside realDataRoot (catches symlinked
    // attachments/<kind>/ subdirs pointing elsewhere).
    try {
      const realParent = await realpath(path.dirname(absPath));
      const realParentWithSep = realParent.endsWith(path.sep) ? realParent : realParent + path.sep;
      if (!realParentWithSep.startsWith(realDataRootWithSep)) {
        ctx.logger.warn(
          {
            msg: 'binary_unlink_symlink_escape_rejected',
            staged_request_id: item.staged_request_id,
            local_path: target.localPath,
            real_parent: realParent,
          },
          'binary_unlink_symlink_escape_rejected',
        );
        item.binary_unlinked = false;
        continue;
      }
    } catch {
      // Parent dir doesn't exist → file definitely doesn't exist → 'missing'.
      item.binary_unlinked = 'missing';
      rejectedAttachmentIds.push(item.staged_request_id);
      continue;
    }
    // P7: if a prior iteration already unlinked this path, mark this one true
    // (not 'missing') so audit reflects logical success.
    if (successfullyUnlinkedPaths.has(absPath)) {
      item.binary_unlinked = true;
      rejectedAttachmentIds.push(item.staged_request_id);
      continue;
    }
    try {
      await unlink(absPath);
      item.binary_unlinked = true;
      successfullyUnlinkedPaths.add(absPath);
      rejectedAttachmentIds.push(item.staged_request_id);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        item.binary_unlinked = 'missing';
        rejectedAttachmentIds.push(item.staged_request_id);
      } else {
        item.binary_unlinked = false;
        ctx.logger.warn(
          {
            msg: 'binary_unlink_failed',
            staged_request_id: item.staged_request_id,
            local_path: target.localPath,
            errno: code,
          },
          'binary_unlink_failed',
        );
      }
    }
  }

  // Story 13.6 AC #8: partial-reject orphan-risk detection. If we rejected
  // any create_attachment, check whether the same batch contains a
  // non-rejected (still `proposed`) attach_to_entity referencing one of the
  // rejected AT-ULIDs. If so, log a warn.
  // Story 13.6 review P5: reuse the pre-scan's captured `proposed_attachment_id`
  // instead of re-reading the staging file. Saves N file reads per bulk-reject.
  // Story 13.6 review P6: dedup the proposed AT-IDs so a batch with two rejects
  // pointing at the same Attachment only logs ONE orphan warn line.
  const seenAttachmentIds = new Set<string>();
  for (const stagedId of rejectedAttachmentIds) {
    const target = cleanupTargets.get(stagedId);
    if (!target || !target.proposedAttachmentId) continue;
    if (seenAttachmentIds.has(target.proposedAttachmentId)) continue;
    seenAttachmentIds.add(target.proposedAttachmentId);
    // Story 13.6 review P8: push proposed-status filter into SQL.
    const attachOps = getStagedWritesByBatchAndOperation(
      ctx.index,
      target.batchId,
      'attach_to_entity',
      'proposed',
    );
    const survivors: string[] = [];
    for (const attachRow of attachOps) {
      const fm = await readStagedFrontmatterSafe(
        path.join(ctx.dataRepoRoot, attachRow.file_path),
      );
      if (!fm) continue;
      const attId = fm.payload['attachment_id'];
      if (attId === target.proposedAttachmentId) {
        survivors.push(attachRow.request_id);
      }
    }
    if (survivors.length > 0) {
      ctx.logger.warn(
        {
          msg: 'partial_reject_orphan_risk',
          partial_reject_orphan_risk: true,
          batch_id: target.batchId,
          rejected_create_attachment_request_id: stagedId,
          orphaned_attachment_id: target.proposedAttachmentId,
          surviving_attach_to_entity_request_ids: survivors,
        },
        'partial_reject_orphan_risk',
      );
    }
  }

  ctx.logger.info(
    {
      msg: 'bulk_rejected',
      provenance: 'human',
      bulk_request_id: result.bulk_request_id,
      total: result.total,
      succeeded: result.succeeded,
      failed: result.failed,
      skipped_terminal: result.skipped_terminal,
      chunks: result.chunks,
      human_reasoning_chars: args.human_reasoning.length,
      binaries_unlinked: augmentedPerItem.filter((p) => p.binary_unlinked === true).length,
    },
    'bulk_rejected',
  );

  return {
    ...result,
    per_item: augmentedPerItem,
  };
}
