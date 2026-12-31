/**
 * Epic 24 — reading albums and photos, for the web app and the MCP read
 * tools (list_albums, get_album, get_photo, find_photos).
 */
import {
  albumPhotos,
  findPhotos,
  getEntityRow,
  listAlbumTree,
  photoAlbums,
  readEntity,
  type AlbumTreeRow,
  type FindPhotosFilter,
  type PhotoRow,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { metaOf } from '../routes/person-gallery.js';

type Rec = Record<string, unknown>;

export interface ImageRef {
  attachment_id: string;
  /** Story 26.4 — blob images have no local_path; the web serves them by id. */
  storage?: 'blob' | 'git';
  local_path?: string;
  sha256?: string;
  mime?: string;
  width_px?: number;
  height_px?: number;
}

export interface PhotoSummary {
  id: string;
  title: string | null;
  display_name: string;
  date: string | null;
  front: ImageRef;
  has_back: boolean;
  has_back_text: boolean;
  people_count: number;
}

async function image(ctx: ServerContext, attachmentId: string | null | undefined): Promise<ImageRef | null> {
  if (!attachmentId) return null;
  const m = await metaOf(ctx, attachmentId);
  return {
    attachment_id: attachmentId,
    ...(m?.storage ? { storage: m.storage } : {}),
    ...(m?.local_path ? { local_path: m.local_path } : {}),
    ...(m?.sha256 ? { sha256: m.sha256 } : {}),
    ...(m?.mime ? { mime: m.mime } : {}),
    ...(m?.width_px !== undefined ? { width_px: m.width_px } : {}),
    ...(m?.height_px !== undefined ? { height_px: m.height_px } : {}),
  };
}

const nameOf = (ctx: ServerContext, id: string) => getEntityRow(ctx.index, id)?.display_name ?? null;

async function summarise(ctx: ServerContext, rows: PhotoRow[]): Promise<PhotoSummary[]> {
  return Promise.all(
    rows.map(async (r) => ({
      id: r.photo_id,
      title: r.title,
      display_name: nameOf(ctx, r.photo_id) ?? r.title ?? 'Photo',
      date: r.date_text,
      front: (await image(ctx, r.front_attachment_id)) ?? { attachment_id: r.front_attachment_id },
      has_back: !!r.back_attachment_id,
      has_back_text: r.has_back_text === 1,
      people_count: r.people_count,
    })),
  );
}

export interface AlbumNode extends AlbumTreeRow {
  cover?: ImageRef | null;
  /** Photos in this album and every album inside it (a photo counted once). */
  total_photo_count: number;
}

/** Every album (flat; parent_id makes the tree), with cover image. */
export async function listAlbums(ctx: ServerContext): Promise<{ albums: AlbumNode[] }> {
  const rows = listAlbumTree(ctx.index);
  const kids = new Map<string, string[]>();
  for (const r of rows) if (r.parent_id) kids.set(r.parent_id, [...(kids.get(r.parent_id) ?? []), r.album_id]);
  const own = new Map(rows.map((r) => [r.album_id, albumPhotos(ctx.index, r.album_id).map((p) => p.photo_id)]));
  const byId = new Map(rows.map((r) => [r.album_id, r]));
  /** This album and its descendants, depth-first, guarding against cycles. */
  const subtree = (id: string, seen = new Set<string>()): string[] => {
    if (seen.has(id)) return [];
    seen.add(id);
    return [id, ...(kids.get(id) ?? []).flatMap((k) => subtree(k, seen))];
  };
  const covers = new Map<string, string | null>();
  const totals = new Map<string, number>();
  for (const r of rows) {
    const tree = subtree(r.album_id);
    totals.set(r.album_id, new Set(tree.flatMap((a) => own.get(a) ?? [])).size);
    // Own cover, else own first photo, else the first sub-album that has one.
    let cover: string | null = r.cover_photo_id ?? own.get(r.album_id)?.[0] ?? null;
    for (const a of tree.slice(1)) {
      if (cover) break;
      cover = byId.get(a)?.cover_photo_id ?? own.get(a)?.[0] ?? null;
    }
    covers.set(r.album_id, cover);
  }
  const albums = await Promise.all(
    rows.map(async (r) => {
      const coverId = covers.get(r.album_id);
      const front = coverId ? ctx.index.db.prepare('SELECT front_attachment_id FROM photos WHERE photo_id = ?').get(coverId) as { front_attachment_id: string } | undefined : undefined;
      return { ...r, total_photo_count: totals.get(r.album_id) ?? r.photo_count, cover: front ? await image(ctx, front.front_attachment_id) : null };
    }),
  );
  return { albums };
}

export async function getAlbum(ctx: ServerContext, albumId: string) {
  let e;
  try {
    e = await readEntity(ctx.dataRepoRoot, 'album', albumId);
  } catch {
    return null;
  }
  const fm = e.frontmatter as unknown as Rec;
  const tree = listAlbumTree(ctx.index);
  const byId = new Map(tree.map((a) => [a.album_id, a]));
  const breadcrumb: Array<{ id: string; title: string }> = [];
  let cur = typeof fm.parent_id === 'string' ? fm.parent_id : null;
  for (let guard = 0; cur && guard < 100; guard++) {
    const a = byId.get(cur);
    if (!a) break;
    breadcrumb.unshift({ id: a.album_id, title: a.title });
    cur = a.parent_id;
  }
  const { albums } = await listAlbums(ctx);
  return {
    album: {
      id: albumId,
      title: String(fm.title ?? ''),
      kind: (fm.kind as string) ?? 'family-history',
      description: e.body.trim(),
      parent_id: (fm.parent_id as string) ?? null,
      cover_photo_id: (fm.cover_photo_id as string) ?? null,
      date_range: (fm.date_range as string) ?? null,
      original_artifact_id: (fm.original_artifact_id as string) ?? null,
      updated: (fm.updated as string) ?? null,
    },
    breadcrumb,
    children: albums.filter((a) => a.parent_id === albumId),
    photos: await summarise(ctx, albumPhotos(ctx.index, albumId)),
  };
}

const FACT_LABEL: Record<string, string> = {
  birth: 'Birth', baptism: 'Baptism', christening: 'Christening', marriage: 'Marriage', engagement: 'Engagement', divorce: 'Divorce',
  death: 'Death', burial: 'Burial', funeral: 'Funeral', residence: 'Residence', occupation: 'Occupation', immigration: 'Immigration',
  emigration: 'Emigration', military: 'Military', education: 'Education', confirmation: 'Confirmation', customevent: 'Event',
};
const titleCase = (s: string) => FACT_LABEL[s] ?? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
function factDate(value: unknown): string | null {
  if (typeof value === 'string') return /\d/.test(value) ? value : null;
  if (value && typeof value === 'object') {
    const v = value as Rec;
    if (typeof v.date === 'string') return v.date;
    if (typeof v.value === 'string') return v.value;
  }
  return null;
}

export interface FactOption {
  ref: string;
  label: string;
  person_id: string;
  person_name: string | null;
  fact: string;
}

/** A person's facts as event options ("Marriage · 22 Jul 1841"). */
async function factOptions(ctx: ServerContext, personId: string): Promise<FactOption[]> {
  try {
    const fm = (await readEntity(ctx.dataRepoRoot, 'person', personId)).frontmatter as unknown as Rec;
    const cs = Array.isArray(fm.conclusions) ? (fm.conclusions as Rec[]) : [];
    const name = (fm.display_name as string) ?? null;
    return cs
      .filter((c) => typeof c.id === 'string' && typeof c.fact === 'string' && c.fact !== 'name' && c.fact !== 'sex')
      .map((c) => {
        const v = (c.value ?? {}) as Rec;
        const title = typeof v.title === 'string' ? v.title : null;
        const d = factDate(c.value);
        const spouse = typeof v.spouse === 'string' ? ` with ${v.spouse}` : '';
        return {
          ref: `${personId}#${c.id as string}`,
          label: `${title ?? titleCase(c.fact as string)}${spouse}${d ? ` · ${d}` : ''}`,
          person_id: personId,
          person_name: name,
          fact: c.fact as string,
        };
      });
  } catch {
    return [];
  }
}

async function eventLabel(ctx: ServerContext, ref: string): Promise<{ ref: string; label: string; person_id?: string; person_name?: string | null }> {
  if (ref.startsWith('E-')) return { ref, label: nameOf(ctx, ref) ?? ref };
  const [pid] = ref.split('#') as [string];
  const opt = (await factOptions(ctx, pid)).find((o) => o.ref === ref);
  return opt ? { ref, label: opt.label, person_id: pid, person_name: opt.person_name } : { ref, label: `${ref} (missing)`, person_id: pid, person_name: nameOf(ctx, pid) };
}

/** One photo with everything the viewer shows. */
export async function getPhoto(ctx: ServerContext, photoId: string) {
  let e;
  try {
    e = await readEntity(ctx.dataRepoRoot, 'photo', photoId);
  } catch {
    return null;
  }
  const fm = e.frontmatter as unknown as Rec;
  const people = (Array.isArray(fm.people) ? (fm.people as Rec[]) : []).map((p) => ({
    id: p.id as string,
    ...(typeof p.person_id === 'string' ? { person_id: p.person_id, person_name: nameOf(ctx, p.person_id) } : {}),
    ...(typeof p.label === 'string' ? { label: p.label } : {}),
    ...(p.region ? { region: p.region as { x: number; y: number; w: number; h: number } } : {}),
  }));
  const events = await Promise.all((Array.isArray(fm.events) ? (fm.events as string[]) : []).map((r) => eventLabel(ctx, r)));
  const taggedPersons = [...new Set(people.flatMap((p) => (p.person_id ? [p.person_id] : [])))];
  const event_options = (await Promise.all(taggedPersons.map((pid) => factOptions(ctx, pid)))).flat();
  const front = fm.front as Rec | undefined;
  const back = fm.back as Rec | undefined;
  return {
    photo: {
      id: photoId,
      title: (fm.title as string) ?? null,
      display_name: nameOf(ctx, photoId) ?? 'Photo',
      date: (fm.date as string) ?? null,
      place_ref: (fm.place_ref as string) ?? null,
      place_name: typeof fm.place_ref === 'string' ? nameOf(ctx, fm.place_ref) : null,
      place_text: (fm.place_text as string) ?? null,
      front: await image(ctx, front?.attachment_id as string),
      back: await image(ctx, back?.attachment_id as string | undefined),
      back_text: (fm.back_text as { text: string; language?: string; translation?: string }) ?? null,
      people,
      events,
      notes: e.body.trim(),
      original_artifact_id: (fm.original_artifact_id as string) ?? null,
      tags: Array.isArray(fm.tags) ? (fm.tags as string[]) : [],
      created_by: fm.created_by ?? null,
      updated: (fm.updated as string) ?? null,
    },
    albums: photoAlbums(ctx.index, photoId),
    event_options,
  };
}

export async function searchPhotos(ctx: ServerContext, filter: FindPhotosFilter) {
  const { rows, total } = findPhotos(ctx.index, filter);
  return { total, rows: await summarise(ctx, rows) };
}

/** Albums redesign — one photo in the library: what the Albums page filters and lays out by. */
export interface LibraryPhoto extends PhotoSummary {
  /** First four-digit year in the photo's date, or null when it has none. */
  year: number | null;
  /** Tagged people that are linked to a person record. */
  people: Array<{ person_id: string; name: string | null }>;
  place: { place_ref: string; name: string | null } | null;
}

/** First plausible year (1000–2999) in a free-text date such as "abt 12 May 1921" or "1920s". */
export function yearOf(date: string | null | undefined): number | null {
  const m = date ? /(?:^|\D)(1\d{3}|2\d{3})(?!\d)/.exec(date) : null;
  return m ? Number(m[1]) : null;
}

/**
 * Every photo with its year, people and place, plus each album's photo ids in
 * album order. The Albums page filters and counts on this (period, people,
 * place, needs work) without a request per filter.
 */
export async function photoLibrary(ctx: ServerContext): Promise<{ photos: LibraryPhoto[]; album_items: Record<string, string[]> }> {
  const rows = ctx.index.db.prepare('SELECT * FROM photos ORDER BY COALESCE(date_text, \'\'), photo_id').all() as PhotoRow[];
  const summaries = await summarise(ctx, rows);
  const names = new Map<string, string | null>();
  const name = (id: string) => {
    if (!names.has(id)) names.set(id, nameOf(ctx, id));
    return names.get(id)!;
  };
  const people = new Map<string, Array<{ person_id: string; name: string | null }>>();
  const tagged = ctx.index.db.prepare('SELECT photo_id, person_id FROM photo_people WHERE person_id IS NOT NULL ORDER BY photo_id, face_id').all() as Array<{ photo_id: string; person_id: string }>;
  for (const t of tagged) {
    const list = people.get(t.photo_id) ?? [];
    if (!list.some((p) => p.person_id === t.person_id)) list.push({ person_id: t.person_id, name: name(t.person_id) });
    people.set(t.photo_id, list);
  }
  const album_items: Record<string, string[]> = {};
  const items = ctx.index.db.prepare('SELECT album_id, photo_id FROM album_items ORDER BY album_id, position').all() as Array<{ album_id: string; photo_id: string }>;
  for (const i of items) (album_items[i.album_id] ??= []).push(i.photo_id);
  return {
    photos: summaries.map((s, k) => {
      const r = rows[k]!;
      return {
        ...s,
        year: yearOf(r.date_text),
        people: people.get(r.photo_id) ?? [],
        place: r.place_ref ? { place_ref: r.place_ref, name: name(r.place_ref) } : null,
      };
    }),
    album_items,
  };
}
