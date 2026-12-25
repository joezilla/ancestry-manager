import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { git, gitEnv, gitPerformanceArgs } from '../git/exec.js';
import { parseStagingFile, validateStagedWriteFrontmatter } from './serialize.js';
import type { StagedWriteFrontmatter } from './types.js';

/**
 * Story 26.9 — decided proposals live in git history, not in `staging/`.
 *
 * The commit that records a decision deletes the staging file and carries
 * machine-readable trailers (`staged_decision`, `staged_request_id` or
 * `staged_request_ids`, and `edited_payload` for an edit-approve). The file
 * as it was just before that commit plus those trailers give back the
 * decided proposal. Files that were already decided when they were deleted
 * (the one-time archive, 26.7 stage D) carry their decision themselves.
 *
 * Free-text reasoning is never parsed for the decision.
 */

/** `staging/<batch_id>/<request_id>.md` — the only paths read from history. */
const STAGING_PATH = /^staging\/[A-Za-z0-9_-]{1,100}\/[0-9A-HJKMNP-TV-Z]{26}\.md$/;

export interface DecisionTrailer {
  decision: 'approve' | 'reject';
  /** The human reasoning, without the `staged_request_id: …;` prefix. */
  reasoning: string | null;
  /** Edit-approve only: the payload that was applied. */
  editedPayload?: unknown;
  /** When the decision was made (absent in older commits: use the author date). */
  decidedAt?: string;
}

/** Decode a value written by `encodeTrailerJson`. */
function decodeTrailerJson(value: string): unknown {
  return JSON.parse(value);
}

/**
 * JSON on one line, safe as a commit trailer: JSON.stringify escapes every
 * control character except DEL; DEL and the Unicode line separators are
 * escaped here.
 */
export function encodeTrailerJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/\x7F/g, '\\u007f')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Parse the decision trailers of a commit message. Keys are read only at the
 * start of a line and outside the indented `reasoning: |` block, so reasoning
 * text can never forge a decision. Returns request_id → decision.
 */
export function parseDecisionTrailers(message: string): Map<string, DecisionTrailer> {
  const out = new Map<string, DecisionTrailer>();
  const keys = new Map<string, string>();
  const reasoningLines: string[] = [];
  let inBlock = false;
  let singleReasoning: string | null = null;
  for (const line of message.split('\n')) {
    if (inBlock) {
      if (line.startsWith('  ')) {
        reasoningLines.push(line.slice(2));
        continue;
      }
      inBlock = false;
    }
    if (line === 'reasoning: |') {
      inBlock = true;
      continue;
    }
    const m = /^([a-z_]+): ([^\n]*)$/.exec(line);
    if (!m) continue;
    const [, key, value] = m as unknown as [string, string, string];
    if (key === 'reasoning') {
      singleReasoning = value;
      continue;
    }
    if (!keys.has(key)) keys.set(key, value);
  }
  const decision = keys.get('staged_decision');
  if (decision !== 'approve' && decision !== 'reject') return out;
  let reasoning: string | null = inBlockReasoning(reasoningLines) ?? singleReasoning;
  const decidedAt = keys.get('decided_at');
  const single = keys.get('staged_request_id');
  if (single !== undefined) {
    // Single decisions record `staged_request_id: <id>; <reasoning>` as their
    // reasoning (unchanged since 1.8); strip that prefix.
    if (reasoning !== null) {
      const prefix = `staged_request_id: ${single}; `;
      if (reasoning.startsWith(prefix)) reasoning = reasoning.slice(prefix.length);
    }
    const entry: DecisionTrailer = { decision, reasoning, ...(decidedAt !== undefined ? { decidedAt } : {}) };
    const edited = keys.get('edited_payload');
    if (edited !== undefined) entry.editedPayload = decodeTrailerJson(edited);
    out.set(single, entry);
    return out;
  }
  const many = keys.get('staged_request_ids');
  if (many !== undefined) {
    for (const id of many.split(',').map((s) => s.trim()).filter(Boolean)) {
      out.set(id, { decision, reasoning, ...(decidedAt !== undefined ? { decidedAt } : {}) });
    }
  }
  return out;
}

function inBlockReasoning(lines: string[]): string | null {
  return lines.length > 0 ? lines.join('\n') : null;
}

/** One object read by `catFileBatch`: null when git reports it missing. */
type CatFileResult = { type: string; content: Buffer } | null;

/**
 * Read many objects with ONE `git cat-file --batch` process (never one git
 * process per file: 36k files would take minutes). `specs` are object names
 * such as `<sha>` or `<sha>^:<path>`. Throws on any git failure.
 */
export async function catFileBatch(cwd: string, specs: readonly string[]): Promise<CatFileResult[]> {
  if (specs.length === 0) return [];
  for (const s of specs) {
    if (/[\n\r]/.test(s)) throw new Error('cat-file: object names must be single-line');
  }
  const child = spawn('git', [...gitPerformanceArgs(), 'cat-file', '--batch'], { cwd, env: gitEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  const chunks: Buffer[] = [];
  const errChunks: Buffer[] = [];
  child.stdout.on('data', (c: Buffer) => chunks.push(c));
  child.stderr.on('data', (c: Buffer) => errChunks.push(c));
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`git cat-file --batch failed (exit ${code ?? '?'}): ${Buffer.concat(errChunks).toString('utf8')}`));
    });
  });
  child.stdin.on('error', () => {
    // A failing git closes stdin early; the close handler reports the error.
  });
  child.stdin.end(specs.join('\n') + '\n');
  await done;
  const out = Buffer.concat(chunks);
  const results: CatFileResult[] = [];
  let pos = 0;
  for (let i = 0; i < specs.length; i++) {
    const nl = out.indexOf(0x0a, pos);
    if (nl < 0) throw new Error('git cat-file --batch: output ended early');
    const header = out.subarray(pos, nl).toString('utf8');
    pos = nl + 1;
    if (header.endsWith(' missing') || header.endsWith(' ambiguous')) {
      results.push(null);
      continue;
    }
    const m = /^[0-9a-f]+ (\S+) (\d+)$/.exec(header);
    if (!m) throw new Error(`git cat-file --batch: unexpected header '${header}'`);
    const size = Number(m[2]);
    results.push({ type: m[1]!, content: out.subarray(pos, pos + size) });
    pos += size + 1; // content + trailing LF
  }
  return results;
}

/** Message and author date (ISO, UTC) of a raw commit object. */
function parseCommitObject(raw: Buffer): { message: string; authorDate: string | null } {
  const text = raw.toString('utf8');
  const split = text.indexOf('\n\n');
  const headers = split >= 0 ? text.slice(0, split) : text;
  const message = split >= 0 ? text.slice(split + 2) : '';
  const author = /^author .* (\d+) [+-]\d{4}$/m.exec(headers);
  return { message, authorDate: author ? new Date(Number(author[1]) * 1000).toISOString() : null };
}

export interface DecidedFromHistory {
  frontmatter: StagedWriteFrontmatter;
  body: string;
  /** Repo-relative staging path (the row's `file_path`). */
  path: string;
  /** The commit that deleted the file. */
  commitSha: string;
}

/**
 * Merge a pre-deletion staging file with its deletion commit's decision.
 * Returns an error message when the deletion recorded no decision.
 */
function decide(
  raw: Buffer,
  commit: { message: string; authorDate: string | null },
): { frontmatter: StagedWriteFrontmatter; body: string } | string {
  const parsed = parseStagingFile(raw.toString('utf8'));
  const shapeErr = validateStagedWriteFrontmatter(parsed.frontmatter);
  if (shapeErr) return shapeErr;
  const fm = parsed.frontmatter;
  if (fm.status === 'approved' || fm.status === 'rejected') return { frontmatter: fm, body: parsed.body };
  const trailer = parseDecisionTrailers(commit.message).get(fm.request_id);
  if (!trailer) return 'deleted without a recorded decision';
  return {
    frontmatter: {
      ...fm,
      ...(trailer.editedPayload !== undefined ? { payload: trailer.editedPayload } : {}),
      status: trailer.decision === 'approve' ? 'approved' : 'rejected',
      human_decision: trailer.decision,
      human_reasoning: trailer.reasoning,
      updated: trailer.decidedAt ?? commit.authorDate ?? fm.updated,
      updated_by: { kind: 'human' },
    },
    body: parsed.body,
  };
}

async function hasCommits(cwd: string): Promise<boolean> {
  // Throws when `cwd` is not a git repository at all.
  await git(cwd, ['rev-parse', '--git-dir']);
  try {
    await git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    return true;
  } catch {
    return false;
  }
}

/**
 * Every decided proposal recoverable from history: one per staging path,
 * from its NEWEST deletion. Paths whose deletion recorded no decision (a
 * manual `git rm`) or whose file can't be parsed are returned in `skipped`.
 * Any git failure throws (never read as "no history").
 */
export async function decidedFromHistory(
  dataRepoRoot: string,
): Promise<{ decided: DecidedFromHistory[]; skipped: Array<{ path: string; message: string }> }> {
  if (!(await hasCommits(dataRepoRoot))) return { decided: [], skipped: [] };
  const log = await git(dataRepoRoot, [
    'log',
    '--diff-filter=D',
    '--no-renames',
    '--name-only',
    '--format=%x00%H',
    '--',
    'staging/',
  ]);
  // Newest first: the first deletion seen for a path is its newest.
  const deletions = new Map<string, string>(); // path → sha
  let sha: string | null = null;
  for (const line of log.split('\n')) {
    if (line.startsWith('\0')) {
      sha = line.slice(1);
      continue;
    }
    if (sha === null || !STAGING_PATH.test(line)) continue;
    if (!deletions.has(line)) deletions.set(line, sha);
  }
  if (deletions.size === 0) return { decided: [], skipped: [] };

  const shas = [...new Set(deletions.values())];
  const entries = [...deletions.entries()];
  const objects = await catFileBatch(dataRepoRoot, [...shas, ...entries.map(([p, s]) => `${s}^:${p}`)]);
  const commits = new Map<string, { message: string; authorDate: string | null }>();
  shas.forEach((s, i) => {
    const obj = objects[i];
    if (!obj || obj.type !== 'commit') throw new Error(`staging history: commit ${s} could not be read`);
    commits.set(s, parseCommitObject(obj.content));
  });
  const decided: DecidedFromHistory[] = [];
  const skipped: Array<{ path: string; message: string }> = [];
  entries.forEach(([p, s], i) => {
    const blob = objects[shas.length + i];
    if (!blob || blob.type !== 'blob') {
      skipped.push({ path: p, message: 'file missing in the parent of its deletion commit' });
      return;
    }
    try {
      const r = decide(blob.content, commits.get(s)!);
      if (typeof r === 'string') skipped.push({ path: p, message: r });
      else decided.push({ ...r, path: p, commitSha: s });
    } catch (err) {
      skipped.push({ path: p, message: (err as Error).message });
    }
  });
  return { decided, skipped };
}

/**
 * One decided proposal, read from history by its staging path (the review
 * detail page). Null when the path was never deleted, or its deletion
 * recorded no decision.
 */
export async function readDecidedStagedWrite(dataRepoRoot: string, relPath: string): Promise<DecidedFromHistory | null> {
  if (!STAGING_PATH.test(relPath)) return null;
  if (!(await hasCommits(dataRepoRoot))) return null;
  const sha = await git(dataRepoRoot, ['log', '-1', '--diff-filter=D', '--no-renames', '--format=%H', '--', relPath]);
  if (sha === '') return null;
  const [commit, blob] = await catFileBatch(dataRepoRoot, [sha, `${sha}^:${relPath}`]);
  if (!commit || commit.type !== 'commit' || !blob || blob.type !== 'blob') return null;
  const r = decide(blob.content, parseCommitObject(commit.content));
  if (typeof r === 'string') return null;
  return { ...r, path: relPath, commitSha: sha };
}

/**
 * A staged write by its staging path, whatever its status: the file on disk
 * (open, or decided but not archived yet), else the decided proposal from
 * history. Null when it is in neither place. Other read errors throw.
 */
export async function readStagedWriteAnyStatus(
  dataRepoRoot: string,
  relPath: string,
): Promise<{ frontmatter: StagedWriteFrontmatter; body: string } | null> {
  try {
    return parseStagingFile(await readFile(path.join(dataRepoRoot, relPath), 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return readDecidedStagedWrite(dataRepoRoot, relPath);
}
