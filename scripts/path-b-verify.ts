/**
 * v0.1 Acceptance Gate — Path B verifier.
 *
 * Given a `batch_id` and a configured data repo, verify the v0.1 Path B
 * minimum surface:
 *   - ≥ 3 approved staged writes in the batch
 *   - Coverage: at least one of `create_note`, one of `create_evidence`,
 *     and one of `create_source` or `attach_to_entity`
 *   - Every approved row has full agent provenance
 *     (`proposed_by.kind === 'agent'`; non-empty model/version/template)
 *   - For each row, the resulting canonical entity (or referenced target)
 *     exists in the canonical store
 *
 * Exit codes (Story 1.10 AC5, AC7):
 *   0 — PASS
 *   2 — FAIL (assertions failed)
 *   1 — script error (missing batch, no data repo)
 */

import path from 'node:path';
import { readFile } from 'node:fs/promises';
import {
  IndexDatabase,
  indexDatabasePath,
  list,
  readEntity,
  parseStagingFile,
  type StagedWriteRow,
} from '@ancestry-manager/core';
import {
  findPositional,
  printNoDataRepoError,
  resolveDataRepoRoot,
  type ScriptExit,
} from './shared.js';

const REQUIRED_OPS = [
  'create_note',
  'create_evidence',
  // create_source OR attach_to_entity satisfies the "source/image" leg
  ['create_source', 'attach_to_entity'],
] as const;

const PREFIX_TO_TYPE: Record<string, 'person' | 'source' | 'artifact' | 'event' | 'place'> = {
  P: 'person',
  S: 'source',
  A: 'artifact',
  E: 'event',
  PL: 'place',
};

export interface RunPathBOptions {
  batchId: string;
  dataRepoRoot: string;
  /** Pre-opened index for tests; production uses the disk-backed one. */
  index?: IndexDatabase;
  log?: (line: string) => void;
  err?: (line: string) => void;
}

export interface RunPathBResult {
  exit: ScriptExit;
  /** Approved rows that were checked. */
  approvedCount: number;
  /** Failures, one per assertion that failed. */
  failures: Array<{ assertion: string; detail: string }>;
}

export async function runPathBVerify(opts: RunPathBOptions): Promise<RunPathBResult> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const err = opts.err ?? ((line: string) => console.error(line));
  const failures: Array<{ assertion: string; detail: string }> = [];

  // Use the caller-supplied index when present (tests); otherwise open the
  // disk-backed one. The caller owns the lifecycle of any index they pass in.
  const ownsIndex = opts.index === undefined;
  const index = opts.index ?? (await IndexDatabase.open(indexDatabasePath(opts.dataRepoRoot)));
  try {
    const result = list(index, { batchId: opts.batchId, status: ['approved'] });
    const approved = result.rows;

    // Assertion 1: ≥ 3 approved writes
    if (approved.length < 3) {
      failures.push({
        assertion: 'minimum_count',
        detail: `expected at least 3 approved writes in batch ${opts.batchId}; got ${approved.length}`,
      });
    }

    // Assertion 2: operation coverage
    const ops = new Set<string>(approved.map((r) => r.operation));
    const missingOps: string[] = [];
    for (const req of REQUIRED_OPS) {
      if (Array.isArray(req)) {
        const alternatives = req as readonly string[];
        if (!alternatives.some((op) => ops.has(op))) {
          missingOps.push(`one of (${alternatives.join(' | ')})`);
        }
      } else {
        const opName = req as string;
        if (!ops.has(opName)) missingOps.push(opName);
      }
    }
    if (missingOps.length > 0) {
      failures.push({
        assertion: 'operation_coverage',
        detail: `missing required operation(s): ${missingOps.join(', ')}`,
      });
    }

    // Assertion 3: full AI provenance on every row. F20: separate the
    // "staging file is gone from disk" case into its own assertion type —
    // it isn't a provenance failure, it's a recovery problem.
    for (const row of approved) {
      const provCheck = await checkRowProvenance(opts.dataRepoRoot, row);
      if (provCheck.kind === 'missing_file') {
        failures.push({
          assertion: 'staging_file_missing',
          detail: `row ${row.request_id}: ${provCheck.detail}`,
        });
      } else if (provCheck.kind === 'invalid') {
        failures.push({
          assertion: 'ai_provenance',
          detail: `row ${row.request_id}: ${provCheck.detail}`,
        });
      }
    }

    // Assertion 4: each row's canonical entity (or target) exists
    for (const row of approved) {
      const entErr = await checkRowEntityExists(opts.dataRepoRoot, row);
      if (entErr) {
        failures.push({
          assertion: 'canonical_entity_exists',
          detail: `row ${row.request_id}: ${entErr}`,
        });
      }
    }

    if (failures.length > 0) {
      for (const f of failures) {
        err(JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/path-b-failed',
          assertion: f.assertion,
          detail: f.detail,
        }));
      }
      log(`path-b: ${approved.length} writes checked; FAIL (${failures.length} assertion(s) failed)`);
      return { exit: 2, approvedCount: approved.length, failures };
    }

    log(`path-b: ${approved.length} writes verified; PASS`);
    return { exit: 0, approvedCount: approved.length, failures: [] };
  } finally {
    if (ownsIndex) index.close();
  }
}

type ProvenanceCheck =
  | { kind: 'ok' }
  | { kind: 'missing_file'; detail: string }
  | { kind: 'invalid'; detail: string };

async function checkRowProvenance(
  dataRepoRoot: string,
  row: StagedWriteRow,
): Promise<ProvenanceCheck> {
  let raw: string;
  try {
    raw = await readFile(path.join(dataRepoRoot, row.file_path), 'utf8');
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    // ENOENT is operationally distinct from a provenance failure — the
    // staging file may have been manually deleted or rebased away.
    if (err.code === 'ENOENT') {
      return { kind: 'missing_file', detail: `staging file ${row.file_path} not found` };
    }
    return { kind: 'invalid', detail: `staging file read failed: ${err.message}` };
  }
  try {
    const fm = parseStagingFile(raw).frontmatter;
    if (fm.proposed_by.kind !== 'agent') {
      return { kind: 'invalid', detail: `proposed_by.kind must be 'agent'; got '${fm.proposed_by.kind}'` };
    }
    if (!fm.proposed_by.model) return { kind: 'invalid', detail: 'proposed_by.model missing' };
    if (!fm.proposed_by.version) return { kind: 'invalid', detail: 'proposed_by.version missing' };
    if (!fm.proposed_by.prompt_template_id) return { kind: 'invalid', detail: 'proposed_by.prompt_template_id missing' };
    return { kind: 'ok' };
  } catch (e) {
    return { kind: 'invalid', detail: `staging file parse failed: ${(e as Error).message}` };
  }
}

async function checkRowEntityExists(
  dataRepoRoot: string,
  row: StagedWriteRow,
): Promise<string | null> {
  // For create_source: the entity ID lives in the staging payload's source_id.
  // For other ops: the row's target_entity points at the canonical entity that
  // was modified by the approval.
  let entityId: string | null = row.target_entity;
  if (!entityId && row.operation === 'create_source') {
    try {
      const raw = await readFile(path.join(dataRepoRoot, row.file_path), 'utf8');
      const fm = parseStagingFile(raw).frontmatter;
      const payload = fm.payload as { source_id?: string };
      if (typeof payload?.source_id === 'string') entityId = payload.source_id;
    } catch {
      // fall through to the "no entity to check" branch
    }
  }
  if (!entityId) return null; // no specific entity to verify (rare; tolerate)
  const prefix = entityId.split('-', 1)[0];
  const type = prefix !== undefined ? PREFIX_TO_TYPE[prefix] : undefined;
  if (!type) return `unknown entity prefix in '${entityId}'`;
  try {
    await readEntity(dataRepoRoot, type, entityId);
    return null;
  } catch (e) {
    return `canonical entity ${entityId} not found: ${(e as Error).message}`;
  }
}

export async function main(argv: string[]): Promise<ScriptExit> {
  const args = argv.slice(2);
  // F21: `findPositional` so `--data-repo /tmp batch-id` doesn't pick `/tmp`
  // as the batch.
  const batchId = findPositional(args, ['--data-repo']);
  if (!batchId) {
    console.error('Usage: pnpm acceptance:path-b-verify <batch-id> [--data-repo <path>]');
    return 1;
  }
  const dataRepoRoot = await resolveDataRepoRoot(args);
  if (!dataRepoRoot) {
    return printNoDataRepoError();
  }
  const result = await runPathBVerify({ batchId, dataRepoRoot });
  return result.exit;
}

const isDirectInvocation = import.meta.url === `file://${process.argv[1]}`;
if (isDirectInvocation) {
  main(process.argv).then((exit) => process.exit(exit));
}
