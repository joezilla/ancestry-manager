/**
 * Deleting photos, albums and collections: the user's own action in the web
 * app (never over MCP). Each is one transaction and one git commit, so git
 * history can bring anything back.
 *
 *   delete_photo       the photo record; it leaves every album (and stops
 *                      being a cover). Its image files (attachments) stay.
 *   delete_album       sub-albums move up to its parent; its photos move to
 *                      the parent album, or with photos: 'delete' the ones in
 *                      no other album are deleted too.
 *   delete_collection  sub-collections move up to its parent; the sources in
 *                      it are never touched.
 */
import { getEntityRow, readEntity, withTransaction, type TransactionContext } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, notFoundProblem, problem, type ProblemDetails } from '../problem-details.js';
import { actingHumanProvenance, actingIdentityOpt } from '../auth/acting.js';

type Rec = Record<string, unknown>;
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export interface DeleteResult {
  deleted: string;
  /** Other records changed on the way (albums a photo left, children moved up, photos deleted). */
  updated: string[];
  deleted_photos?: string[];
  commit_sha: string | null;
}

async function run(
  ctx: ServerContext,
  requestId: string,
  operation: string,
  target: string,
  fn: (tx: TransactionContext, updated: string[]) => Promise<void>,
): Promise<{ updated: string[]; commit_sha: string | null } | ProblemDetails> {
  const updated: string[] = [];
  const result = await withTransaction(
    {
      dataRepoRoot: ctx.dataRepoRoot,
      index: ctx.index,
      validator: ctx.validator,
      ...actingIdentityOpt(ctx),
      meta: { operation, summary: target, requestId, provenance: actingHumanProvenance(), reasoning: operation.replace('_', ' ') },
      now: ctx.now,
    },
    (tx) => fn(tx, updated),
  );
  if (!result.ok) {
    ctx.logger.warn({ msg: `${operation}_failed`, request_id: requestId }, `${operation}_failed`);
    return problem({ type: ERROR_TYPES.internal, title: 'Could not delete', status: 500, detail: `${operation}: ${result.errors?.[0]?.message ?? 'unknown error'}`, requestId });
  }
  return { updated, commit_sha: result.commitSha ?? null };
}

const touch = (fm: Rec, now: string): Rec => ({ ...fm, updated: now, updated_by: actingHumanProvenance() });

/** Every album row (id, parent, items). */
function albumRows(ctx: ServerContext): Array<{ album_id: string; parent_id: string | null }> {
  return ctx.index.db.prepare('SELECT album_id, parent_id FROM album_tree').all() as Array<{ album_id: string; parent_id: string | null }>;
}

/** Take photos out of the albums that hold them (and clear covers), except `skip`. */
async function removeFromAlbums(ctx: ServerContext, tx: TransactionContext, photos: Set<string>, skip: Set<string>, updated: string[]): Promise<void> {
  if (!photos.size) return;
  const marks = [...photos].map(() => '?').join(',');
  const albums = (ctx.index.db.prepare(`SELECT DISTINCT album_id FROM album_items WHERE photo_id IN (${marks})`).all(...photos) as Array<{ album_id: string }>).map((r) => r.album_id);
  const covers = (ctx.index.db.prepare(`SELECT album_id FROM album_tree WHERE cover_photo_id IN (${marks})`).all(...photos) as Array<{ album_id: string }>).map((r) => r.album_id);
  for (const a of new Set([...albums, ...covers])) {
    if (skip.has(a)) continue;
    const e = await readEntity(ctx.dataRepoRoot, 'album', a);
    const fm = touch(e.frontmatter as Rec, ctx.now());
    fm.items = strList(fm.items).filter((p) => !photos.has(p));
    if (typeof fm.cover_photo_id === 'string' && photos.has(fm.cover_photo_id)) delete fm.cover_photo_id;
    tx.writeEntity('album', { frontmatter: fm as never, body: e.body });
    updated.push(a);
  }
}

export async function executeDeletePhoto(ctx: ServerContext, requestId: string, photoId: string): Promise<DeleteResult | ProblemDetails> {
  if (getEntityRow(ctx.index, photoId)?.type !== 'photo') return notFoundProblem(requestId, `delete_photo: no photo ${photoId}`);
  const r = await run(ctx, requestId, 'delete_photo', photoId, async (tx, updated) => {
    await removeFromAlbums(ctx, tx, new Set([photoId]), new Set(), updated);
    tx.deleteEntity('photo', photoId);
  });
  return 'updated' in r ? { deleted: photoId, ...r } : r;
}

export async function executeDeleteAlbum(ctx: ServerContext, requestId: string, albumId: string, opts: { photos: 'keep' | 'delete' }): Promise<DeleteResult | ProblemDetails> {
  if (getEntityRow(ctx.index, albumId)?.type !== 'album') return notFoundProblem(requestId, `delete_album: no album ${albumId}`);
  const deletedPhotos: string[] = [];
  const r = await run(ctx, requestId, 'delete_album', albumId, async (tx, updated) => {
    const album = await readEntity(ctx.dataRepoRoot, 'album', albumId);
    const afm = album.frontmatter as Rec;
    const parent = typeof afm.parent_id === 'string' ? afm.parent_id : null;
    const items = strList(afm.items);
    // Photos held by another album too stay where they are elsewhere.
    const elsewhere = new Set(
      items.length
        ? (ctx.index.db
            .prepare(`SELECT DISTINCT photo_id FROM album_items WHERE album_id <> ? AND photo_id IN (${items.map(() => '?').join(',')})`)
            .all(albumId, ...items) as Array<{ photo_id: string }>).map((x) => x.photo_id)
        : [],
    );
    const onlyHere = items.filter((p) => !elsewhere.has(p));
    // Sub-albums move up.
    for (const child of albumRows(ctx).filter((a) => a.parent_id === albumId)) {
      const e = await readEntity(ctx.dataRepoRoot, 'album', child.album_id);
      const fm = touch(e.frontmatter as Rec, ctx.now());
      if (parent) fm.parent_id = parent;
      else delete fm.parent_id;
      tx.writeEntity('album', { frontmatter: fm as never, body: e.body });
      updated.push(child.album_id);
    }
    if (opts.photos === 'delete' && onlyHere.length) {
      const doomed = new Set(onlyHere);
      await removeFromAlbums(ctx, tx, doomed, new Set([albumId]), updated);
      for (const p of onlyHere) {
        tx.deleteEntity('photo', p);
        deletedPhotos.push(p);
      }
    } else if (parent && onlyHere.length) {
      // Keep the photos: they move to the parent album (at the end).
      const e = await readEntity(ctx.dataRepoRoot, 'album', parent);
      const fm = touch(e.frontmatter as Rec, ctx.now());
      const cur = strList(fm.items);
      fm.items = [...cur, ...onlyHere.filter((p) => !cur.includes(p))];
      tx.writeEntity('album', { frontmatter: fm as never, body: e.body });
      if (!updated.includes(parent)) updated.push(parent);
    }
    tx.deleteEntity('album', albumId);
  });
  return 'updated' in r ? { deleted: albumId, ...r, deleted_photos: deletedPhotos } : r;
}

export async function executeDeleteCollection(ctx: ServerContext, requestId: string, collectionId: string): Promise<DeleteResult | ProblemDetails> {
  if (getEntityRow(ctx.index, collectionId)?.type !== 'collection') return notFoundProblem(requestId, `delete_collection: no collection ${collectionId}`);
  const r = await run(ctx, requestId, 'delete_collection', collectionId, async (tx, updated) => {
    const c = await readEntity(ctx.dataRepoRoot, 'collection', collectionId);
    const parent = typeof (c.frontmatter as Rec).parent_id === 'string' ? ((c.frontmatter as Rec).parent_id as string) : null;
    const children = (ctx.index.db.prepare('SELECT collection_id FROM collection_tree WHERE parent_id = ?').all(collectionId) as Array<{ collection_id: string }>).map((x) => x.collection_id);
    for (const child of children) {
      const e = await readEntity(ctx.dataRepoRoot, 'collection', child);
      const fm = touch(e.frontmatter as Rec, ctx.now());
      if (parent) fm.parent_id = parent;
      else delete fm.parent_id;
      tx.writeEntity('collection', { frontmatter: fm as never, body: e.body });
      updated.push(child);
    }
    tx.deleteEntity('collection', collectionId);
  });
  return 'updated' in r ? { deleted: collectionId, ...r } : r;
}
