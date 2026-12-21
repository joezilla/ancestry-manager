/**
 * GET /api/attachments/:id/translations/:language — one translation of a
 * document (Markdown). The list of translations is on the Attachment record
 * (`translations[]`, via get_entity). Writes: update_attachment_translation.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerContext } from '../context.js';
import { notFoundProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { readTranslation } from '../operations/attachment-transcription.js';

export function registerAttachmentTranslationRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get(
    '/api/attachments/:id/translations/:language',
    async (request: FastifyRequest<{ Params: { id: string; language: string } }>, reply: FastifyReply) => {
      const t = await readTranslation(ctx, request.params.id, request.params.language);
      return t ?? sendProblem(reply, notFoundProblem(request.requestId, `no ${request.params.language} translation of ${request.params.id}`));
    },
  );
}
