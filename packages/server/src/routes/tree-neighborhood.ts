/**
 * Story 18.2 — `POST /api/tree_neighborhood`
 *
 * The tree explorer's only graph query (TREE_VIEW_V4_SPEC §8): for a set of
 * person ids (what is on screen, plus the people in saved views), return the
 * explorer's {people, unions, links} model covering those people and one step
 * out, so the client can lay out the view and count hidden relatives on each
 * reveal handle.
 *
 * Request:  { ids: string[] }            1..MAX_IDS Person ids
 * Response: { people, unions, links, complete, missing }
 *   complete: requested ids whose relatives are fully described (their own
 *             file and their relatives' files were loaded)
 *   missing:  requested ids with no Person file (deleted since a view was saved)
 *
 * Files loaded: the requested people (S); their direct parents, children and
 * partners (N1); and the files that decide sibling and co-parent membership
 * (N2: the other children of S's parents, the other parents of S's children).
 *
 * HTTP-only, read-only, not an MCP tool.
 */
import { readFile } from 'node:fs/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getEntityRow, parseFrontmatter, readEntity, statEntity } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, isProblemDetails, problem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { deriveGraph, directNeighbours, portraitCandidates, type PersonFm, type TreeGraphOut } from '../tree/derive.js';

export const TREE_NEIGHBORHOOD_MAX_IDS = 2000;
const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const READ_CONCURRENCY = 32;

/* ------------------------------------------------------------
   Person-file cache, keyed by mtime. Reveal clicks re-request mostly the
   same people; re-parsing YAML for each is the dominant cost.
   ------------------------------------------------------------ */
interface CacheEntry {
  file: string;
  mtimeMs: number;
  size: number;
  fm: PersonFm;
}
const caches = new WeakMap<ServerContext, Map<string, CacheEntry>>();
function cacheFor(ctx: ServerContext): Map<string, CacheEntry> {
  let c = caches.get(ctx);
  if (!c) caches.set(ctx, (c = new Map()));
  return c;
}

export async function loadPerson(ctx: ServerContext, id: string): Promise<PersonFm | null> {
  const cache = cacheFor(ctx);
  // Story 26.6: wherever the file is (either folder layout); ENOENT → null.
  const found = await statEntity(ctx.dataRepoRoot, 'person', id);
  if (!found) {
    cache.delete(id);
    return null;
  }
  const { path: file, stats: st } = found;
  const hit = cache.get(id);
  if (hit && hit.file === file && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.fm;
  const parsed = parseFrontmatter(await readFile(file, 'utf8'));
  const fm = { ...(parsed.frontmatter as Record<string, unknown>), id } as PersonFm;
  cache.set(id, { file, mtimeMs: st.mtimeMs, size: st.size, fm });
  return fm;
}

async function loadAll(
  ctx: ServerContext,
  ids: Iterable<string>,
  into: Map<string, PersonFm>,
  log: FastifyRequest['log'],
): Promise<void> {
  const todo = [...new Set(ids)].filter((id) => !into.has(id) && PERSON_ID_PATTERN.test(id));
  for (let i = 0; i < todo.length; i += READ_CONCURRENCY) {
    await Promise.all(
      todo.slice(i, i + READ_CONCURRENCY).map(async (id) => {
        try {
          const fm = await loadPerson(ctx, id);
          if (fm) into.set(id, fm);
        } catch (err) {
          // A corrupt neighbour must not take the whole view down.
          log.warn({ msg: 'tree_neighborhood_skipped_person', person_id: id, err }, 'tree_neighborhood: skipped unreadable person');
        }
      }),
    );
  }
}

/**
 * Attachment id -> its image (null when not an image or unreadable): the
 * repo path for git records, none for blob records (Story 26.4: those are
 * served by id). Attachments are immutable after upload, so the answer can be kept.
 */
const attachmentImage = new Map<string, { path?: string } | null>();

async function imageOf(ctx: ServerContext, attachmentId: string): Promise<{ path?: string } | null> {
  if (attachmentImage.has(attachmentId)) return attachmentImage.get(attachmentId)!;
  let image: { path?: string } | null = null;
  try {
    const fm = (await readEntity(ctx.dataRepoRoot, 'attachment', attachmentId)).frontmatter as {
      kind?: unknown;
      local_path?: unknown;
      storage?: unknown;
    };
    if (fm.kind === 'img') {
      if (fm.storage === 'blob') image = {};
      else if (typeof fm.local_path === 'string') image = { path: fm.local_path };
    }
  } catch {
    image = null;
  }
  attachmentImage.set(attachmentId, image);
  return image;
}

/** Person id -> profile photo (repo path and/or Attachment id), for the people in the view. */
async function resolvePortraits(ctx: ServerContext, files: Map<string, PersonFm>): Promise<Map<string, { path?: string; attachmentId?: string }>> {
  const out = new Map<string, { path?: string; attachmentId?: string }>();
  await Promise.all(
    [...files.values()].map(async (fm) => {
      const { legacyPath, attachmentIds } = portraitCandidates(fm);
      if (legacyPath) {
        out.set(fm.id, { path: legacyPath });
        return;
      }
      for (const id of attachmentIds) {
        const img = await imageOf(ctx, id);
        if (img) {
          out.set(fm.id, { ...(img.path ? { path: img.path } : {}), attachmentId: id });
          return;
        }
      }
    }),
  );
  return out;
}

export async function buildNeighborhood(
  ctx: ServerContext,
  ids: string[],
  log: FastifyRequest['log'],
): Promise<TreeGraphOut & { complete: string[]; missing: string[] }> {
  const files = new Map<string, PersonFm>();
  await loadAll(ctx, ids, files, log);
  const S = ids.filter((id) => files.has(id));
  const missing = ids.filter((id) => !files.has(id));

  // N1 — direct neighbours by S's own edges.
  const n1 = new Set<string>();
  for (const s of S) {
    const n = directNeighbours(files.get(s)!);
    [...n.parents, ...n.children, ...n.partners].forEach((q) => n1.add(q));
  }
  await loadAll(ctx, n1, files, log);

  // Parents / children of each s, merging both directions now that N1 is loaded.
  const sSet = new Set(S);
  const parentsOf = new Map<string, Set<string>>();
  const childrenOf = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => {
    let set = m.get(k);
    if (!set) m.set(k, (set = new Set()));
    set.add(v);
  };
  for (const [id, fm] of files) {
    const n = directNeighbours(fm);
    if (sSet.has(id)) {
      n.parents.forEach((p) => add(parentsOf, id, p));
      n.children.forEach((c) => add(childrenOf, id, c));
    }
    n.parents.forEach((p) => sSet.has(p) && add(childrenOf, p, id));
    n.children.forEach((c) => sSet.has(c) && add(parentsOf, c, id));
  }

  // N2 — siblings (other children of S's parents) and co-parents (other
  // parents of S's children): they decide which parent set each child is in.
  const n2 = new Set<string>();
  for (const s of S) {
    for (const p of parentsOf.get(s) ?? []) {
      const fm = files.get(p);
      if (fm) directNeighbours(fm).children.forEach((c) => n2.add(c));
    }
    for (const c of childrenOf.get(s) ?? []) {
      const fm = files.get(c);
      if (fm) directNeighbours(fm).parents.forEach((p) => n2.add(p));
    }
  }
  await loadAll(ctx, n2, files, log);

  const hintCounts = new Map<string, number>();
  for (const row of ctx.index.db
    .prepare<[], { target_entity: string; n: number }>(
      "SELECT target_entity, COUNT(*) AS n FROM staged_writes WHERE status = 'proposed' AND target_entity IS NOT NULL GROUP BY target_entity",
    )
    .all()) {
    hintCounts.set(row.target_entity, row.n);
  }
  const portraits = await resolvePortraits(ctx, files);
  const placeNames = new Map<string, string | undefined>();
  const graph = deriveGraph(files, {
    portrait: (id) => portraits.get(id)?.path,
    portraitAttachment: (id) => portraits.get(id)?.attachmentId,
    placeName: (id) => {
      if (!placeNames.has(id)) placeNames.set(id, getEntityRow(ctx.index, id)?.display_name ?? undefined);
      return placeNames.get(id);
    },
    hints: (id) => hintCounts.get(id) ?? 0,
    currentYear: new Date(ctx.now()).getUTCFullYear(),
  });
  return { ...graph, complete: S, missing };
}

export function parseTreeNeighborhoodBody(body: unknown, requestId: string) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return validationProblem(requestId, 'tree_neighborhood: body must be an object { ids: string[] }');
  }
  const v = body as Record<string, unknown>;
  for (const k of Object.keys(v)) {
    if (k !== 'ids') return validationProblem(requestId, `tree_neighborhood: unknown field '${k}' (allowed: ids)`);
  }
  if (!Array.isArray(v.ids) || v.ids.length === 0) {
    return validationProblem(requestId, 'tree_neighborhood: ids must be a non-empty array of Person ids');
  }
  if (v.ids.length > TREE_NEIGHBORHOOD_MAX_IDS) {
    return validationProblem(requestId, `tree_neighborhood: at most ${TREE_NEIGHBORHOOD_MAX_IDS} ids per request`);
  }
  for (const [i, id] of v.ids.entries()) {
    if (typeof id !== 'string' || !PERSON_ID_PATTERN.test(id)) {
      return validationProblem(requestId, `tree_neighborhood: ids[${i}] must match /^P-[0-9A-HJKMNP-TV-Z]{26}$/`);
    }
  }
  return { ids: [...new Set(v.ids as string[])] };
}

export function registerTreeNeighborhoodRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post('/api/tree_neighborhood', async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = parseTreeNeighborhoodBody(request.body, request.requestId);
    if (isProblemDetails(parsed)) {
      sendProblem(reply, parsed);
      return;
    }
    const start = performance.now();
    try {
      const out = await buildNeighborhood(ctx, parsed.ids, request.log);
      request.log.info(
        {
          msg: 'tree_neighborhood',
          request_id: request.requestId,
          requested: parsed.ids.length,
          people: out.people.length,
          unions: out.unions.length,
          links: out.links.length,
          missing: out.missing.length,
          duration_ms: Math.round(performance.now() - start),
        },
        'tree_neighborhood',
      );
      return out;
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'internal error';
      request.log.error({ msg: 'tree_neighborhood_failed', request_id: request.requestId, err }, 'tree_neighborhood_failed');
      sendProblem(
        reply,
        problem({
          type: ERROR_TYPES.internal,
          title: 'Internal server error',
          status: 500,
          detail: `tree_neighborhood: ${raw.split(ctx.dataRepoRoot).join('<data-repo>')}`,
          requestId: request.requestId,
        }),
      );
      return;
    }
  });
}
