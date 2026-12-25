/**
 * Story 21.6 — `update_person_attachments`: edit the entries of a person's
 * gallery (`attachments[]`) — caption, role, or remove from the person.
 *
 * Removing an entry only unlinks the Attachment from the person; the
 * Attachment record (and its file) stays, since facts or sources may still
 * use it. Staged like every write; the order of entries is kept.
 */
import { readEntity, type AttachmentRole, type TransactionContext } from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type { JsonSchemaFragment, OperationDefinition, OperationExecutionCtx } from './types.js';
import { ROLES_BY_TARGET_TYPE } from './attach-to-entity.js';
import { actingHumanProvenance } from '../auth/acting.js';

const PERSON_ID = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const ATTACHMENT_ID = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
const CAPTION_MAX = 500;
const EDITS_MAX = 100;
const PERSON_ROLES = ROLES_BY_TARGET_TYPE.person;

export interface PersonAttachmentEdit {
  attachment_id: string;
  /** New caption; null removes it. */
  caption?: string | null;
  role?: AttachmentRole;
  /** Take the entry off the person (the Attachment record stays). */
  remove?: true;
}

export interface UpdatePersonAttachmentsArgs {
  person_id: string;
  edits: PersonAttachmentEdit[];
}

export interface UpdatePersonAttachmentsPayload extends UpdatePersonAttachmentsArgs {
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    person_id: { type: 'string', pattern: PERSON_ID.source },
    edits: {
      type: 'array',
      minItems: 1,
      maxItems: EDITS_MAX,
      items: {
        type: 'object',
        properties: {
          attachment_id: { type: 'string', pattern: ATTACHMENT_ID.source },
          caption: { type: ['string', 'null'], maxLength: CAPTION_MAX, description: 'New caption; null removes it.' },
          role: { type: 'string', enum: [...PERSON_ROLES] },
          remove: { const: true, description: 'Take the entry off the person (the Attachment record stays).' },
        },
        required: ['attachment_id'],
        additionalProperties: false,
      },
    },
  },
  required: ['person_id', 'edits'],
  additionalProperties: false,
};

/** Control characters other than a line break. */
const hasControlChars = (s: string) => [...s].some((c) => c !== '\n' && c.charCodeAt(0) < 0x20);

function parseEdit(raw: unknown, i: number, requestId: string): PersonAttachmentEdit | ProblemDetails {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return validationProblem(requestId, `update_person_attachments: edits[${i}] must be an object`);
  }
  const e = raw as Record<string, unknown>;
  for (const k of Object.keys(e)) {
    if (!['attachment_id', 'caption', 'role', 'remove'].includes(k)) {
      return validationProblem(requestId, `update_person_attachments: edits[${i}] has unexpected property '${k}'`);
    }
  }
  if (typeof e.attachment_id !== 'string' || !ATTACHMENT_ID.test(e.attachment_id)) {
    return validationProblem(requestId, `update_person_attachments: edits[${i}].attachment_id must match AT-<ULID>`);
  }
  const out: PersonAttachmentEdit = { attachment_id: e.attachment_id };
  if (e.remove !== undefined) {
    if (e.remove !== true) return validationProblem(requestId, `update_person_attachments: edits[${i}].remove must be true when given`);
    if (e.caption !== undefined || e.role !== undefined) {
      return validationProblem(requestId, `update_person_attachments: edits[${i}] removes the entry; don't also set caption or role`);
    }
    out.remove = true;
    return out;
  }
  if (e.caption === undefined && e.role === undefined) {
    return validationProblem(requestId, `update_person_attachments: edits[${i}] needs caption, role or remove`);
  }
  if (e.caption !== undefined) {
    if (e.caption !== null) {
      if (typeof e.caption !== 'string' || e.caption.length > CAPTION_MAX || hasControlChars(e.caption)) {
        return validationProblem(requestId, `update_person_attachments: edits[${i}].caption must be a string ≤${CAPTION_MAX} chars without control characters (or null)`);
      }
    }
    out.caption = e.caption === null ? null : (e.caption as string).trim() || null;
  }
  if (e.role !== undefined) {
    if (typeof e.role !== 'string' || !PERSON_ROLES.has(e.role as AttachmentRole)) {
      return validationProblem(requestId, `update_person_attachments: edits[${i}].role must be one of ${[...PERSON_ROLES].join(', ')}`);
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

export const updatePersonAttachmentsOperation: OperationDefinition<UpdatePersonAttachmentsArgs, UpdatePersonAttachmentsPayload> = {
  name: 'update_person_attachments',
  description:
    "Edit a person's gallery entries (their attachments[]): set or clear a caption (null clears), change the role (portrait, primary_scan, supporting_scan, other), or remove an entry from the person. Removing only unlinks it; the Attachment record stays (facts may still use it). To add media use upload_attachment → create_attachment → attach_to_entity; to put media on a fact use update_conclusion attachment_ids; to set the profile photo use attach_portrait_to_person. Staged; approve via approve_staged_write.",
  argsSchema,
  parseArgs(input, requestId): UpdatePersonAttachmentsArgs | ProblemDetails {
    if (!input || typeof input !== 'object') return validationProblem(requestId, 'update_person_attachments: args must be an object');
    const v = input as Record<string, unknown>;
    for (const k of Object.keys(v)) {
      if (k !== 'person_id' && k !== 'edits') {
        return validationProblem(requestId, `update_person_attachments: unexpected property '${k}' (allowed: person_id, edits)`);
      }
    }
    if (typeof v.person_id !== 'string' || !PERSON_ID.test(v.person_id)) {
      return validationProblem(requestId, 'update_person_attachments: person_id must be a Person ID (P-<ULID>)');
    }
    if (!Array.isArray(v.edits) || v.edits.length === 0 || v.edits.length > EDITS_MAX) {
      return validationProblem(requestId, `update_person_attachments: edits must be an array of 1–${EDITS_MAX} edits`);
    }
    const edits: PersonAttachmentEdit[] = [];
    const seen = new Set<string>();
    for (const [i, raw] of v.edits.entries()) {
      const e = parseEdit(raw, i, requestId);
      if ('status' in e && 'type' in e) return e as ProblemDetails;
      const edit = e as PersonAttachmentEdit;
      if (seen.has(edit.attachment_id)) {
        return validationProblem(requestId, `update_person_attachments: ${edit.attachment_id} appears in more than one edit`);
      }
      seen.add(edit.attachment_id);
      edits.push(edit);
    }
    return { person_id: v.person_id, edits };
  },
  async validateAsync(args, ectx: OperationExecutionCtx): Promise<ProblemDetails | null> {
    let ids: string[];
    try {
      ids = attachmentIdsOf((await readEntity(ectx.ctx.dataRepoRoot, 'person', args.person_id)).frontmatter as Record<string, unknown>);
    } catch {
      return validationProblem(ectx.requestId, `update_person_attachments: person ${args.person_id} not found`);
    }
    for (const e of args.edits) {
      if (!ids.includes(e.attachment_id)) {
        return validationProblem(ectx.requestId, `update_person_attachments: ${e.attachment_id} is not in ${args.person_id}'s gallery (attachments[])`);
      }
    }
    return null;
  },
  buildPayload(args, ectx): UpdatePersonAttachmentsPayload {
    return { ...args, proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() };
  },
  targetEntity(args): string {
    return args.person_id;
  },
  async apply(tx: TransactionContext, payload: UpdatePersonAttachmentsPayload, ctx: ServerContext): Promise<void> {
    const entity = await readEntity(ctx.dataRepoRoot, 'person', payload.person_id);
    const fm = entity.frontmatter as Record<string, unknown>;
    const list = Array.isArray(fm.attachments) ? (fm.attachments as Array<Record<string, unknown>>) : [];
    const byId = new Map(payload.edits.map((e) => [e.attachment_id, e]));
    for (const e of payload.edits) {
      if (!list.some((a) => a.attachment_id === e.attachment_id)) {
        throw new Error(`update_person_attachments.apply: ${e.attachment_id} is no longer in ${payload.person_id}'s gallery`);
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
    // Story 26.4b review (owner decision): one profile photo. Making an entry
    // the portrait demotes any other portrait entry and clears the legacy
    // filename portrait (the old file stays in git until the 26.7 migration).
    const newPortrait = payload.edits.find((e) => e.role === 'portrait' && !e.remove)?.attachment_id;
    const finalList = newPortrait
      ? next.map((a) => (a.role === 'portrait' && a.attachment_id !== newPortrait ? { ...a, role: 'other' } : a))
      : next;
    const now = ctx.now();
    const frontmatter: Record<string, unknown> = { ...fm, updated: now, updated_by: actingHumanProvenance() };
    if (finalList.length > 0) frontmatter.attachments = finalList;
    else delete frontmatter.attachments;
    if (newPortrait) delete frontmatter.portrait_attachment_id;
    tx.writeEntity('person', { frontmatter: frontmatter as typeof entity.frontmatter, body: entity.body });
  },
};
