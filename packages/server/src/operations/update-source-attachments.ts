/**
 * `update_source_attachments`: edit the entries of a source's
 * file list (`attachments[]`) — derived from update_person_attachments (Story 21.6): caption, role, or remove from the source.
 *
 * Removing an entry only unlinks the Attachment from the source; the
 * Attachment record (and its file) stays, since facts or sources may still
 * use it. Staged like every write; the order of entries is kept.
 */
import { readEntity, type AttachmentRole, type TransactionContext } from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type { JsonSchemaFragment, OperationDefinition, OperationExecutionCtx } from './types.js';
import { ROLES_BY_TARGET_TYPE } from './attach-to-entity.js';
import { actingHumanProvenance } from '../auth/acting.js';

const SOURCE_ID = /^S-[0-9A-HJKMNP-TV-Z]{26}$/;
const ATTACHMENT_ID = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
const CAPTION_MAX = 500;
const EDITS_MAX = 100;
const SOURCE_ROLES = ROLES_BY_TARGET_TYPE.source;

export interface SourceAttachmentEdit {
  attachment_id: string;
  /** New caption; null removes it. */
  caption?: string | null;
  role?: AttachmentRole;
  /** Take the entry off the source (the Attachment record stays). */
  remove?: true;
}

export interface UpdateSourceAttachmentsArgs {
  source_id: string;
  edits: SourceAttachmentEdit[];
}

export interface UpdateSourceAttachmentsPayload extends UpdateSourceAttachmentsArgs {
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    source_id: { type: 'string', pattern: SOURCE_ID.source },
    edits: {
      type: 'array',
      minItems: 1,
      maxItems: EDITS_MAX,
      items: {
        type: 'object',
        properties: {
          attachment_id: { type: 'string', pattern: ATTACHMENT_ID.source },
          caption: { type: ['string', 'null'], maxLength: CAPTION_MAX, description: 'New caption; null removes it.' },
          role: { type: 'string', enum: [...SOURCE_ROLES] },
          remove: { const: true, description: 'Take the entry off the source (the Attachment record stays).' },
        },
        required: ['attachment_id'],
        additionalProperties: false,
      },
    },
  },
  required: ['source_id', 'edits'],
  additionalProperties: false,
};

/** Control characters other than a line break. */
const hasControlChars = (s: string) => [...s].some((c) => c !== '\n' && c.charCodeAt(0) < 0x20);

function parseEdit(raw: unknown, i: number, requestId: string): SourceAttachmentEdit | ProblemDetails {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return validationProblem(requestId, `update_source_attachments: edits[${i}] must be an object`);
  }
  const e = raw as Record<string, unknown>;
  for (const k of Object.keys(e)) {
    if (!['attachment_id', 'caption', 'role', 'remove'].includes(k)) {
      return validationProblem(requestId, `update_source_attachments: edits[${i}] has unexpected property '${k}'`);
    }
  }
  if (typeof e.attachment_id !== 'string' || !ATTACHMENT_ID.test(e.attachment_id)) {
    return validationProblem(requestId, `update_source_attachments: edits[${i}].attachment_id must match AT-<ULID>`);
  }
  const out: SourceAttachmentEdit = { attachment_id: e.attachment_id };
  if (e.remove !== undefined) {
    if (e.remove !== true) return validationProblem(requestId, `update_source_attachments: edits[${i}].remove must be true when given`);
    if (e.caption !== undefined || e.role !== undefined) {
      return validationProblem(requestId, `update_source_attachments: edits[${i}] removes the entry; don't also set caption or role`);
    }
    out.remove = true;
    return out;
  }
  if (e.caption === undefined && e.role === undefined) {
    return validationProblem(requestId, `update_source_attachments: edits[${i}] needs caption, role or remove`);
  }
  if (e.caption !== undefined) {
    if (e.caption !== null) {
      if (typeof e.caption !== 'string' || e.caption.length > CAPTION_MAX || hasControlChars(e.caption)) {
        return validationProblem(requestId, `update_source_attachments: edits[${i}].caption must be a string ≤${CAPTION_MAX} chars without control characters (or null)`);
      }
    }
    out.caption = e.caption === null ? null : (e.caption as string).trim() || null;
  }
  if (e.role !== undefined) {
    if (typeof e.role !== 'string' || !SOURCE_ROLES.has(e.role as AttachmentRole)) {
      return validationProblem(requestId, `update_source_attachments: edits[${i}].role must be one of ${[...SOURCE_ROLES].join(', ')}`);
    }
    out.role = e.role as AttachmentRole;
  }
  return out;
}

function attachmentIdsOf(fm: Record<string, unknown>): string[] {
  return Array.isArray(fm.attachments)
    ? (fm.attachments as Array<{ attachment_id?: unknown }>).flatMap((a) => (typeof a?.attachment_id === 'string' ? [a.attachment_id] : []))
    : [];
}

export const updateSourceAttachmentsOperation: OperationDefinition<UpdateSourceAttachmentsArgs, UpdateSourceAttachmentsPayload> = {
  name: 'update_source_attachments',
  description:
    "Edit a source's attached files (its attachments[]): set or clear a caption (null clears), change the role, or remove an entry from the source. Removing only unlinks it; the Attachment record stays. To change which files an evidence item points at use update_evidence_attachments. Staged; approve via approve_staged_write.",
  argsSchema,
  parseArgs(input, requestId): UpdateSourceAttachmentsArgs | ProblemDetails {
    if (!input || typeof input !== 'object') return validationProblem(requestId, 'update_source_attachments: args must be an object');
    const v = input as Record<string, unknown>;
    for (const k of Object.keys(v)) {
      if (k !== 'source_id' && k !== 'edits') {
        return validationProblem(requestId, `update_source_attachments: unexpected property '${k}' (allowed: source_id, edits)`);
      }
    }
    if (typeof v.source_id !== 'string' || !SOURCE_ID.test(v.source_id)) {
      return validationProblem(requestId, 'update_source_attachments: source_id must be a Source ID (S-<ULID>)');
    }
    if (!Array.isArray(v.edits) || v.edits.length === 0 || v.edits.length > EDITS_MAX) {
      return validationProblem(requestId, `update_source_attachments: edits must be an array of 1–${EDITS_MAX} edits`);
    }
    const edits: SourceAttachmentEdit[] = [];
    const seen = new Set<string>();
    for (const [i, raw] of v.edits.entries()) {
      const e = parseEdit(raw, i, requestId);
      if ('status' in e && 'type' in e) return e as ProblemDetails;
      const edit = e as SourceAttachmentEdit;
      if (seen.has(edit.attachment_id)) {
        return validationProblem(requestId, `update_source_attachments: ${edit.attachment_id} appears in more than one edit`);
      }
      seen.add(edit.attachment_id);
      edits.push(edit);
    }
    return { source_id: v.source_id, edits };
  },
  async validateAsync(args, ectx: OperationExecutionCtx): Promise<ProblemDetails | null> {
    let ids: string[];
    try {
      ids = attachmentIdsOf((await readEntity(ectx.ctx.dataRepoRoot, 'source', args.source_id)).frontmatter as Record<string, unknown>);
    } catch {
      return validationProblem(ectx.requestId, `update_source_attachments: source ${args.source_id} not found`);
    }
    for (const e of args.edits) {
      if (!ids.includes(e.attachment_id)) {
        return validationProblem(ectx.requestId, `update_source_attachments: ${e.attachment_id} is not in ${args.source_id}'s attachments[]`);
      }
    }
    return null;
  },
  buildPayload(args, ectx): UpdateSourceAttachmentsPayload {
    return { ...args, proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() };
  },
  targetEntity(args): string {
    return args.source_id;
  },
  async apply(tx: TransactionContext, payload: UpdateSourceAttachmentsPayload, ctx: ServerContext): Promise<void> {
    const entity = await readEntity(ctx.dataRepoRoot, 'source', payload.source_id);
    const fm = entity.frontmatter as Record<string, unknown>;
    const list = Array.isArray(fm.attachments) ? (fm.attachments as Array<Record<string, unknown>>) : [];
    const byId = new Map(payload.edits.map((e) => [e.attachment_id, e]));
    for (const e of payload.edits) {
      if (!list.some((a) => a.attachment_id === e.attachment_id)) {
        throw new Error(`update_source_attachments.apply: ${e.attachment_id} is no longer in ${payload.source_id}'s attachments`);
      }
    }
    const next = list.flatMap((a) => {
      const e = byId.get(a.attachment_id as string);
      if (!e) return [a];
      if (e.remove) return [];
      const out: Record<string, unknown> = { ...a };
      if (e.role !== undefined) out.role = e.role;
      if (e.caption !== undefined) {
        if (e.caption === null) delete out.caption;
        else out.caption = e.caption;
      }
      return [out];
    });
    const now = ctx.now();
    const frontmatter: Record<string, unknown> = { ...fm, updated: now, updated_by: actingHumanProvenance() };
    if (next.length > 0) frontmatter.attachments = next;
    else delete frontmatter.attachments;
    tx.writeEntity('source', { frontmatter: frontmatter as typeof entity.frontmatter, body: entity.body });
  },
};
