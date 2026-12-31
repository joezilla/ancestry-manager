import { apiDelete, apiGet, apiPost, type ApiResult } from './client';
import { HUMAN_UI_PROVENANCE_HEADERS, attachmentFileUrl, createAttachmentFieldsFromUpload, uploadAttachment, type UploadAttachmentResponse } from './entities';
import { newRequestId } from './types';

/**
 * Epic 24 — photo albums. Writes from the web app use `direct_execute`, so
 * your own edits apply at once (agents' proposals still go through review).
 */

export type AlbumKind = 'personal' | 'family-history' | 'other';

export interface ImageRef {
  attachment_id: string;
  /** Story 26.4 — `blob` records have no `local_path`. */
  storage?: 'blob' | 'git' | undefined;
  local_path?: string;
  /** Story 26.4b — for the "waiting to upload" badge. */
  sha256?: string | undefined;
  mime?: string;
  width_px?: number;
  height_px?: number;
}

/**
 * Story 26.4b — the bytes URL of an album/photo image, by id (blob records
 * have no local_path). Null when there is no image or its record could not be
 * read (the server then sends the id alone, without `storage`).
 */
export function imageRefUrl(ref: ImageRef | null | undefined): string | null {
  if (!ref?.attachment_id || (ref.storage === undefined && !ref.local_path)) return null;
  return attachmentFileUrl({ attachment_id: ref.attachment_id });
}

export interface AlbumNode {
  album_id: string;
  parent_id: string | null;
  title: string;
  cover_photo_id: string | null;
  kind: AlbumKind | null;
  photo_count: number;
  /** Including the albums inside it. */
  total_photo_count?: number;
  cover?: ImageRef | null;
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

/** Albums redesign — a photo in the whole library, with what the Albums page filters by. */
export interface LibraryPhoto extends PhotoSummary {
  year: number | null;
  people: Array<{ person_id: string; name: string | null }>;
  place: { place_ref: string; name: string | null } | null;
}

export interface PhotoLibrary {
  photos: LibraryPhoto[];
  /** Each album's photo ids, in album order. */
  album_items: Record<string, string[]>;
}

export interface AlbumDetail {
  album: {
    id: string;
    title: string;
    kind: AlbumKind;
    description: string;
    parent_id: string | null;
    cover_photo_id: string | null;
    date_range: string | null;
    original_artifact_id: string | null;
    updated: string | null;
  };
  breadcrumb: Array<{ id: string; title: string }>;
  children: AlbumNode[];
  photos: PhotoSummary[];
}

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PhotoPerson {
  id: string;
  person_id?: string;
  person_name?: string | null;
  label?: string;
  region?: Region;
}

export interface EventOption {
  ref: string;
  label: string;
  person_id: string;
  person_name: string | null;
  fact: string;
}

export interface BackText {
  text: string;
  language?: string;
  translation?: string;
}

export interface PhotoDetail {
  photo: {
    id: string;
    title: string | null;
    display_name: string;
    date: string | null;
    place_ref: string | null;
    place_name: string | null;
    place_text: string | null;
    front: ImageRef | null;
    back: ImageRef | null;
    back_text: BackText | null;
    people: PhotoPerson[];
    events: Array<{ ref: string; label: string; person_id?: string; person_name?: string | null }>;
    notes: string;
    original_artifact_id: string | null;
    tags: string[];
    updated: string | null;
  };
  albums: Array<{ album_id: string; title: string }>;
  event_options: EventOption[];
}

type Opts = { signal?: AbortSignal };

export const listAlbums = (opts?: Opts): Promise<ApiResult<{ albums: AlbumNode[] }>> => apiGet('/api/albums', opts);
export const getAlbum = (id: string, opts?: Opts): Promise<ApiResult<AlbumDetail>> => apiGet(`/api/albums/${encodeURIComponent(id)}`, opts);
export const getPhotoLibrary = (opts?: Opts): Promise<ApiResult<PhotoLibrary>> => apiGet('/api/photos/library', opts);
export const getPhoto = (id: string, opts?: Opts): Promise<ApiResult<PhotoDetail>> => apiGet(`/api/photos/${encodeURIComponent(id)}`, opts);

export function findPhotos(
  filter: { person_id?: string; place_ref?: string; event?: string; album_id?: string; untagged?: boolean; back_untranscribed?: boolean; limit?: number },
  opts?: Opts,
): Promise<ApiResult<{ total: number; rows: PhotoSummary[] }>> {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) if (v !== undefined && v !== false) p.set(k, String(v));
  return apiGet(`/api/photos?${p.toString()}`, opts);
}

export interface DirectResult {
  status: 'applied';
  album_id?: string;
  photo_id?: string;
  face_ids?: string[];
}

function direct<T extends object>(op: string, body: T): Promise<ApiResult<DirectResult>> {
  return apiPost(`/api/${op}`, { ...body, direct_execute: true }, { headers: HUMAN_UI_PROVENANCE_HEADERS, request_id: newRequestId() });
}

export const createAlbum = (a: { title: string; parent_id?: string; kind?: AlbumKind; description?: string; date_range?: string }) => direct('create_album', a);
export const updateAlbum = (a: {
  album_id: string;
  title?: string;
  parent_id?: string | null;
  kind?: AlbumKind;
  description?: string;
  date_range?: string | null;
  cover_photo_id?: string | null;
}) => direct('update_album', a);
export const updateAlbumItems = (a: { album_id: string; add?: string[]; position?: number; remove?: string[]; order?: string[] }) =>
  direct('update_album_items', a);

export interface PhotoPatch {
  photo_id: string;
  title?: string | null;
  date?: string | null;
  place_ref?: string | null;
  place_text?: string | null;
  notes?: string;
  events?: string[];
  back_text?: BackText | null;
  back_attachment_id?: string | null;
  tags?: string[];
  people_add?: Array<{ person_id?: string; label?: string; region?: Region }>;
  people_update?: Array<{ id: string; person_id?: string | null; label?: string | null; region?: Region | null }>;
  people_remove?: string[];
}
export const updatePhoto = (patch: PhotoPatch) => direct('update_photo', patch);

/** Upload one image and register it as an Attachment at once (your own upload). */
export async function uploadImage(file: File, signal?: AbortSignal): Promise<UploadAttachmentResponse> {
  const up = (await uploadAttachment(file, undefined, undefined, signal)).data;
  // Story 26.4b — `storage: 'blob'` for a blob upload; the same request as before otherwise.
  await direct('create_attachment', { ...createAttachmentFieldsFromUpload(up), original_filename: up.original_filename });
  return up;
}

/** Upload a file and make it a photo in an album. */
export async function uploadPhoto(file: File, albumId: string, extra: { date?: string } = {}): Promise<string> {
  const up = await uploadImage(file);
  const res = await direct('create_photo', {
    front_attachment_id: up.attachment_id,
    album_ids: [albumId],
    title: file.name.replace(/\.[a-z0-9]+$/i, ''),
    ...(extra.date ? { date: extra.date } : {}),
  });
  return res.data.photo_id!;
}

/** Upload the back of a print and attach it to the photo. */
export async function uploadBack(file: File, photoId: string): Promise<void> {
  const up = await uploadImage(file);
  await updatePhoto({ photo_id: photoId, back_attachment_id: up.attachment_id });
}

export const photoKeys = {
  albums: ['albums'] as const,
  album: (id: string) => ['albums', id] as const,
  /** Under 'albums' so every album or photo change refreshes it. */
  library: ['albums', '_library'] as const,
  photo: (id: string) => ['photos', id] as const,
  find: (f: object) => ['photos', 'find', f] as const,
};

/** Delete a photo: it leaves every album; its image files stay. Your own action. */
export const deletePhoto = (photoId: string) => apiDelete<{ deleted: string }>(`/api/photos/${encodeURIComponent(photoId)}`);
/** Delete an album: sub-albums move up; photos move to the parent album, or with 'delete' the ones in no other album go too. */
export const deleteAlbum = (albumId: string, photos: 'keep' | 'delete') =>
  apiDelete<{ deleted: string; deleted_photos?: string[] }>(`/api/albums/${encodeURIComponent(albumId)}?photos=${photos}`);
