/**
 * Merge commit messages (git-refs-spec §9.5): the subject prefixes, the
 * decision trailers a merge writes, and reading merges back from main's
 * first-parent line (`parseMergeMessage`, `listMerges`).
 */
import { MAIN_BRANCH } from './branches.js';
import { git } from './exec.js';
import type { Resolutions } from './merge-engine.js';

/** Decisions JSON above this is written as parts (spec §9.5). */
export const MERGE_DECISIONS_INLINE_MAX = 256 * 1024;
const PART_SIZE = 64 * 1024;
export const MERGE_SUBJECT_PREFIX = 'merge(';
export const UNDO_SUBJECT_PREFIX = 'undo(merge';

/** The decision lines: inline up to 256 KB (of UTF-8), else parts of ASCII JSON (spec §9.5). */
export function decisionTrailers(decisions: unknown[]): [string, string][] {
  const json = JSON.stringify(decisions);
  if (Buffer.byteLength(json, 'utf8') <= MERGE_DECISIONS_INLINE_MAX) return [['merge_decisions_json', json]];
  const ascii = json.replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const parts: [string, string][] = [];
  for (let i = 0; i < ascii.length; i += PART_SIZE) parts.push(['merge_decisions_json_part', ascii.slice(i, i + PART_SIZE)]);
  return [['merge_decisions_json_parts', String(parts.length)], ...parts];
}

// ─── Reading merges ────────────────────────────────────────────────────────

export interface MergeDecisionLine {
  id: string;
  decision: 'approve' | 'reject';
  reasoning?: string;
  resolutions?: Resolutions;
}

export interface ParsedMerge {
  branch: string;
  title: string;
  merged_from: string | null;
  tip: string | null;
  merge_base: string | null;
  decided_by: string | null;
  reasoning: string | null;
  decisions: MergeDecisionLine[];
}

export function trailer(lines: string[], key: string): string | null {
  const l = lines.find((x) => x.startsWith(`${key}: `));
  return l ? l.slice(key.length + 2) : null;
}

/** Read a merge commit's message (spec §9.5), parts included; null when it is not one. */
export function parseMergeMessage(message: string): ParsedMerge | null {
  const lines = message.replace(/\r/g, '').split('\n');
  const subject = lines[0] ?? '';
  if (!subject.startsWith(MERGE_SUBJECT_PREFIX)) return null;
  const mergedFrom = trailer(lines, 'merged_from');
  if (!mergedFrom) return null;
  // The branch comes from `merged_from` (a title may hold "): ").
  const fromRef = /^refs\/heads\/(.+)@[0-9a-f]+$/.exec(mergedFrom);
  const lead = fromRef ? `${MERGE_SUBJECT_PREFIX}${fromRef[1]}): ` : null;
  const m = lead && subject.startsWith(lead) ? [subject, fromRef![1]!, subject.slice(lead.length)] : /^merge\(([^)]+)\): (.*)$/.exec(subject);
  if (!m) return null;
  let json = trailer(lines, 'merge_decisions_json');
  if (json === null && trailer(lines, 'merge_decisions_json_parts') !== null) {
    json = lines.filter((l) => l.startsWith('merge_decisions_json_part: ')).map((l) => l.slice('merge_decisions_json_part: '.length)).join('');
  }
  let decisions: MergeDecisionLine[] = [];
  try {
    const parsed = json ? (JSON.parse(json) as unknown) : [];
    if (Array.isArray(parsed)) decisions = parsed.filter((d): d is MergeDecisionLine => !!d && typeof d === 'object' && typeof (d as MergeDecisionLine).id === 'string');
  } catch {
    decisions = [];
  }
  // Every indented line below `reasoning: |`, wherever it is (an empty line only
  // when an indented one follows): the reading merges have always had, so
  // `listMerges` gives the same text for every merge commit already written.
  // (The shared `findIndentedBlock` stops at the first other line.)
  const at = lines.indexOf('reasoning: |');
  const reasoning = at >= 0 ? lines.slice(at + 1).filter((l, i, a) => l.startsWith('  ') || (l === '' && a.slice(i).some((x) => x.startsWith('  ')))).map((l) => l.slice(2)).join('\n').replace(/\n+$/, '') || null : null;
  const fromAt = mergedFrom.lastIndexOf('@');
  return {
    branch: m[1]!,
    title: m[2]!,
    merged_from: mergedFrom,
    tip: fromAt > 0 ? mergedFrom.slice(fromAt + 1) : null,
    merge_base: trailer(lines, 'merge_base'),
    decided_by: trailer(lines, 'decided_by'),
    reasoning,
    decisions,
  };
}

export interface MergeInfo extends ParsedMerge {
  commit: string;
  merged_at: string;
  /** Records put back since by `undo_merge` (all of them after a whole revert). */
  undone_ids: string[];
}

export const SEP = '\u0000';
export const REC = '\u0001';

/** The merges on main's first-parent line, newest first (at most `limit`, ≤ 50). */
export async function listMerges(mainRoot: string, opts: { limit?: number } = {}): Promise<MergeInfo[]> {
  const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
  // Subjects first (cheap), then the full messages of only the
  // merges shown and the undo commits made since the oldest of them.
  let heads = '';
  try {
    heads = await git(mainRoot, ['log', '--first-parent', '-n', '2000', '--format=%H%x00%cI%x00%s', '-E', '--grep=^merged_from: ', '--grep=^undoes_merge: ', `refs/heads/${MAIN_BRANCH}`]);
  } catch {
    return [];
  }
  const picked: { sha: string; date: string; merge: boolean }[] = [];
  let merges = 0;
  for (const line of heads.split('\n')) {
    const [sha, date, subject] = line.split(SEP);
    if (!sha || date === undefined || subject === undefined) continue;
    if (subject.startsWith(MERGE_SUBJECT_PREFIX)) {
      if (merges >= limit) break;
      merges++;
      picked.push({ sha, date, merge: true });
    } else if (subject.startsWith(UNDO_SUBJECT_PREFIX)) picked.push({ sha, date, merge: false });
  }
  if (!picked.length) return [];
  const bodies = new Map<string, string>();
  const CHUNK = 200;
  for (let i = 0; i < picked.length; i += CHUNK) {
    const out = await git(mainRoot, ['log', '--no-walk=unsorted', '--format=%H%x00%B%x01', ...picked.slice(i, i + CHUNK).map((p) => p.sha)]);
    for (const rec of out.split(REC)) {
      const r = rec.replace(/^\n/, '');
      const a = r.indexOf(SEP);
      if (a > 0) bodies.set(r.slice(0, a), r.slice(a + 1));
    }
  }
  const list: MergeInfo[] = [];
  const undone = new Map<string, Set<string>>();
  for (const p of picked) {
    const body = bodies.get(p.sha) ?? '';
    if (!p.merge) {
      const lines = body.split('\n');
      const undoes = trailer(lines, 'undoes_merge');
      if (!undoes) continue;
      const s = undone.get(undoes) ?? new Set<string>();
      undoneIdsOf(lines).forEach((i) => s.add(i));
      undone.set(undoes, s);
      continue;
    }
    const parsed = parseMergeMessage(body);
    if (parsed) list.push({ ...parsed, commit: p.sha, merged_at: p.date, undone_ids: [] });
  }
  for (const m of list) m.undone_ids = [...(undone.get(m.commit) ?? [])].sort();
  return list;
}

export function undoneIdsOf(lines: string[]): string[] {
  try {
    const p = JSON.parse(trailer(lines, 'undone_ids_json') ?? '[]') as unknown;
    return Array.isArray(p) ? p.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
