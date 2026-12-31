/**
 * Epic 24 — reading albums and photos over HTTP. Writes go through the
 * registry routes (create_album, update_album, update_album_items,
 * create_photo, update_photo), which the web app calls with direct_execute.
 *
 *   GET /api/albums               every album (flat; parent_id → tree), with covers
 *   GET /api/albums/:id           album, breadcrumb, sub-albums, photos in order
 *   GET /api/photos/library       every photo with year, people, place; each album's photo ids
 *   GET /api/photos/:id           one photo: images, people, events, back, notes, albums
 *   GET /api/photos?person_id=…   find photos (person, place, event, album, untagged, back_untranscribed)
 *   DELETE /api/photos/:id        delete a photo (it leaves every album; its image files stay)
 *   DELETE /api/albums/:id?photos=keep|delete   delete an album (sub-albums move up; photos move
 *                                 to the parent album, or ones in no other album are deleted)
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerContext } from '../context.js';
import { notFoundProblem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { getAlbum, getPhoto, listAlbums, photoLibrary, searchPhotos } from '../photos/read.js';
import { ALBUM_ID_RE, PHOTO_ID_RE, parsePhotoFilter } from '../photos/filter.js';
import { executeDeleteAlbum, executeDeletePhoto } from '../operations/deletes.js';
import { isProblemDetails } from '../problem-details.js';

export function registerAlbumPhotoRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/albums', async () => listAlbums(ctx));

  app.get('/api/albums/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const { id } = request.params;
    if (!ALBUM_ID_RE.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'album: id must be AL-<ULID>'));
    const res = await getAlbum(ctx, id);
    return res ?? sendProblem(reply, notFoundProblem(request.requestId, `album: no album ${id}`));
  });

  app.get('/api/photos/library', async () => photoLibrary(ctx));

  app.get('/api/photos/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const { id } = request.params;
    if (!PHOTO_ID_RE.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'photo: id must be PH-<ULID>'));
    const res = await getPhoto(ctx, id);
    return res ?? sendProblem(reply, notFoundProblem(request.requestId, `photo: no photo ${id}`));
  });

  app.delete('/api/photos/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const { id } = request.params;
    if (!PHOTO_ID_RE.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'delete_photo: id must be PH-<ULID>'));
    const res = await executeDeletePhoto(ctx, request.requestId, id);
    return isProblemDetails(res) ? sendProblem(reply, res) : res;
  });

  app.delete('/api/albums/:id', async (request: FastifyRequest<{ Params: { id: string }; Querystring: { photos?: string } }>, reply: FastifyReply) => {
    const { id } = request.params;
    if (!ALBUM_ID_RE.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'delete_album: id must be AL-<ULID>'));
    const photos = request.query?.photos ?? 'keep';
    if (photos !== 'keep' && photos !== 'delete') return sendProblem(reply, validationProblem(request.requestId, 'delete_album: photos must be keep or delete'));
    const res = await executeDeleteAlbum(ctx, request.requestId, id, { photos });
    return isProblemDetails(res) ? sendProblem(reply, res) : res;
  });

  app.get('/api/photos', async (request: FastifyRequest<{ Querystring: Record<string, string> }>, reply: FastifyReply) => {
    const f = parsePhotoFilter(request.query ?? {});
    if (typeof f === 'string') return sendProblem(reply, validationProblem(request.requestId, `photos: ${f}`));
    return searchPhotos(ctx, f);
  });
}
