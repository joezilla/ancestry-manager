/**
 * Story 21.6 — `GET /api/person_gallery?id=P-…`: everything a person's
 * Gallery tab shows, in one response (Ancestry-style media view).
 *
 *   items         the person's own media (attachments[]) merged with media
 *                 linked to their facts (conclusions[].attachment_ids),
 *                 de-duplicated; each lists the facts that use it
 *   from_sources  image/document attachments of the Sources that back them
 *                 (cited by their facts, or whose evidence names them),
 *                 grouped by source — the same sources as the Evidence tab
 *   legacy_portrait  a portrait set by file name with no Attachment record
 *
 * HTTP-only and read-only. Attachment records are immutable after upload,
 * so their metadata is cached by id.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getBacklinksWithDisplayNames, readEntity } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, problem, validationProblem, type ProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

const PERSON_ID = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const MAX_SOURCES = 40;

export interface GalleryFactRef {
  conclusion_id: string;
  fact: string;
  title?: string;
  date?: string;
}

export interface GalleryItem {
  attachment_id: string;
  kind: string;
  mime?: string;
  /** Story 26.4 — where the binary lives; blob items have no local_path and are served by id. */
  storage?: 'blob' | 'git';
  local_path?: string;
  /** Story 26.4b — lets the web show "waiting to upload" while the blob is in the outbox. */
  sha256?: string;
  original_filename?: string;
  size_bytes?: number;
  width_px?: number;
  height_px?: number;
  page_count?: number;
  created?: string;
  caption?: string;
  role?: string;
  on_person: boolean;
  is_portrait: boolean;
  facts: GalleryFactRef[];
}

export interface PersonGallery {
  items: GalleryItem[];
  from_sources: Array<{ source_id: string; title: string | null; items: GalleryItem[] }>;
  legacy_portrait?: { local_path: string };
}

export type AttMeta = Omit<GalleryItem, 'attachment_id' | 'caption' | 'role' | 'on_person' | 'is_portrait' | 'facts'>;
const attachmentMeta = new Map<string, AttMeta | null>();

export async function metaOf(ctx: ServerContext, id: string): Promise<AttMeta | null> {
  if (attachmentMeta.has(id)) return attachmentMeta.get(id)!;
  let meta: AttMeta | null = null;
  try {
    const fm = (await readEntity(ctx.dataRepoRoot, 'attachment', id)).frontmatter as Record<string, unknown>;
    const s = (k: string) => (typeof fm[k] === 'string' ? (fm[k] as string) : undefined);
    const n = (k: string) => (typeof fm[k] === 'number' ? (fm[k] as number) : undefined);
    meta = {
      kind: s('kind') ?? 'bin',
      ...(s('mime') ? { mime: s('mime')! } : {}),
      storage: fm['storage'] === 'blob' ? 'blob' : 'git',
      ...(s('local_path') ? { local_path: s('local_path')! } : {}),
      ...(s('sha256') ? { sha256: s('sha256')! } : {}),
      ...(s('original_filename') ? { original_filename: s('original_filename')! } : {}),
      ...(n('size_bytes') !== undefined ? { size_bytes: n('size_bytes')! } : {}),
      ...(n('width_px') !== undefined ? { width_px: n('width_px')! } : {}),
      ...(n('height_px') !== undefined ? { height_px: n('height_px')! } : {}),
      ...(n('page_count') !== undefined ? { page_count: n('page_count')! } : {}),
      ...(s('created') ? { created: s('created')! } : {}),
    };
  } catch {
    meta = null;
  }
  attachmentMeta.set(id, meta);
  return meta;
}

interface AttachmentRef {
  attachment_id?: unknown;
  role?: unknown;
  caption?: unknown;
}

function refsOf(list: unknown): Array<{ id: string; role?: string; caption?: string }> {
  if (!Array.isArray(list)) return [];
  return (list as AttachmentRef[])
    .filter((r) => r && typeof r.attachment_id === 'string')
    .map((r) => ({
      id: r.attachment_id as string,
      ...(typeof r.role === 'string' ? { role: r.role } : {}),
      ...(typeof r.caption === 'string' && r.caption.trim() ? { caption: r.caption } : {}),
    }));
}

function dateOf(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.date === 'string') return v.date;
  if (v.precision === 'between' && typeof v.from === 'string') return `${v.from}–${String(v.to ?? '')}`;
  return typeof v.value === 'string' && typeof v.precision === 'string' ? v.value : undefined;
}

export async function buildPersonGallery(ctx: ServerContext, personId: string): Promise<PersonGallery | null> {
  let fm: Record<string, unknown>;
  try {
    fm = (await readEntity(ctx.dataRepoRoot, 'person', personId)).frontmatter as Record<string, unknown>;
  } catch {
    return null;
  }

  // Own media + fact media, merged by attachment id (person entries first, in their order).
  const order: string[] = [];
  const own = new Map<string, { role?: string; caption?: string }>();
  for (const r of refsOf(fm.attachments)) {
    if (!own.has(r.id)) order.push(r.id);
    own.set(r.id, { ...(r.role ? { role: r.role } : {}), ...(r.caption ? { caption: r.caption } : {}) });
  }
  const factsBy = new Map<string, GalleryFactRef[]>();
  const conclusions = Array.isArray(fm.conclusions) ? (fm.conclusions as Array<Record<string, unknown>>) : [];
  const citedSources = new Set<string>();
  for (const c of conclusions) {
    for (const ref of Array.isArray(c.evidence_refs) ? (c.evidence_refs as unknown[]) : []) {
      if (typeof ref === 'string') citedSources.add(ref.split('#')[0]!);
    }
    if (!Array.isArray(c.attachment_ids)) continue;
    const value = c.value as Record<string, unknown> | undefined;
    const title = value && typeof value === 'object' && typeof value.title === 'string' ? value.title : undefined;
    const date = dateOf(c.value);
    for (const id of c.attachment_ids as unknown[]) {
      if (typeof id !== 'string') continue;
      if (!own.has(id) && !factsBy.has(id)) order.push(id);
      const list = factsBy.get(id) ?? [];
      list.push({
        conclusion_id: String(c.id),
        fact: String(c.fact ?? ''),
        ...(title ? { title } : {}),
        ...(date ? { date } : {}),
      });
      factsBy.set(id, list);
    }
  }

  const legacyName = typeof fm.portrait_attachment_id === 'string' ? fm.portrait_attachment_id : undefined;
  // Story 26.4b review: only the FIRST role-portrait entry is the profile photo
  // (the header and the tree use it), so only it is marked.
  const firstPortrait = Array.isArray(fm.attachments)
    ? (fm.attachments as Array<{ attachment_id?: unknown; role?: unknown }>).find((a) => a.role === 'portrait')?.attachment_id
    : undefined;
  const items: GalleryItem[] = [];
  for (const id of order) {
    const meta = await metaOf(ctx, id);
    if (!meta) continue;
    const mine = own.get(id);
    const isPortrait =
      (legacyName !== undefined && meta.local_path?.endsWith(`/${legacyName}`) === true) ||
      (legacyName === undefined && mine?.role === 'portrait' && id === firstPortrait);
    items.push({
      attachment_id: id,
      ...meta,
      ...(mine?.caption ? { caption: mine.caption } : {}),
      ...(mine?.role ? { role: mine.role } : {}),
      on_person: mine !== undefined,
      is_portrait: isPortrait,
      facts: factsBy.get(id) ?? [],
    });
  }
  // Profile photo first, then newest.
  items.sort((a, b) => Number(b.is_portrait) - Number(a.is_portrait) || (b.created ?? '').localeCompare(a.created ?? ''));

  const hasPortraitItem = items.some((i) => i.is_portrait);
  const legacy_portrait =
    legacyName && !hasPortraitItem && /^[A-Za-z0-9._-]+\.[A-Za-z0-9]+$/.test(legacyName)
      ? { local_path: `attachments/img/${legacyName}` }
      : undefined;

  // Sources that back this person: cited by a fact, or whose evidence names them.
  const sourceIds = new Set(citedSources);
  for (const b of getBacklinksWithDisplayNames(ctx.index, personId)) {
    if (b.linkKind === 'explicit' && b.sourceId.startsWith('S-')) sourceIds.add(b.sourceId);
  }
  const from_sources: PersonGallery['from_sources'] = [];
  for (const sid of [...sourceIds].slice(0, MAX_SOURCES)) {
    let sfm: Record<string, unknown>;
    try {
      sfm = (await readEntity(ctx.dataRepoRoot, 'source', sid)).frontmatter as Record<string, unknown>;
    } catch {
      continue;
    }
    const sItems: GalleryItem[] = [];
    for (const r of refsOf(sfm.attachments)) {
      const meta = await metaOf(ctx, r.id);
      if (!meta || (meta.kind !== 'img' && meta.kind !== 'doc')) continue;
      sItems.push({
        attachment_id: r.id,
        ...meta,
        ...(r.caption ? { caption: r.caption } : {}),
        ...(r.role ? { role: r.role } : {}),
        on_person: false,
        is_portrait: false,
        facts: factsBy.get(r.id) ?? [],
      });
    }
    if (sItems.length > 0) {
      from_sources.push({ source_id: sid, title: typeof sfm.title === 'string' ? sfm.title : null, items: sItems });
    }
  }
  from_sources.sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''));

  return { items, from_sources, ...(legacy_portrait ? { legacy_portrait } : {}) };
}

export function registerPersonGalleryRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/person_gallery', async (request: FastifyRequest<{ Querystring: { id?: string } }>, reply: FastifyReply) => {
    const id = request.query?.id;
    if (typeof id !== 'string' || !PERSON_ID.test(id)) {
      sendProblem(reply, validationProblem(request.requestId, 'person_gallery: id must be a Person ID (P-<ULID>)'));
      return;
    }
    const gallery = await buildPersonGallery(ctx, id);
    if (!gallery) {
      const p: ProblemDetails = problem({
        type: ERROR_TYPES.not_found,
        title: 'Person not found',
        status: 404,
        detail: `person_gallery: ${id} does not exist`,
        requestId: request.requestId,
      });
      sendProblem(reply, p);
      return;
    }
    return gallery;
  });
}
