/**
 * Collections and people on sources over HTTP. Writes go through the registry
 * routes (create_collection, update_collection, update_collection_items,
 * update_source_people), which the web app calls with direct_execute.
 *
 *   GET /api/collections                 every collection (flat; parent_id → tree)
 *   GET /api/collections/library         every collection and every source in one, for the Sources page
 *   GET /api/collections/:id?person_id&role&year&include_subcollections&limit&offset
 *   GET /api/source_people/:id           a source's people by role, document date, collections
 *   GET /api/person_documents/:id?role   sources a person wrote, received or is mentioned in
 *   DELETE /api/collections/:id          delete a collection (sub-collections move up; sources stay)
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SOURCE_ROLES, type SourceRole } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { isProblemDetails, notFoundProblem, validationProblem } from '../problem-details.js';
import { executeDeleteCollection } from '../operations/deletes.js';
import { sendProblem } from '../plugins/error-handler.js';
import {
  COLLECTION_ID_RE,
  PERSON_ID_RE,
  SOURCE_ID_RE,
  getCollection,
  getPersonDocuments,
  getSourcePeople,
  listCollections,
  parseCollectionFilter,
  sourceLibrary,
} from '../collections/read.js';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Record<string, string> }>;

export function registerCollectionRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/collections', async () => listCollections(ctx));
  app.get('/api/collections/library', async () => sourceLibrary(ctx));

  app.get('/api/collections/:id', async (request: Req, reply: FastifyReply) => {
    const { id } = request.params;
    if (!COLLECTION_ID_RE.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'collection: id must be CL-<ULID>'));
    const f = parseCollectionFilter(request.query ?? {});
    if (typeof f === 'string') return sendProblem(reply, validationProblem(request.requestId, `collection: ${f}`));
    const res = await getCollection(ctx, id, f);
    return res ?? sendProblem(reply, notFoundProblem(request.requestId, `collection: no collection ${id}`));
  });

  app.delete('/api/collections/:id', async (request: Req, reply: FastifyReply) => {
    const { id } = request.params;
    if (!COLLECTION_ID_RE.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'delete_collection: id must be CL-<ULID>'));
    const res = await executeDeleteCollection(ctx, request.requestId, id);
    return isProblemDetails(res) ? sendProblem(reply, res) : res;
  });

  app.get('/api/source_people/:id', async (request: Req, reply: FastifyReply) => {
    const { id } = request.params;
    if (!SOURCE_ID_RE.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'source_people: id must be S-<ULID>'));
    const res = await getSourcePeople(ctx, id);
    return res ?? sendProblem(reply, notFoundProblem(request.requestId, `source_people: no source ${id}`));
  });

  app.get('/api/person_documents/:id', async (request: Req, reply: FastifyReply) => {
    const { id } = request.params;
    if (!PERSON_ID_RE.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'person_documents: id must be P-<ULID>'));
    const role = request.query?.role;
    if (role !== undefined && role !== '' && !(SOURCE_ROLES as readonly string[]).includes(role)) {
      return sendProblem(reply, validationProblem(request.requestId, `person_documents: role must be one of ${SOURCE_ROLES.join(', ')}`));
    }
    return getPersonDocuments(ctx, id, role ? { role: role as SourceRole } : {});
  });
}
