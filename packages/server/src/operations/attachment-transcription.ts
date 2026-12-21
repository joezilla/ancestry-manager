/**
 * `update_attachment_transcription`: the transcription of a document (a PDF,
 * a scan, an image of a letter) as Markdown, kept on the Attachment record
 * itself (its body) — not as a separate file beside it. Optional language.
 * An empty transcription clears it.
 *
 * Staged over MCP (an agent's transcription is a proposal); the web app
 * applies the user's own edits directly (direct_execute).
 */
import { getEntityRow, readEntity, type TransactionContext } from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type { OperationDefinition } from './types.js';

const ATTACHMENT_ID = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
export const TRANSCRIPTION_MAX = 500_000;

export interface UpdateTranscriptionArgs {
  attachment_id: string;
  /** Markdown; '' clears the transcription. */
  transcription: string;
  /** e.g. 'nl', 'de', 'Early Modern Dutch'; null clears. */
  language?: string | null;
}
export interface UpdateTranscriptionPayload extends UpdateTranscriptionArgs {
  proposed_by: { kind: 'human' } | { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const hasControl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 0x20 && c !== '\n' && c !== '\t' && c !== '\r');

export const updateAttachmentTranscriptionOperation: OperationDefinition<UpdateTranscriptionArgs, UpdateTranscriptionPayload> = {
  name: 'update_attachment_transcription',
  description:
    "Set the transcription of a document attachment (PDF, scan, letter image) as Markdown, stored on the Attachment itself — don't upload a transcription as a separate file. Keep the original spelling; note uncertain readings. Optional language. An empty transcription clears it. Staged; approve via approve_staged_write.",
  argsSchema: {
    type: 'object',
    properties: {
      attachment_id: { type: 'string', pattern: ATTACHMENT_ID.source },
      transcription: { type: 'string', maxLength: TRANSCRIPTION_MAX, description: "Markdown. '' clears it." },
      language: { type: ['string', 'null'], maxLength: 60, description: "e.g. 'nl', 'de', 'Early Modern Dutch'. null clears." },
    },
    required: ['attachment_id', 'transcription'],
    additionalProperties: false,
  },
  parseArgs(input, requestId): UpdateTranscriptionArgs | ProblemDetails {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return validationProblem(requestId, 'update_attachment_transcription: args must be an object');
    const v = input as Record<string, unknown>;
    for (const k of Object.keys(v)) {
      if (!['attachment_id', 'transcription', 'language'].includes(k)) return validationProblem(requestId, `update_attachment_transcription: unexpected property '${k}'`);
    }
    if (typeof v.attachment_id !== 'string' || !ATTACHMENT_ID.test(v.attachment_id)) return validationProblem(requestId, 'update_attachment_transcription: attachment_id must be AT-<ULID>');
    if (typeof v.transcription !== 'string' || v.transcription.length > TRANSCRIPTION_MAX || hasControl(v.transcription)) {
      return validationProblem(requestId, `update_attachment_transcription: transcription must be Markdown text of at most ${TRANSCRIPTION_MAX} characters`);
    }
    const out: UpdateTranscriptionArgs = { attachment_id: v.attachment_id, transcription: v.transcription };
    if (v.language !== undefined) {
      if (v.language !== null && (typeof v.language !== 'string' || v.language.length > 60 || hasControl(v.language))) {
        return validationProblem(requestId, 'update_attachment_transcription: language must be short text or null');
      }
      out.language = v.language === null ? null : (v.language as string).trim() || null;
    }
    return out;
  },
  async validateAsync(args, ectx) {
    return getEntityRow(ectx.ctx.index, args.attachment_id)?.type === 'attachment'
      ? null
      : validationProblem(ectx.requestId, `update_attachment_transcription: no attachment ${args.attachment_id}`);
  },
  buildPayload: (args, ectx) => ({ ...args, proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() }),
  targetEntity: (args) => args.attachment_id,
  async apply(tx: TransactionContext, p: UpdateTranscriptionPayload, ctx: ServerContext) {
    const e = await readEntity(ctx.dataRepoRoot, 'attachment', p.attachment_id);
    const fm: Record<string, unknown> = { ...(e.frontmatter as unknown as Record<string, unknown>), updated: ctx.now(), updated_by: p.proposed_by };
    if (p.language === null || (p.transcription.trim() === '' && p.language === undefined)) delete fm.transcription_language;
    else if (p.language) fm.transcription_language = p.language;
    const text = p.transcription.replace(/\s+$/, '');
    tx.writeEntity('attachment', { frontmatter: fm as never, body: text ? `${text}\n` : '' });
  },
};
