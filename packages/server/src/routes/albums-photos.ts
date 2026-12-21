/**
 * Epic 24 — reading albums and photos over HTTP. Writes go through the
 * registry routes (create_album, update_album, update_album_items,
 * create_photo, update_photo), which the web app calls with direct_execute.
 *
 *   GET /api/albums               every album (flat; parent_id → tree), with covers
 *   GET /api/albums/:id           album, breadcrumb, sub-albums, photos in order
 *   GET /api/photos/:id           one photo: images, people, events, back, notes, albums
 *   GET /api/photos?person_id=…   find photos (person, place, event, album, untagged, back_untranscribed)
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerContext } from '../context.js';
import { notFoundProblem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { getAlbum, getPhoto, listAlbums, searchPhotos } from '../photos/read.js';
import { ALBUM_ID_RE, PHOTO_ID_RE, parsePhotoFilter } from '../photos/filter.js';

export function registerAlbumPhotoRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/albums', async () => listAlbums(ctx));

  app.get('/api/albums/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const { id } = request.params;
    if (!ALBUM_ID_RE.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'album: id must be AL-<ULID>'));
    const res = await getAlbum(ctx, id);
    return res ?? sendProblem(reply, notFoundProblem(request.requestId, `album: no album ${id}`));
  });

  app.get('/api/photos/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const { id } = request.params;
    if (!PHOTO_ID_RE.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'photo: id must be PH-<ULID>'));
    const res = await getPhoto(ctx, id);
    return res ?? sendProblem(reply, notFoundProblem(request.requestId, `photo: no photo ${id}`));
  });

  app.get('/api/photos', async (request: FastifyRequest<{ Querystring: Record<string, string> }>, reply: FastifyReply) => {
    const f = parsePhotoFilter(request.query ?? {});
    if (typeof f === 'string') return sendProblem(reply, validationProblem(request.requestId, `photos: ${f}`));
    return searchPhotos(ctx, f);
  });
}
