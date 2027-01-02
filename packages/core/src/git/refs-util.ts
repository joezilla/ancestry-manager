import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { entityRelPath, InvalidEntityIdError } from '../canonical-store/paths.js';
import type { EntityType } from '../types/id.js';
import { git } from './exec.js';
import { MAIN_BRANCH } from './ref-names.js';

/**
 * Small git helpers shared by the branch, merge, snapshot and sync modules.
 * A leaf module: besides node and types it imports only `exec.ts` (every call
 * goes through `git()`, so its error redaction applies), `ref-names.ts` and
 * `canonical-store/paths.ts`, never a module that imports the ref code, so any
 * git module can use it without an import cycle.
 */

/** Who a branch-open or snapshot commit is made for (the provenance lines of its message). */
export type SnapshotProvenance = { kind: 'human' } | { kind: 'agent'; model: string; version: string; prompt_template_id: string };

// ─── Refs ──────────────────────────────────────────────────────────────────

const FULL_SHA = /^[0-9a-f]{40}$/;

/** The commit `ref` names, or null (missing, not a commit, or git refused it). */
export async function revParse(repo: string, ref: string): Promise<string | null> {
  try {
    return (await git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim() || null;
  } catch {
    return null;
  }
}

/** Like {@link revParse}, with `--end-of-options` and only a full 40-hex SHA accepted (diff and merge refs). */
export async function revParseCommit(repo: string, rev: string): Promise<string | null> {
  try {
    const out = (await git(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`])).trim();
    return FULL_SHA.test(out) ? out : null;
  } catch {
    return null;
  }
}

/** Is commit `a` an ancestor of (or the same as) `b`? False when git can't tell. */
export async function isAncestor(repo: string, a: string, b: string): Promise<boolean> {
  try {
    await git(repo, ['merge-base', '--is-ancestor', a, b]);
    return true;
  } catch {
    return false;
  }
}

/**
 * `rev-list --left-right --count left...right`: commits only on `left`
 * (ahead) and only on `right` (behind). A count git's output doesn't give is
 * NaN; a git failure propagates.
 */
export async function leftRightCounts(repo: string, left: string, right: string): Promise<{ ahead: number; behind: number }> {
  const out = (await git(repo, ['rev-list', '--left-right', '--count', `${left}...${right}`])).trim();
  const [ahead = Number.NaN, behind = Number.NaN] = out.split(/\s+/).map((n) => (/^\d+$/.test(n) ? Number.parseInt(n, 10) : Number.NaN));
  return { ahead, behind };
}

/** {@link leftRightCounts} with a count git's output doesn't give read as 0 (the sync's rule). */
export function countsOrZero(c: { ahead: number; behind: number }): { ahead: number; behind: number } {
  return { ahead: Number.isNaN(c.ahead) ? 0 : c.ahead, behind: Number.isNaN(c.behind) ? 0 : c.behind };
}

/** Subjects of a branch's bookkeeping commits (spec §11): open, review request, update from main. */
const BOOKKEEPING_SUBJECTS = ['branch(open): ', 'branch(review): ', 'branch(update): '];

/** A commit subject that records work, not a branch's open, review or update commit (judged by the subject only). */
export function isWorkSubject(subject: string): boolean {
  return !BOOKKEEPING_SUBJECTS.some((p) => subject.startsWith(p));
}

/** Count the work commits among `git log --format=%s` lines (empty lines are not commits). */
export function countWorkSubjects(subjects: string): number {
  return subjects.split('\n').filter((s) => s && isWorkSubject(s)).length;
}

/**
 * The commits on branch `name` that main lacks and that changed something
 * (open, review and update commits left out). `--grep` is not used: it would
 * match a line anywhere in a body. 0 for main; a git failure propagates.
 */
export async function countWorkCommitsAhead(repo: string, name: string): Promise<number> {
  if (name === MAIN_BRANCH) return 0;
  return countWorkSubjects(await git(repo, ['log', '--format=%s', `refs/heads/${MAIN_BRANCH}..refs/heads/${name}`]));
}

/** {@link countWorkCommitsAhead}, 0 when git fails. */
export async function workCommitsAhead(repo: string, name: string): Promise<number> {
  try {
    return await countWorkCommitsAhead(repo, name);
  } catch {
    return 0;
  }
}

/** Where a record's file may be: the flat layout, then the bucketed one (when the id allows it). */
export function candidatePaths(type: EntityType, id: string): string[] {
  const out = [entityRelPath(type, id, 'flat')];
  try {
    out.push(entityRelPath(type, id, 'bucketed-v1'));
  } catch (err) {
    if (!(err instanceof InvalidEntityIdError)) throw err;
  }
  return out;
}

// ─── Message files ─────────────────────────────────────────────────────────

/**
 * A private temp folder for a commit or tag message, removed afterwards. The
 * folder is made first; `write(text)` writes the message (0600, UTF-8) and
 * returns its path. A caller can do work between the two (the discard makes
 * the folder before anything changes, then writes the message later).
 * Messages go to git as `-F <file>`, never `-m`: a long message would exceed
 * the per-argument limit on Linux (E2BIG, ~128 KiB).
 */
export async function withScratchMessage<T>(fn: (write: (text: string) => Promise<string>) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'ancestry-msg-'));
  const file = path.join(dir, 'msg');
  try {
    return await fn(async (text) => {
      await writeFile(file, text, { encoding: 'utf8', mode: 0o600 });
      return file;
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Write `text` to a private temp file, run `fn` with its path, remove it. */
export function withMessageFile<T>(text: string, fn: (file: string) => Promise<T>): Promise<T> {
  return withScratchMessage(async (write) => fn(await write(text)));
}

// ─── Message text ──────────────────────────────────────────────────────────

/**
 * One line for a message field: whitespace runs become one space; with
 * `controls: true` ASCII control characters too (the discard tag's fields,
 * which the discarded list parses). Branch-open and snapshot messages keep
 * the whitespace-only rule, so a retry still matches the commit it wrote.
 */
export function oneLine(text: string, opts: { controls?: boolean } = {}): string {
  // eslint-disable-next-line no-control-regex -- control characters are removed on purpose
  return text.replace(opts.controls ? /[\s\x00-\x1F\x7F]+/g : /\s+/g, ' ').trim();
}

/** The lines of a `key: |` block: each indented two spaces, trailing whitespace dropped unless `trimEnd: false`. */
export function indentBlock(text: string, opts: { trimEnd?: boolean } = {}): string {
  const trim = opts.trimEnd !== false;
  return text
    .split('\n')
    .map((l) => `  ${trim ? l.replace(/\s+$/, '') : l}`)
    .join('\n');
}

/** The provenance lines of a branch-open or snapshot message. */
export function provenanceLines(p: SnapshotProvenance): string {
  return p.kind === 'agent'
    ? `provenance:\n  kind: agent\n  model: ${oneLine(p.model)}\n  version: ${oneLine(p.version)}\n  prompt_template_id: ${oneLine(p.prompt_template_id)}`
    : 'provenance: human';
}

/**
 * The indented block that starts after the `key: |` line at `at`: lines
 * indented two spaces (the indent removed) and empty lines, up to the first
 * other line; trailing empty lines dropped. `end` is the index of the first
 * line after the block.
 */
export function readIndentedBlock(lines: readonly string[], at: number): { text: string; end: number } {
  const out: string[] = [];
  let i = at + 1;
  for (; i < lines.length && (lines[i]!.startsWith('  ') || lines[i] === ''); i++) out.push(lines[i]!.slice(2));
  return { text: out.join('\n').replace(/\n+$/, ''), end: i };
}

/** The first `key: |` block's text (null when there is none or it is empty). */
export function findIndentedBlock(lines: readonly string[], key: string): string | null {
  const at = lines.indexOf(`${key}: |`);
  return at < 0 ? null : readIndentedBlock(lines, at).text || null;
}

/** The value of the first `key: value` line, trimmed (null when missing or empty). */
export function readKeyLine(lines: readonly string[], key: string): string | null {
  const l = lines.find((x) => x.startsWith(`${key}: `));
  return l ? l.slice(key.length + 2).trim() || null : null;
}
