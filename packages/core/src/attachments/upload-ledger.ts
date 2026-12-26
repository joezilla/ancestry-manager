import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isSha256 } from '../blobs/keys.js';
import { stateDir } from '../config/paths.js';

/**
 * Story 26.4 review — the blob upload ledger: one line per upload to the blob
 * store (`<ISO time> <sha256>`), deduplicated re-uploads included. GC treats a
 * blob uploaded within the grace period as recently used, even when the blob
 * itself is older (a re-upload of an old orphan does not change its stored
 * time), so the window between an upload and its `create_attachment` is safe.
 *
 * It lives in the data repo's gitignored state folder: it records this
 * machine's uploads only (see the shared-store warning in the GC command).
 */

const LEDGER = 'blob-uploads.log';
const ledgerPath = (dataRepoRoot: string): string => path.join(stateDir(dataRepoRoot), LEDGER);

export async function recordBlobUpload(dataRepoRoot: string, sha256: string, nowMs: number = Date.now()): Promise<void> {
  if (!isSha256(sha256)) throw new TypeError('recordBlobUpload: not a sha256');
  const file = ledgerPath(dataRepoRoot);
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, `${new Date(nowMs).toISOString()} ${sha256}\n`, 'utf8');
}

async function readLedger(dataRepoRoot: string): Promise<Array<{ t: number; sha256: string; line: string }>> {
  let text: string;
  try {
    text = await readFile(ledgerPath(dataRepoRoot), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const out: Array<{ t: number; sha256: string; line: string }> = [];
  for (const line of text.split('\n')) {
    const [iso, sha256] = line.trim().split(/\s+/);
    if (!iso || !sha256 || !isSha256(sha256)) continue;
    const t = Date.parse(iso);
    if (!Number.isNaN(t)) out.push({ t, sha256, line });
  }
  return out;
}

/** sha256s uploaded at or after `sinceMs`. */
export async function recentBlobUploads(dataRepoRoot: string, sinceMs: number): Promise<Set<string>> {
  return new Set((await readLedger(dataRepoRoot)).filter((e) => e.t >= sinceMs).map((e) => e.sha256));
}

/** Drop entries older than `beforeMs` (GC calls this while it holds the server lock). Best effort. */
export async function pruneBlobUploads(dataRepoRoot: string, beforeMs: number): Promise<void> {
  const keep = (await readLedger(dataRepoRoot)).filter((e) => e.t >= beforeMs);
  const file = ledgerPath(dataRepoRoot);
  const tmp = `${file}.tmp-${process.pid}`;
  await writeFile(tmp, keep.map((e) => `${e.line.trim()}\n`).join(''), 'utf8');
  await rename(tmp, file);
}
