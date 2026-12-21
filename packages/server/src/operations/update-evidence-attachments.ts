/**
 * `update_evidence_attachments`: set which attachments (scans, PDFs) an
 * evidence item on a source points at — replace the list, or [] to clear.
 * Each must exist. Staged over MCP; the web app may apply it directly.
 */
import { getEntityRow, readEntity, type TransactionContext } from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type { OperationDefinition } from './types.js';

const SOURCE_ID = /^S-[0-9A-HJKMNP-TV-Z]{26}$/;
const EVIDENCE_ID = /^EV-[0-9A-HJKMNP-TV-Z]{26}$/;
const ATTACHMENT_ID = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;

export interface UpdateEvidenceAttachmentsArgs {
  source_id: string;
  evidence_id: string;
  attachment_ids: string[];
}
export interface UpdateEvidenceAttachmentsPayload extends UpdateEvidenceAttachmentsArgs {
  proposed_by: { kind: 'human' } | { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

export const updateEvidenceAttachmentsOperation: OperationDefinition<UpdateEvidenceAttachmentsArgs, UpdateEvidenceAttachmentsPayload> = {
  name: 'update_evidence_attachments',
  description:
    'Set the attachments (scans, PDFs) an evidence item points at: attachment_ids replaces the list; [] clears it. Each attachment must exist. Staged.',
  argsSchema: {
    type: 'object',
    properties: {
      source_id: { type: 'string', pattern: SOURCE_ID.source },
      evidence_id: { type: 'string', pattern: EVIDENCE_ID.source },
      attachment_ids: { type: 'array', items: { type: 'string', pattern: ATTACHMENT_ID.source }, maxItems: 100, uniqueItems: true },
    },
    required: ['source_id', 'evidence_id', 'attachment_ids'],
    additionalProperties: false,
  },
  parseArgs(input, requestId): UpdateEvidenceAttachmentsArgs | ProblemDetails {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return validationProblem(requestId, 'update_evidence_attachments: args must be an object');
    const v = input as Record<string, unknown>;
    for (const k of Object.keys(v)) {
      if (!['source_id', 'evidence_id', 'attachment_ids'].includes(k)) return validationProblem(requestId, `update_evidence_attachments: unexpected property '${k}'`);
    }
    if (typeof v.source_id !== 'string' || !SOURCE_ID.test(v.source_id)) return validationProblem(requestId, 'update_evidence_attachments: source_id must be S-<ULID>');
    if (typeof v.evidence_id !== 'string' || !EVIDENCE_ID.test(v.evidence_id)) return validationProblem(requestId, 'update_evidence_attachments: evidence_id must be EV-<ULID>');
    if (!Array.isArray(v.attachment_ids) || v.attachment_ids.length > 100 || v.attachment_ids.some((a) => typeof a !== 'string' || !ATTACHMENT_ID.test(a))) {
      return validationProblem(requestId, 'update_evidence_attachments: attachment_ids must be up to 100 AT-<ULID> ids');
    }
    const ids = v.attachment_ids as string[];
    if (new Set(ids).size !== ids.length) return validationProblem(requestId, 'update_evidence_attachments: attachment_ids lists an id twice');
    return { source_id: v.source_id, evidence_id: v.evidence_id, attachment_ids: ids };
  },
  async validateAsync(args, ectx) {
    for (const a of args.attachment_ids) {
      if (getEntityRow(ectx.ctx.index, a)?.type !== 'attachment') return validationProblem(ectx.requestId, `update_evidence_attachments: no attachment ${a}`);
    }
    try {
      const fm = (await readEntity(ectx.ctx.dataRepoRoot, 'source', args.source_id)).frontmatter as unknown as { evidence?: Array<{ id?: string }> };
      if (!(fm.evidence ?? []).some((e) => e.id === args.evidence_id)) {
        return validationProblem(ectx.requestId, `update_evidence_attachments: ${args.source_id} has no evidence ${args.evidence_id}`);
      }
    } catch {
      return validationProblem(ectx.requestId, `update_evidence_attachments: no source ${args.source_id}`);
    }
    return null;
  },
  buildPayload: (args, ectx) => ({ ...args, proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() }),
  targetEntity: (args) => args.source_id,
  async apply(tx: TransactionContext, p: UpdateEvidenceAttachmentsPayload, ctx: ServerContext) {
    const e = await readEntity(ctx.dataRepoRoot, 'source', p.source_id);
    const fm: Record<string, unknown> = { ...(e.frontmatter as unknown as Record<string, unknown>), updated: ctx.now(), updated_by: p.proposed_by };
    const evidence = (Array.isArray(fm.evidence) ? (fm.evidence as Array<Record<string, unknown>>) : []).map((ev) => {
      if (ev.id !== p.evidence_id) return ev;
      const next: Record<string, unknown> = { ...ev };
      if (p.attachment_ids.length) next.attachment_ids = p.attachment_ids;
      else delete next.attachment_ids;
      return next;
    });
    if (!evidence.some((ev) => ev.id === p.evidence_id)) throw new Error(`update_evidence_attachments.apply: evidence ${p.evidence_id} is gone`);
    fm.evidence = evidence;
    tx.writeEntity('source', { frontmatter: fm as never, body: e.body });
  },
};
