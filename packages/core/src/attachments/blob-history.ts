import { ENTITY_DIRECTORIES } from '../canonical-store/paths.js';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { git } from '../git/exec.js';
import { entityTypeFromPrefix, prefixOf } from '../ids/index.js';

/**
 * Story 32.7 — what the data repo's history knows about stored files no record
 * uses any more: the name and type of the last Attachment record that pointed
 * at each one, when it stopped, and the record it was attached to then.
 *
 * Read-only. One `git log -p` over `attachment-records/` (whole files as
 * context, so a diff shows every field), then, for files whose record was
 * removed, a `git grep` at the commit before the removal to find the record
 * that listed the attachment. Fewer than `maxParentLookups` such lookups run.
 */
export interface BlobLastKnown {
  sha256: string;
  /** The last Attachment record that pointed at the file. */
  attachment_id: string | null;
  original_filename: string | null;
  mime: string | null;
  kind: string | null;
  /** When the last record stopped pointing at it (commit time), when history shows that. */
  unused_since: string | null;
  /** The record the attachment belonged to when it stopped being used. */
  last_used_by: { id: string; type: string | null; display_name: string | null; deleted: boolean } | null;
}

// Top-level keys only (nested ones, like created_by.kind, are indented).
const SHA_LINE = /^([ +-])sha256:\s*['"]?([0-9a-fA-F]{64})/;
const FIELD_LINE = /^[ +-](original_filename|mime|kind):\s*(.*)$/;
const ATTACHMENT_FILE = /(AT-[0-9A-HJKMNP-TV-Z]{26})\.md$/;
const ENTITY_FILE = /([A-Z]+-[0-9A-HJKMNP-TV-Z]{26})\.md$/;

function yamlScalar(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (v.startsWith('"')) {
    try {
      return JSON.parse(v) as string;
    } catch {
      return v.slice(1, -1);
    }
  }
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

interface FileDiff {
  path: string;
  /** sha256 → the line prefixes it appeared with. */
  shas: Map<string, Set<string>>;
  fields: Record<string, string | null>;
}

interface Removal {
  commit: string;
  attachmentId: string | null;
}

export async function describeBlobsFromHistory(
  dataRepoRoot: string,
  sha256s: Iterable<string>,
  opts: { maxParentLookups?: number } = {},
): Promise<Map<string, BlobLastKnown>> {
  const wanted = new Set([...sha256s].map((s) => s.toLowerCase()));
  const out = new Map<string, BlobLastKnown>();
  if (wanted.size === 0) return out;
  try {
    await git(dataRepoRoot, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  } catch {
    return out; // no commits yet
  }
  const log = await git(dataRepoRoot, [
    'log',
    '--format=@@C %H %cI',
    '-p',
    '--unified=400',
    '--no-renames',
    '--no-color',
    '--',
    `${ENTITY_DIRECTORIES.attachment}/`,
  ]);

  const removals = new Map<string, Removal>();
  let commit = '';
  let date = '';
  let file: FileDiff | null = null;
  const finish = () => {
    if (!file) return;
    for (const [sha, prefixes] of file.shas) {
      if (!wanted.has(sha) || out.has(sha)) continue;
      const m = ATTACHMENT_FILE.exec(file.path);
      // Newest first: the first diff that mentions the file is its last event.
      const removed = prefixes.has('-') && !prefixes.has('+') && !prefixes.has(' ');
      out.set(sha, {
        sha256: sha,
        attachment_id: m ? m[1]! : null,
        original_filename: file.fields['original_filename'] ?? null,
        mime: file.fields['mime'] ?? null,
        kind: file.fields['kind'] ?? null,
        unused_since: removed ? date : null,
        last_used_by: null,
      });
      if (removed) removals.set(sha, { commit, attachmentId: m ? m[1]! : null });
    }
    file = null;
  };
  for (const line of log.split('\n')) {
    if (line.startsWith('@@C ')) {
      finish();
      const [, hash, when] = line.split(' ');
      commit = hash ?? '';
      date = when ?? '';
      continue;
    }
    if (line.startsWith('diff --git ')) {
      finish();
      const b = line.lastIndexOf(' b/');
      file = { path: b >= 0 ? line.slice(b + 3) : '', shas: new Map(), fields: {} };
      continue;
    }
    if (!file || line.startsWith('+++') || line.startsWith('---')) continue;
    const s = SHA_LINE.exec(line);
    if (s) {
      const sha = s[2]!.toLowerCase();
      const set = file.shas.get(sha) ?? new Set<string>();
      set.add(s[1]!);
      file.shas.set(sha, set);
      continue;
    }
    const f = FIELD_LINE.exec(line);
    // Keep the first value (the old one on a change: `-` comes before `+`).
    if (f && file.fields[f[1]!] === undefined) file.fields[f[1]!] = yamlScalar(f[2]!);
  }
  finish();

  // Which record listed the attachment just before it was removed.
  let budget = opts.maxParentLookups ?? 200;
  const byCommitAndId = new Map<string, BlobLastKnown['last_used_by']>();
  for (const [sha, r] of removals) {
    if (!r.attachmentId) continue;
    const key = `${r.commit}:${r.attachmentId}`;
    if (!byCommitAndId.has(key)) {
      if (budget <= 0) break;
      budget -= 1;
      byCommitAndId.set(key, await parentAt(dataRepoRoot, r.commit, r.attachmentId));
    }
    const info = out.get(sha);
    if (info) info.last_used_by = byCommitAndId.get(key) ?? null;
  }
  return out;
}

async function parentAt(dataRepoRoot: string, commit: string, attachmentId: string): Promise<BlobLastKnown['last_used_by']> {
  let listed: string;
  try {
    listed = await git(dataRepoRoot, ['grep', '-l', '-F', attachmentId, `${commit}^`, '--', '.', `:(exclude)${ENTITY_DIRECTORIES.attachment}/`, ':(exclude)staging/']);
  } catch {
    return null; // no match (git grep exits 1) or a root commit
  }
  for (const entry of listed.split('\n')) {
    // `<rev>:<path>`
    const p = entry.slice(entry.indexOf(':') + 1);
    const m = ENTITY_FILE.exec(p);
    if (!m || m[1]!.startsWith('AT-')) continue;
    const id = m[1]!;
    const type = entityTypeFromPrefix(prefixOf(id));
    // Only record files (git grep's exclude pathspecs don't apply to every layout; staging files aren't records).
    if (!type || p.startsWith('staging/')) continue;
    let deleted = false;
    try {
      await git(dataRepoRoot, ['cat-file', '-e', `${commit}:${p}`]);
    } catch {
      deleted = true;
    }
    let display: string | null = null;
    try {
      const fm = parseFrontmatter(await git(dataRepoRoot, ['show', `${commit}^:${p}`])).frontmatter as Record<string, unknown>;
      for (const k of ['display_name', 'title', 'name']) {
        if (typeof fm[k] === 'string' && (fm[k] as string).trim()) {
          display = (fm[k] as string).trim();
          break;
        }
      }
      if (!display && type === 'photo' && typeof fm['date'] === 'string') display = `Photo, ${fm['date'] as string}`;
    } catch {
      // unreadable old version: the id still identifies it
    }
    return { id, type, display_name: display, deleted };
  }
  return null;
}
