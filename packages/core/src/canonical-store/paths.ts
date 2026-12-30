import { readdir, stat } from 'node:fs/promises';
import type { Dirent, Stats } from 'node:fs';
import path from 'node:path';
import type { EntityType } from '../types/id.js';
import { repoLayout, type EntityLayout } from './layout.js';

/**
 * Directory-per-entity-type layout. See SPEC.md §2.
 *
 * Story 26.6 — the ONLY entity path logic (spec §6, ADR-P2). Two layouts:
 * `flat` (`<dir>/<ID>.md`, today) and `bucketed-v1` (`<dir>/<c>/<ID>.md`, with
 * `<c>` = the last character of the ID, uppercase Crockford base32). Reads find
 * either; writes use the repo's layout (`.ancestry-layout.json`, see layout.ts).
 * `staging/` is not an entity folder and is never bucketed.
 */
export const ENTITY_DIRECTORIES: Record<EntityType, string> = {
  person: 'people',
  source: 'sources',
  artifact: 'artifacts',
  place: 'places',
  event: 'events',
  smart_group: 'smart-groups',
  /** Story 13.1: first-class Attachment entity files (`AT-<ULID>.md`). */
  attachment: 'attachment-records',
  /** Story 18.1: saved tree-explorer views (`TV-<ULID>.md`). */
  saved_view: 'saved-views',
  /** Story 22.1: research to-dos (`TD-<ULID>.md`). */
  todo: 'todos',
  /** Story 24.1: photo albums and photos. */
  album: 'albums',
  photo: 'photos',
  /** Collections of sources. */
  collection: 'collections',
};

const TYPE_BY_DIR = new Map(Object.entries(ENTITY_DIRECTORIES).map(([type, dir]) => [dir, type as EntityType]));

/** Crockford base32 (the ULID alphabet): the 32 bucket names. */
export const BUCKETS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BUCKET_SET = new Set(BUCKETS);
/** What an entity file name (without `.md`) must look like: a prefix, a dash, the rest. */
const ID_SHAPE = /^[A-Za-z]+-[^/]+$/;

export class InvalidEntityIdError extends Error {
  constructor(id: string) {
    super(`not an entity id with a Crockford base32 last character: ${JSON.stringify(id.slice(0, 80))}`);
    this.name = 'InvalidEntityIdError';
  }
}

/**
 * The bucket of an id: the last character of the part after the first `-`,
 * uppercased (prefix-agnostic: `A-` and `AR-` alike). Crockford's decoding
 * aliases map `I`/`L` → `1` and `O` → `0` (only ever for hand-made test ids;
 * real ULIDs never contain them). Anything else throws.
 */
export function bucketOf(id: string): string {
  const dash = id.indexOf('-');
  const body = dash >= 0 ? id.slice(dash + 1) : '';
  if (body.length === 0) throw new InvalidEntityIdError(id);
  let c = body.charAt(body.length - 1).toUpperCase();
  if (c === 'I' || c === 'L') c = '1';
  else if (c === 'O') c = '0';
  if (!BUCKET_SET.has(c)) throw new InvalidEntityIdError(id);
  return c;
}

/** The repo-relative path (POSIX separators) of an entity in a layout. */
export function entityRelPath(type: EntityType, id: string, layout: EntityLayout): string {
  const dir = ENTITY_DIRECTORIES[type];
  return layout === 'flat' ? `${dir}/${id}.md` : `${dir}/${bucketOf(id)}/${id}.md`;
}

/**
 * The absolute path to WRITE an entity to: the repo's current layout.
 *
 * Example (flat): `entityFilePath('/data', 'person', 'P-01HX…')` → '/data/people/P-01HX….md'
 */
export function entityFilePath(dataRepoRoot: string, type: EntityType, id: string): string {
  return path.join(dataRepoRoot, ...entityRelPath(type, id, repoLayout(dataRepoRoot)).split('/'));
}

const otherLayout = (l: EntityLayout): EntityLayout => (l === 'flat' ? 'bucketed-v1' : 'flat');

/** Both candidate paths, the repo's current layout first. */
export function entityPathCandidates(dataRepoRoot: string, type: EntityType, id: string): string[] {
  const current = repoLayout(dataRepoRoot);
  const out: string[] = [];
  for (const layout of [current, otherLayout(current)]) {
    try {
      out.push(path.join(dataRepoRoot, ...entityRelPath(type, id, layout).split('/')));
    } catch (err) {
      // A non-bucketable id can only live flat.
      if (!(err instanceof InvalidEntityIdError)) throw err;
    }
  }
  return out;
}

/**
 * Where an entity EXISTS (current layout probed first, so a resharded repo
 * pays one probe on a hit), or null. Readers that open or stat entity files
 * use this.
 */
export async function resolveEntityPath(dataRepoRoot: string, type: EntityType, id: string): Promise<string | null> {
  for (const p of entityPathCandidates(dataRepoRoot, type, id)) {
    try {
      // Follows symlinks, like readEntity and statEntity (one rule everywhere).
      const s = await stat(p);
      if (s.isFile()) return p;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT' && (err as NodeJS.ErrnoException).code !== 'ENOTDIR') throw err;
    }
  }
  return null;
}

/**
 * `stat` the entity wherever it is (current layout first: one call on a hit),
 * or null when it is in neither. For readers with an mtime cache.
 */
export async function statEntity(dataRepoRoot: string, type: EntityType, id: string): Promise<{ path: string; stats: Stats } | null> {
  for (const p of entityPathCandidates(dataRepoRoot, type, id)) {
    try {
      const stats = await stat(p);
      if (stats.isFile()) return { path: p, stats };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
    }
  }
  return null;
}

export interface EntityRelPathMatch {
  type: EntityType;
  id: string;
  layout: EntityLayout;
  /** A bucketed file in the wrong bucket (its id's last character names another one). */
  misplaced: boolean;
}

/**
 * THE counting rule (shared by `listEntityFiles`, `rebuildIndex` and 26.8's
 * `countAtRev`): `<dir>/<name>.md` (flat) or `<dir>/<c>/<name>.md` with `<c>`
 * one Crockford character (bucketed), where `<name>` looks like an ID
 * (`<PREFIX>-…`). Anything deeper, other folders, non-ID names and
 * `staging/` are not entity files. POSIX rel paths.
 */
export function isEntityRelPath(relPath: string): EntityRelPathMatch | null {
  const parts = relPath.split('/');
  const type = TYPE_BY_DIR.get(parts[0] ?? '');
  if (!type) return null;
  const name = parts[parts.length - 1] ?? '';
  if (!name.endsWith('.md')) return null;
  const id = name.slice(0, -3);
  // 26.6 review: only ID-shaped names (`<PREFIX>-<rest>`) are entity files;
  // a README or notes file in an entity folder is ignored by every rule.
  if (!ID_SHAPE.test(id)) return null;
  if (parts.length === 2) return { type, id, layout: 'flat', misplaced: false };
  const bucket = parts[1] ?? '';
  // A lowercase bucket folder (e.g. made on a case-insensitive disk) is
  // reported as misplaced, never silently skipped.
  if (parts.length === 3 && bucket.length === 1 && BUCKET_SET.has(bucket.toUpperCase())) {
    let expected: string | null;
    try {
      expected = bucketOf(id);
    } catch {
      expected = null;
    }
    return { type, id, layout: 'bucketed-v1', misplaced: expected !== bucket };
  }
  return null;
}

/** Inverse of entityFilePath — the entity type of a path (absolute or repo-relative), by the counting rule. */
export function entityTypeFromPath(filePath: string, dataRepoRoot?: string): EntityType | null {
  const rel = dataRepoRoot ? path.relative(dataRepoRoot, filePath) : filePath;
  const posix = rel.split(path.sep).join('/');
  // Without a root, try every suffix that starts at an entity folder.
  const segments = posix.split('/');
  for (let i = 0; i < segments.length; i++) {
    const m = isEntityRelPath(segments.slice(i).join('/'));
    if (m) return m.type;
    if (dataRepoRoot) break;
  }
  return null;
}

export interface EntityFile {
  id: string;
  absPath: string;
  relPath: string;
  layout: EntityLayout;
  misplaced: boolean;
}

export interface EntityScan {
  /** One per id: the current layout's copy when an id is in both. Misplaced files are not listed. */
  files: EntityFile[];
  /** Ids found in both layouts (the other copy is ignored). */
  duplicates: Array<{ id: string; kept: string; ignored: string }>;
  /**
   * Bucketed files in the wrong bucket. Readers can't find them (they look in
   * the id's own bucket), so they are not entity files: not listed, indexed
   * or counted — only reported.
   */
  misplaced: string[];
}

async function readdirIfPresent(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

/** Every entity file of a type in both layouts, by the counting rule, with duplicates and misplaced files reported. */
export async function scanEntityFiles(dataRepoRoot: string, type: EntityType): Promise<EntityScan> {
  const dir = ENTITY_DIRECTORIES[type];
  const current = repoLayout(dataRepoRoot);
  const found: EntityFile[] = [];
  // Symlinks are followed (as readEntity and git's tree listing see them).
  const kind = async (parent: string, e: Dirent): Promise<'file' | 'dir' | null> => {
    if (e.isFile()) return 'file';
    if (e.isDirectory()) return 'dir';
    if (!e.isSymbolicLink()) return null;
    try {
      const s = await stat(path.join(parent, e.name));
      return s.isFile() ? 'file' : s.isDirectory() ? 'dir' : null;
    } catch {
      return null; // dangling link
    }
  };
  const top = path.join(dataRepoRoot, dir);
  for (const e of await readdirIfPresent(top)) {
    const k = await kind(top, e);
    if (k === 'file') {
      const rel = `${dir}/${e.name}`;
      const m = isEntityRelPath(rel);
      if (m) found.push({ id: m.id, absPath: path.join(top, e.name), relPath: rel, layout: 'flat', misplaced: false });
    } else if (k === 'dir' && e.name.length === 1 && BUCKET_SET.has(e.name.toUpperCase())) {
      const sub = path.join(top, e.name);
      for (const f of await readdirIfPresent(sub)) {
        if ((await kind(sub, f)) !== 'file') continue;
        const rel = `${dir}/${e.name}/${f.name}`;
        const m = isEntityRelPath(rel);
        if (m) found.push({ id: m.id, absPath: path.join(sub, f.name), relPath: rel, layout: m.layout, misplaced: m.misplaced });
      }
    }
  }
  const byId = new Map<string, EntityFile>();
  const duplicates: EntityScan['duplicates'] = [];
  const misplaced = found.filter((f) => f.misplaced).map((f) => f.relPath).sort();
  for (const f of found.filter((x) => !x.misplaced)) {
    const prev = byId.get(f.id);
    if (!prev) {
      byId.set(f.id, f);
      continue;
    }
    const keep = prev.layout === current ? prev : f.layout === current ? f : prev;
    const drop = keep === prev ? f : prev;
    byId.set(f.id, keep);
    duplicates.push({ id: f.id, kept: keep.relPath, ignored: drop.relPath });
  }
  const files = [...byId.values()].sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return { files, duplicates, misplaced };
}

/** Every entity file of a type (both layouts; one per id). */
export async function* listEntityFiles(dataRepoRoot: string, type: EntityType): AsyncIterable<EntityFile> {
  for (const f of (await scanEntityFiles(dataRepoRoot, type)).files) yield f;
}

/**
 * THE counting rule applied to a list of repo-relative paths (e.g. `git
 * ls-tree` output): entity files per type, each id once (a copy in both
 * layouts counts once), misplaced files not counted — exactly what
 * `scanEntityFiles` / `rebuildIndex` index.
 */
export function countEntityRelPaths(relPaths: Iterable<string>): Record<EntityType, number> {
  const ids = new Map<EntityType, Set<string>>();
  for (const type of Object.keys(ENTITY_DIRECTORIES) as EntityType[]) ids.set(type, new Set());
  for (const rel of relPaths) {
    const m = isEntityRelPath(rel);
    if (m && !m.misplaced) ids.get(m.type)!.add(m.id);
  }
  const out = {} as Record<EntityType, number>;
  for (const [type, set] of ids) out[type] = set.size;
  return out;
}
