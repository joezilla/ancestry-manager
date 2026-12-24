/**
 * Story 23.2 — load the archive for the quality engine and cache the result.
 *
 * People and sources are read through mtime-keyed caches, so after the first
 * run a recompute only re-parses files that changed. The analysis is marked
 * stale by every committed write (onCommitted) and recomputed on the next
 * request; concurrent requests share one computation.
 */
import { readFile } from 'node:fs/promises';
import { onCommitted, parseFrontmatter, RepoLayoutError, statEntity } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { PersonFm } from '../tree/derive.js';
import { loadPerson } from '../routes/tree-neighborhood.js';
import { analyzeBase, scoreArchive, type BaseAnalysis, type EvidenceMention, type QualityResult } from './engine.js';

const READ_CONCURRENCY = 32;

interface SourceInfo {
  title: string;
  evidence: Array<{ id: string; subjects: string[]; attachments: number }>;
  attachments: number;
}
interface SourceCacheEntry {
  file: string;
  mtimeMs: number;
  size: number;
  info: SourceInfo;
}

export interface SourceStats {
  sources: number;
  evidence: number;
  sources_with_scans: number;
  evidence_with_subject: number;
}

interface State {
  base: BaseAnalysis | null;
  sourceStats: SourceStats | null;
  stale: boolean;
  inflight: Promise<BaseAnalysis> | null;
  computedAt: string | null;
  byHome: Map<string, QualityResult>;
  sources: Map<string, SourceCacheEntry>;
  unsubscribe: (() => void) | null;
  /** Bumped on every commit, so a computation that raced a write is not kept as fresh. */
  generation: number;
}

const states = new WeakMap<ServerContext, State>();

function stateFor(ctx: ServerContext): State {
  let s = states.get(ctx);
  if (!s) {
    s = { base: null, sourceStats: null, stale: true, inflight: null, computedAt: null, byHome: new Map(), sources: new Map(), unsubscribe: null, generation: 0 };
    const st = s;
    st.unsubscribe = onCommitted(ctx.dataRepoRoot, () => {
      st.stale = true;
      st.generation += 1;
      st.byHome.clear();
    });
    states.set(ctx, s);
  }
  return s;
}

/** Stop listening (tests). */
export function disposeQuality(ctx: ServerContext): void {
  const s = states.get(ctx);
  s?.unsubscribe?.();
  states.delete(ctx);
}

const ids = (ctx: ServerContext, type: string): string[] =>
  (ctx.index.db.prepare('SELECT id FROM entities WHERE type = ? ORDER BY id').all(type) as Array<{ id: string }>).map((r) => r.id);

async function loadSource(ctx: ServerContext, st: State, id: string): Promise<SourceInfo | null> {
  // Story 26.6: wherever the file is (either folder layout).
  // ENOENT-class misses are null; any other error (EACCES, a bad layout marker) is thrown, not read as "deleted".
  const found = await statEntity(ctx.dataRepoRoot, 'source', id);
  if (!found) {
    st.sources.delete(id);
    return null;
  }
  const { path: file, stats: s } = found;
  const hit = st.sources.get(id);
  if (hit && hit.file === file && hit.mtimeMs === s.mtimeMs && hit.size === s.size) return hit.info;
  const fm = parseFrontmatter(await readFile(file, 'utf8')).frontmatter as Record<string, unknown>;
  const evidence = (Array.isArray(fm.evidence) ? (fm.evidence as Array<Record<string, unknown>>) : [])
    .filter((e) => e && typeof e.id === 'string')
    .map((e) => ({
      id: e.id as string,
      subjects: Array.isArray(e.subject_refs) ? (e.subject_refs as unknown[]).filter((x): x is string => typeof x === 'string' && x.startsWith('P-')) : [],
      attachments: Array.isArray(e.attachment_ids) ? e.attachment_ids.length : 0,
    }));
  const info: SourceInfo = {
    title: typeof fm.title === 'string' ? fm.title : id,
    evidence,
    attachments: (Array.isArray(fm.attachments) ? fm.attachments.length : 0) + (typeof fm.image_local_path === 'string' ? 1 : 0),
  };
  st.sources.set(id, { file, mtimeMs: s.mtimeMs, size: s.size, info });
  return info;
}

async function inBatches<T>(items: string[], fn: (id: string) => Promise<T>): Promise<void> {
  for (let i = 0; i < items.length; i += READ_CONCURRENCY) {
    await Promise.all(items.slice(i, i + READ_CONCURRENCY).map(fn));
  }
}

async function compute(ctx: ServerContext, st: State): Promise<BaseAnalysis> {
  const people = new Map<string, PersonFm>();
  await inBatches(ids(ctx, 'person'), async (id) => {
    try {
      const fm = await loadPerson(ctx, id);
      if (fm) people.set(id, fm);
    } catch (err) {
      // An unreadable file is skipped rather than failing the whole page —
      // but a broken layout marker is not one file's problem (26.6 review).
      if (err instanceof RepoLayoutError) throw err;
    }
  });
  const evidenceBySubject = new Map<string, EvidenceMention[]>();
  const sourceStats: SourceStats = { sources: 0, evidence: 0, sources_with_scans: 0, evidence_with_subject: 0 };
  await inBatches(ids(ctx, 'source'), async (id) => {
    let info: SourceInfo | null = null;
    try {
      info = await loadSource(ctx, st, id);
    } catch (err) {
      if (err instanceof RepoLayoutError) throw err;
      return;
    }
    if (!info) return;
    sourceStats.sources += 1;
    if (info.attachments > 0 || info.evidence.some((e) => e.attachments > 0)) sourceStats.sources_with_scans += 1;
    for (const ev of info.evidence) {
      sourceStats.evidence += 1;
      if (ev.subjects.length) sourceStats.evidence_with_subject += 1;
      for (const p of ev.subjects) {
        if (!evidenceBySubject.has(p)) evidenceBySubject.set(p, []);
        evidenceBySubject.get(p)!.push({ ref: `${id}#${ev.id}`, source_title: info.title });
      }
    }
  });
  st.sourceStats = sourceStats;
  return analyzeBase({ people, evidenceBySubject, currentYear: new Date(ctx.now()).getUTCFullYear() });
}

/** The home-independent analysis, recomputed when stale. */
export async function getBase(ctx: ServerContext): Promise<BaseAnalysis> {
  const st = stateFor(ctx);
  if (st.base && !st.stale) return st.base;
  if (!st.inflight) {
    const gen = st.generation;
    st.inflight = compute(ctx, st)
      .then((base) => {
        st.base = base;
        st.computedAt = ctx.now();
        st.stale = st.generation !== gen;
        st.byHome.clear();
        return base;
      })
      .finally(() => {
        st.inflight = null;
      });
  }
  return st.inflight;
}

/** Default home person when the client sends none: the first person by id (the tree's fallback). */
export function defaultHome(ctx: ServerContext): string | null {
  const r = ctx.index.db.prepare("SELECT id FROM entities WHERE type = 'person' ORDER BY id LIMIT 1").get() as { id: string } | undefined;
  return r?.id ?? null;
}

export async function getQuality(ctx: ServerContext, home: string | null | undefined): Promise<{ result: QualityResult; base: BaseAnalysis; computedAt: string; sourceStats: SourceStats }> {
  const base = await getBase(ctx);
  const st = stateFor(ctx);
  const key = home ?? defaultHome(ctx) ?? '';
  let result = st.byHome.get(key);
  if (!result) {
    result = scoreArchive(base, key || null);
    if (st.byHome.size > 8) st.byHome.clear();
    st.byHome.set(key, result);
  }
  return { result, base, computedAt: st.computedAt ?? ctx.now(), sourceStats: st.sourceStats! };
}
