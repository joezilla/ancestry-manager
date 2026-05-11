/**
 * v0.1 Acceptance Gate orchestrator (Story 1.10 AC6).
 *
 * Runs Path A + Path B verifier (each optionally skippable) and emits a
 * PII-free public acceptance report to `docs/operating/v0.1-acceptance-<ISO-date>.md`
 * committed in the app repo's git history.
 *
 * The acceptance report contains: gate date, Path A summary (filename
 * BASENAME only — never full path, entity counts, material-loss %,
 * pass/fail), Path B summary (batch_id, count of approved writes by
 * operation, commit SHAs only). It does NOT contain entity bodies, person
 * names, source titles, or any field-level content from the user's
 * canonical store (NFR21).
 */

import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  hasFlag,
  parseFlag,
  printNoDataRepoError,
  resolveDataRepoRoot,
  type ScriptExit,
} from './shared.js';
import { runPathA, type RunPathAResult } from './path-a-roundtrip.js';
import { runPathBVerify, type RunPathBResult } from './path-b-verify.js';

const execFileAsync = promisify(execFile);

export interface RunAcceptanceGateOptions {
  gedcomFilePath?: string;
  batchId?: string;
  dataRepoRoot: string;
  skipPathA?: boolean;
  skipPathB?: boolean;
  /** Absolute path to the APP repo root (cwd by default). The output report lives here. */
  appRepoRoot?: string;
  /** Skip the `git add` + `git commit` of the produced report. Used by tests. */
  skipCommit?: boolean;
  now?: () => string;
  log?: (line: string) => void;
  err?: (line: string) => void;
}

export interface RunAcceptanceGateResult {
  exit: ScriptExit;
  reportPath: string;
  pathA?: RunPathAResult;
  pathB?: RunPathBResult;
}

export async function runAcceptanceGate(
  opts: RunAcceptanceGateOptions,
): Promise<RunAcceptanceGateResult> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const err = opts.err ?? ((line: string) => console.error(line));
  const appRoot = opts.appRepoRoot ?? process.cwd();
  const now = opts.now ?? (() => new Date().toISOString());
  const timestamp = now();
  const isoDate = timestamp.slice(0, 10);
  const reportPath = path.posix.join('docs', 'operating', `v0.1-acceptance-${isoDate}.md`);

  let pathA: RunPathAResult | undefined;
  let pathB: RunPathBResult | undefined;

  if (!opts.skipPathA) {
    if (!opts.gedcomFilePath) {
      err('acceptance-gate: --gedcom <file> is required unless --skip-path-a');
      return { exit: 1, reportPath };
    }
    log('acceptance-gate: running Path A...');
    pathA = await runPathA({
      gedcomFilePath: opts.gedcomFilePath,
      dataRepoRoot: opts.dataRepoRoot,
      ...(opts.now ? { now: opts.now } : {}),
      log,
      err,
    });
    if (pathA.exit === 1) {
      err('acceptance-gate: Path A script error — aborting.');
      return { exit: 1, reportPath, pathA };
    }
  }

  if (!opts.skipPathB) {
    if (!opts.batchId) {
      err('acceptance-gate: --batch <batch-id> is required unless --skip-path-b');
      return { exit: 1, reportPath, ...(pathA ? { pathA } : {}) };
    }
    log('acceptance-gate: running Path B verifier...');
    pathB = await runPathBVerify({
      batchId: opts.batchId,
      dataRepoRoot: opts.dataRepoRoot,
      log,
      err,
    });
    if (pathB.exit === 1) {
      err('acceptance-gate: Path B script error — aborting.');
      return { exit: 1, reportPath, ...(pathA ? { pathA } : {}), pathB };
    }
  }

  // F7: reject the vacuous "skip everything = PASS" case. The gate must
  // verify at least one path; running with both skips produced a committed
  // public "Verdict: PASS" report that meant nothing.
  if (opts.skipPathA && opts.skipPathB) {
    err(
      'acceptance-gate: refusing to write a report when both paths are skipped. Remove at least one --skip flag.',
    );
    return { exit: 1, reportPath };
  }
  // Compose the PII-free report. Verdict requires every NON-skipped path to
  // have actually PASSed; a skipped path contributes neither PASS nor FAIL.
  const pathAPassed = opts.skipPathA ? null : pathA?.exit === 0;
  const pathBPassed = opts.skipPathB ? null : pathB?.exit === 0;
  const overallPass =
    (pathAPassed === null || pathAPassed === true) &&
    (pathBPassed === null || pathBPassed === true);
  const verdict = overallPass ? 'PASS' : 'FAIL';
  const md = renderAcceptanceReport({
    timestamp,
    verdict,
    ...(pathA ? { pathA } : {}),
    ...(pathB ? { pathB } : {}),
    ...(opts.gedcomFilePath ? { gedcomBasename: path.basename(opts.gedcomFilePath) } : {}),
    ...(opts.batchId ? { batchId: opts.batchId } : {}),
  });

  const absReportPath = path.join(appRoot, reportPath);
  await mkdir(path.dirname(absReportPath), { recursive: true });
  await writeFile(absReportPath, md, 'utf8');
  log(`acceptance-gate: wrote ${reportPath}`);

  if (!opts.skipCommit) {
    try {
      await execFileAsync('git', ['add', reportPath], { cwd: appRoot });
      await execFileAsync(
        'git',
        ['commit', '-m', `acceptance(v0.1): record two-path gate result — ${verdict}`],
        { cwd: appRoot },
      );
      log(`acceptance-gate: committed ${reportPath}`);
    } catch (e) {
      // F16: clean up the orphaned working-tree file so a subsequent run
      // doesn't see a stale uncommitted report (which can be hard to
      // distinguish from a freshly-written one). Surface the absolute path
      // in the error so the operator can investigate if cleanup also fails.
      err(`acceptance-gate: git commit failed: ${(e as Error).message}`);
      try {
        const { unlink } = await import('node:fs/promises');
        await unlink(absReportPath);
        err(`acceptance-gate: cleaned up orphaned report at ${absReportPath}`);
      } catch (cleanupErr) {
        err(
          `acceptance-gate: WARNING — failed to clean up orphaned report at ${absReportPath}: ${(cleanupErr as Error).message}`,
        );
      }
      return { exit: 1, reportPath, ...(pathA ? { pathA } : {}), ...(pathB ? { pathB } : {}) };
    }
  }

  log(`acceptance-gate: ${verdict}`);
  return {
    exit: overallPass ? 0 : 2,
    reportPath,
    ...(pathA ? { pathA } : {}),
    ...(pathB ? { pathB } : {}),
  };
}

function renderAcceptanceReport(args: {
  timestamp: string;
  verdict: 'PASS' | 'FAIL';
  pathA?: RunPathAResult;
  pathB?: RunPathBResult;
  gedcomBasename?: string;
  batchId?: string;
}): string {
  const lines: string[] = [];
  lines.push('# v0.1 Acceptance Gate Result');
  lines.push('');
  lines.push(`- **Gate date:** ${args.timestamp.slice(0, 10)}`);
  lines.push(`- **Verdict:** **${args.verdict}**`);
  lines.push('');

  lines.push('## Path A — GEDCOM Roundtrip');
  lines.push('');
  if (args.pathA) {
    const a = args.pathA;
    lines.push(`- **Status:** ${a.classification === 'pass' ? 'PASS' : 'FAIL'} (exit ${a.exit})`);
    lines.push(`- **Source filename (basename):** \`${args.gedcomBasename ?? '—'}\``);
    lines.push(`- **Entities imported:** ${a.importEntities}`);
    lines.push(`- **Entities exported:** ${a.exportEntities}`);
    lines.push(`- **Material loss:** ${a.materialLossPercent}%`);
    lines.push(`- **Roundtrip report (private):** \`<data-repo>/${a.roundtripReportPath}\``);
  } else {
    lines.push('- **Status:** SKIPPED');
  }
  lines.push('');

  lines.push('## Path B — AI-Peer Extraction');
  lines.push('');
  if (args.pathB) {
    const b = args.pathB;
    lines.push(`- **Status:** ${b.exit === 0 ? 'PASS' : 'FAIL'} (exit ${b.exit})`);
    lines.push(`- **Batch ID:** \`${args.batchId ?? '—'}\``);
    lines.push(`- **Approved writes:** ${b.approvedCount}`);
    if (b.failures.length > 0) {
      lines.push('- **Failures:**');
      for (const f of b.failures) {
        lines.push(`  - \`${f.assertion}\`: ${f.detail}`);
      }
    }
  } else {
    lines.push('- **Status:** SKIPPED');
  }
  lines.push('');

  lines.push('## Overall Verdict');
  lines.push('');
  if (args.verdict === 'PASS') {
    lines.push('Both paths cleared. v0.1 is formally accepted. v0.5 work may begin.');
  } else {
    lines.push('One or both paths failed. v0.1 must be formally rescoped before v0.5 begins.');
    lines.push('');
    lines.push('## Rescope Notes');
    lines.push('');
    lines.push('_To be filled in by the developer-user._');
    lines.push('');
    lines.push('- What is being cut from v0.1:');
    lines.push('- What is being deferred to v0.5:');
    lines.push('- What is being rescoped post-MVP:');
  }
  lines.push('');

  lines.push('## Privacy Note');
  lines.push('');
  lines.push(
    'This document is committed to the PUBLIC app repository and contains no canonical-store content. Detail-level data (per-entity fidelity, person names, source titles, GEDCOM line content) lives only in the PRIVATE data repo\'s `reports/` directory.',
  );
  lines.push('');

  return lines.join('\n');
}

export async function main(argv: string[]): Promise<ScriptExit> {
  const args = argv.slice(2);
  const dataRepoRoot = await resolveDataRepoRoot(args);
  if (!dataRepoRoot) return printNoDataRepoError();
  const gedcom = parseFlag(args, '--gedcom');
  const batchId = parseFlag(args, '--batch');
  const skipPathA = hasFlag(args, '--skip-path-a');
  const skipPathB = hasFlag(args, '--skip-path-b');

  const result = await runAcceptanceGate({
    dataRepoRoot,
    ...(gedcom ? { gedcomFilePath: gedcom } : {}),
    ...(batchId ? { batchId } : {}),
    skipPathA,
    skipPathB,
  });
  return result.exit;
}

const isDirectInvocation = import.meta.url === `file://${process.argv[1]}`;
if (isDirectInvocation) {
  main(process.argv).then((exit) => process.exit(exit));
}
