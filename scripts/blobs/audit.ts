/**
 * Story 26.4 — `blobs:audit`: read-only audit of the blob store against the
 * attachment records (missing, unreferenced, size mismatches, shared).
 *
 *   pnpm --filter @ancestry-manager/scripts blobs:audit --repo <data repo> [--verify] [--json]
 *
 * Changes nothing. Prints ids, hashes and sizes only (no names, no secrets).
 */
import { pathToFileURL } from 'node:url';
import { auditBlobs } from '@ancestry-manager/core';
import { parseFlags } from '../backup/cli.js';
import { fail, openStoreForRepo, say } from './store-cli.js';

const USAGE = 'usage: blobs:audit --repo <data repo> [--verify] [--json]';

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values, flags } = parseFlags(argv, { values: ['repo'], booleans: ['verify', 'json'] });
    const { repo, configured } = await openStoreForRepo(values.repo);
    try {
      say(configured.describe);
      if (flags.has('verify')) say('re-hashing every stored blob (this reads them all)…');
      const report = await auditBlobs({ dataRepoRoot: repo, blobStore: configured.store }, { verify: flags.has('verify') });
      if (flags.has('json')) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        const t = report.totals;
        const lines = [
          `records: ${t.records} (${t.blob_records} in the store), stored blobs: ${t.stored_blobs} (${t.stored_bytes} bytes), open proposals: ${t.staged_references}, queued uploads: ${t.queued}`,
          `missing blobs: ${report.missing_blobs.length}`,
          ...report.missing_blobs.map((m) => `  ${m.attachment_id} ${m.sha256}`),
          `unreferenced blobs: ${report.unreferenced_blobs.length}`,
          ...report.unreferenced_blobs.map((u) => `  ${u.sha256} ${u.size} bytes${u.modified ? `, stored ${u.modified}` : ''}`),
          `size mismatches: ${report.size_mismatches.length}`,
          ...report.size_mismatches.map((m) => `  ${m.attachment_id} ${m.sha256} record ${m.record_size} / stored ${m.stored_size}`),
          `shared blobs: ${report.shared_blobs.length}`,
          `invalid records: ${report.invalid_records.length}`,
          ...report.invalid_records.map((r) => `  ${r.attachment_id}: ${r.problem}`),
          ...(report.corrupt_blobs
            ? [
                `damaged blobs: ${report.corrupt_blobs.length}`,
                ...report.corrupt_blobs.map((c) => `  ${c.sha256} ${c.problem === 'hash_mismatch' ? `reads as ${c.actual_sha256}` : `unreadable: ${c.detail ?? ''}`}`),
              ]
            : []),
        ];
        process.stdout.write(`${lines.join('\n')}\n`);
      }
      const problems = report.missing_blobs.length + report.size_mismatches.length + report.invalid_records.length + (report.corrupt_blobs?.length ?? 0);
      if (problems > 0) process.exitCode = 2;
    } finally {
      await configured.cached?.close();
    }
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
