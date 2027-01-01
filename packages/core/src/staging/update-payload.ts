import { withTransaction, type TransactionResult } from '../transaction/with-transaction.js';
import { getProcessedRequest, getProcessedRequestRow } from '../transaction/idempotency.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { getStagedWriteRow, upsertStagedWriteRow } from '../index-db/staged-writes.js';
import type { IndexDatabase } from '../index-db/database.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import type { Provenance } from '../types/frontmatter.js';
import type { CommitIdentity } from '../git/identity.js';
import { loadStagingFile, StagedWriteDecidedError } from './load-staging-file.js';
import { commitUntrackedProposals } from './decide-helpers.js';
import { serializeStagingFile } from './serialize.js';
import { extractSuretyFromPayload } from './stage.js';
import { proposedByAgentString, validateRequestId } from './types.js';

/**
 * Story 35.7 (review 2027-01-01 Top 10 #7) — edit the payload of a still-open
 * proposal as one committed write: the staging file and its `staged_writes`
 * row change inside `withTransaction`, in one git commit, like every other
 * write (project-context Top-10 #1). Before 35.7 the server wrote the file
 * with `fs.writeFile` and never committed it, leaving the checkout dirty.
 *
 * Load, checks and transaction run in one hold of the repo write lock, so an
 * approval (or rejection) either comes first (the edit answers "decided") or
 * sees the edited file (it applies the edit): neither is lost.
 *
 * Idempotent through the request ledger (`requestId`): a retry answers the
 * stored result (`replayed: true`) before anything is read, even after the
 * proposal was decided since. What the stored result holds is the caller's
 * (`ledgerData`); the server stores the 35.4 direct-ledger shape.
 *
 * Review 35.7: a stored result is replayed only when `replayMatches` says it
 * is the identical call (else `request_id_reused`); the patch may change only
 * `fields`; a patch that changes nothing answers `unchanged` without a commit;
 * a thrown patch is `invalid`; the commit subject is kept to one line.
 */

export type UpdateStagedPayloadErrorCode =
  | 'invalid'
  | 'not_found'
  | 'decided'
  | 'operation_mismatch'
  | 'not_object'
  | 'failed'
  /** Review 35.7 — the request id is in the ledger for another call (`stored` is what it holds). */
  | 'request_id_reused';

export interface UpdateStagedPayloadOptions<T> {
  dataRepoRoot: string;
  index: IndexDatabase;
  validator: SchemaValidator;
  /** The commit author (the acting person or token). */
  identity?: CommitIdentity;
  now?: () => string;
  /** Ledger key of this edit. */
  requestId: string;
  stagedRequestId: string;
  /** The proposal's operation must be this one. */
  operation: string;
  /** Who edits: recorded as `updated_by` and in the commit's `provenance` line. */
  provenance: Provenance;
  /** The new payload from the current one (a fresh object; the input is not changed). */
  patch: (payload: Record<string, unknown>) => Record<string, unknown>;
  /**
   * Review 35.7 — the payload keys the patch may change. Any other key the
   * patch adds, removes or changes (the record id, the target, relations) is
   * refused (`invalid`) and nothing is written: the queue row keeps showing
   * what will be applied. The caller validates the values of these keys.
   */
  fields: readonly string[];
  /**
   * Review 35.7 — true when a stored ledger result under `requestId` is the
   * identical call by the same principal (the caller's fingerprint and
   * principal check). Otherwise the answer is `request_id_reused` with the
   * stored result, never a replay of someone else's answer.
   */
  replayMatches: (stored: TransactionResult<unknown>) => boolean;
  /** What the ledger stores as this edit's result (`data`), and a replay answers. */
  ledgerData: T;
  /** Short description of the change for the commit summary, e.g. `tags`. */
  summary?: string;
  onReplay?: (info: { requestId: string; originalProcessedAt: string }) => void;
}

export type UpdateStagedPayloadResult<T> =
  | (TransactionResult<T> & { ok: true; unchanged?: false })
  /** Review 35.7 — the patch left the payload as it was: nothing written, no commit, no ledger row. */
  | { ok: true; unchanged: true; replayed?: false }
  | {
      ok: false;
      code: UpdateStagedPayloadErrorCode;
      message: string;
      status?: string;
      actualOperation?: string;
      stored?: TransactionResult<unknown>;
    };

export function updateStagedPayload<T>(opts: UpdateStagedPayloadOptions<T>): Promise<UpdateStagedPayloadResult<T>> {
  return withRepoWriteLock(opts.dataRepoRoot, 'staged_payload', () => updateLocked(opts));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Structural equality of YAML/JSON values (key order ignored). */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]));
  }
  return false;
}

/** Review 35.7 — the commit subject is one line: control characters (newlines) become spaces. */
// eslint-disable-next-line no-control-regex
const oneLine = (s: string): string => s.replace(/[\x00-\x1F\x7F]+/g, ' ').trim();

async function updateLocked<T>(opts: UpdateStagedPayloadOptions<T>): Promise<UpdateStagedPayloadResult<T>> {
  const reqErr = validateRequestId(opts.requestId);
  if (reqErr) return { ok: false, code: 'invalid', message: `request_id: ${reqErr}` };
  const stagedErr = validateRequestId(opts.stagedRequestId);
  if (stagedErr) return { ok: false, code: 'invalid', message: `staged_request_id: ${stagedErr}` };

  // A retry answers what the first call stored, before the proposal is read
  // (it may have been approved or rejected since).
  const stored = getProcessedRequest(opts.index, opts.requestId);
  if (stored !== null) {
    const storedResult = stored as TransactionResult<unknown>;
    if (!opts.replayMatches(storedResult)) {
      return { ok: false, code: 'request_id_reused', stored: storedResult, message: `request_id ${opts.requestId} was already used for another call` };
    }
    if (opts.onReplay) {
      try {
        opts.onReplay({ requestId: opts.requestId, originalProcessedAt: getProcessedRequestRow(opts.index, opts.requestId)?.processed_at ?? '' });
      } catch {
        // Observability errors must not corrupt the replay path.
      }
    }
    return { ...(stored as TransactionResult<T>), ok: true, replayed: true };
  }

  let loaded: Awaited<ReturnType<typeof loadStagingFile>>;
  try {
    loaded = await loadStagingFile(opts.index, opts.dataRepoRoot, opts.stagedRequestId);
  } catch (err) {
    if (err instanceof StagedWriteDecidedError) return { ok: false, code: 'decided', status: err.status, message: err.message };
    return { ok: false, code: 'not_found', message: (err as Error).message };
  }
  if (loaded.frontmatter.status !== 'proposed') {
    return { ok: false, code: 'decided', status: loaded.frontmatter.status, message: `staging row is already ${loaded.frontmatter.status}; terminal` };
  }
  if (loaded.frontmatter.operation !== opts.operation) {
    return { ok: false, code: 'operation_mismatch', actualOperation: loaded.frontmatter.operation, message: `staged write operation is '${loaded.frontmatter.operation}', not '${opts.operation}'` };
  }
  const original = loaded.frontmatter.payload;
  if (!isPlainObject(original)) {
    return { ok: false, code: 'not_object', message: `staged write ${opts.stagedRequestId} has a non-object payload; cannot patch` };
  }
  let nextPayload: unknown;
  try {
    nextPayload = opts.patch(structuredClone(original));
  } catch (err) {
    return { ok: false, code: 'invalid', message: `patch refused: ${(err as Error).message}` };
  }
  if (!isPlainObject(nextPayload)) {
    return { ok: false, code: 'invalid', message: 'the patched payload is not an object' };
  }
  const allowed = new Set(opts.fields);
  for (const k of new Set([...Object.keys(original), ...Object.keys(nextPayload)])) {
    if (!allowed.has(k) && !sameValue(original[k], nextPayload[k])) {
      return { ok: false, code: 'invalid', message: `payload field '${k}' may not be edited (editable: ${[...allowed].join(', ') || 'none'})` };
    }
  }
  // Nothing to change: no commit, no ledger row (a retry computes the same answer).
  if (sameValue(original, nextPayload)) return { ok: true, unchanged: true };
  const patched = nextPayload;

  // An unflushed (untracked) or modified proposal is committed first, so the
  // edit's commit changes only the edit (as before a decision, Story 26.9).
  try {
    await commitUntrackedProposals(opts.dataRepoRoot, [loaded.relativePath], opts.identity);
  } catch (err) {
    return { ok: false, code: 'failed', message: `could not commit the proposal before its edit: ${(err as Error).message}` };
  }

  const nowIso = opts.now?.() ?? new Date().toISOString();
  const nextRaw = serializeStagingFile(
    { ...loaded.frontmatter, payload: patched, updated: nowIso, updated_by: { ...opts.provenance } },
    loaded.body,
  );
  const originalRow = getStagedWriteRow(opts.index, opts.stagedRequestId);
  const target = loaded.rowTargetEntity;
  const result = await withTransaction<T>(
    {
      dataRepoRoot: opts.dataRepoRoot,
      index: opts.index,
      validator: opts.validator,
      meta: {
        operation: 'update_staged_payload',
        scope: loaded.rowOperation,
        summary: oneLine(`edit proposed ${loaded.rowOperation}${opts.summary ? ` (${opts.summary})` : ''}${target ? ' on ' + target : ''}`),
        requestId: opts.requestId,
        batchId: loaded.rowBatchId,
        provenance: opts.provenance,
        trailers: [['staged_request_id', opts.stagedRequestId]],
      },
      ...(opts.identity ? { identity: opts.identity } : {}),
      ...(opts.now ? { now: opts.now } : {}),
      ...(opts.onReplay ? { onReplay: opts.onReplay } : {}),
    },
    (tx) => {
      tx.writeFile(loaded.relativePath, nextRaw);
      // The row as a rebuild from the file gives it: `proposed_at` stays the proposal's.
      tx.upsertStagedWrite({
        request_id: opts.stagedRequestId,
        batch_id: loaded.rowBatchId,
        status: 'proposed',
        proposed_by_agent: proposedByAgentString(loaded.frontmatter.proposed_by),
        proposed_at: loaded.frontmatter.proposed_at,
        target_entity: target,
        operation: loaded.rowOperation,
        file_path: loaded.relativePath,
        surety: extractSuretyFromPayload(patched),
      });
      return opts.ledgerData;
    },
  );
  if (!result.ok) {
    if (originalRow) upsertStagedWriteRow(opts.index, originalRow);
    return { ok: false, code: 'failed', message: result.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ?? 'update_staged_payload failed' };
  }
  return result as TransactionResult<T> & { ok: true };
}
