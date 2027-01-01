import { lstat, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  readEntity,
  type Provenance,
  type TransactionContext,
} from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';

const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const ATTACHMENT_ID_MAX_LENGTH = 256;
const MAX_PORTRAIT_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB per design hint.

const ALLOWED_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.heic',
  '.heif',
  '.tif',
  '.tiff',
]);

export interface AttachPortraitToPersonArgs {
  person_id: string;
  attachment_id: string;
}

export interface AttachPortraitToPersonPayload {
  person_id: string;
  portrait_attachment_id: string;
  /**
   * Direct-execute mode (Story 12.7 portrait-fix; `registerWriteRoute` since
   * Story 35.10) replaces it with the person's (or a token's) provenance; the
   * staged path receives AgentProvenance from the operation registry. Widened
   * to the union to support both modes (mirrors create-person.ts's
   * `created_by: Provenance`).
   */
  proposed_by: Provenance;
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    person_id: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    attachment_id: { type: 'string', minLength: 1, maxLength: ATTACHMENT_ID_MAX_LENGTH },
  },
  required: ['person_id', 'attachment_id'],
  additionalProperties: false,
};

/**
 * Story 12.4 Task 8 — attach_portrait_to_person.
 *
 * Links an existing image attachment (uploaded via `upload-attachment.ts`,
 * stored under `attachments/img/`) as a Person's portrait. The op
 * validates file existence, MIME (image), and size cap (≤25 MB); on
 * success, patches `Person.portrait_attachment_id`.
 *
 * The actual photo upload reuses the existing `upload-attachment` route —
 * this op is the "set as primary portrait" finalizer.
 */
export const attachPortraitToPersonOperation: OperationDefinition<
  AttachPortraitToPersonArgs,
  AttachPortraitToPersonPayload
> = {
  name: 'attach_portrait_to_person',
  description:
    'Validate an image attachment (jpg/png/heic/tiff, ≤25 MB) under attachments/img/ and set it as the Person.portrait_attachment_id. Per FR60 the write is staged.',
  argsSchema,
  parseArgs(input, requestId): AttachPortraitToPersonArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(
        requestId,
        'attach_portrait_to_person: args must be an object',
      );
    }
    const v = input as Record<string, unknown>;
    const ALLOWED = new Set(['person_id', 'attachment_id']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED.has(k)) {
        return validationProblem(
          requestId,
          `attach_portrait_to_person: unexpected property '${k}'`,
        );
      }
    }
    if (typeof v.person_id !== 'string' || !PERSON_ID_PATTERN.test(v.person_id)) {
      return validationProblem(
        requestId,
        'attach_portrait_to_person: person_id must be a Person ID (P-<ULID>)',
      );
    }
    if (typeof v.attachment_id !== 'string' || v.attachment_id.length === 0) {
      return validationProblem(
        requestId,
        'attach_portrait_to_person: attachment_id is required (string)',
      );
    }
    if (v.attachment_id.length > ATTACHMENT_ID_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `attach_portrait_to_person: attachment_id exceeds ${ATTACHMENT_ID_MAX_LENGTH} chars`,
      );
    }
    // Path-traversal defense: reject any `..` segment, leading `/`, or
    // NUL byte. The attachment_id is the relative basename under
    // `attachments/img/`, never a path; subdirectories are not supported.
    if (
      v.attachment_id.includes('..') ||
      v.attachment_id.includes('/') ||
      v.attachment_id.includes('\\') ||
      v.attachment_id.includes('\x00')
    ) {
      return validationProblem(
        requestId,
        'attach_portrait_to_person: attachment_id must be a plain filename (no path components, no NUL bytes)',
      );
    }
    return { person_id: v.person_id, attachment_id: v.attachment_id };
  },
  buildPayload(args, ectx: OperationExecutionCtx): AttachPortraitToPersonPayload {
    return {
      person_id: args.person_id,
      portrait_attachment_id: args.attachment_id,
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  targetEntity(args): string {
    return args.person_id;
  },
  async apply(
    tx: TransactionContext,
    payload: AttachPortraitToPersonPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const absPath = path.join(
      ctx.dataRepoRoot,
      'attachments',
      'img',
      payload.portrait_attachment_id,
    );
    // Review patch (H12): reject symlinks via `lstat` before any other
    // check. A symlinked attachment is a file-disclosure surface — e.g.,
    // `attachments/img/evil.jpg → /etc/passwd` would otherwise pass
    // `stat` (which follows links) and bind the portrait pointer at the
    // target path. Defense in depth even though attachments are written
    // by the upload-attachment route which doesn't create symlinks.
    let linkStat;
    try {
      linkStat = await lstat(absPath);
    } catch {
      throw new Error(
        `attach_portrait_to_person.apply: attachment not found at attachments/img/${payload.portrait_attachment_id}`,
      );
    }
    if (linkStat.isSymbolicLink()) {
      throw new Error(
        `attach_portrait_to_person.apply: attachments/img/${payload.portrait_attachment_id} is a symbolic link; symlinks are not permitted as portrait attachments`,
      );
    }
    // After confirming it's not a symlink, the regular stat is safe to
    // resolve the real-file metadata.
    const fileStat = await stat(absPath);
    if (!fileStat.isFile()) {
      throw new Error(
        `attach_portrait_to_person.apply: ${payload.portrait_attachment_id} is not a regular file`,
      );
    }
    // Validate MIME via extension allowlist.
    const ext = path.extname(payload.portrait_attachment_id).toLowerCase();
    if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
      throw new Error(
        `attach_portrait_to_person.apply: ${payload.portrait_attachment_id} extension '${ext}' is not an allowed image type (allowed: ${[
          ...ALLOWED_IMAGE_EXTENSIONS,
        ].join(', ')})`,
      );
    }
    // Validate size cap.
    if (fileStat.size > MAX_PORTRAIT_SIZE_BYTES) {
      throw new Error(
        `attach_portrait_to_person.apply: ${payload.portrait_attachment_id} size ${fileStat.size} exceeds ${MAX_PORTRAIT_SIZE_BYTES} byte cap`,
      );
    }
    const person = await readEntity(ctx.dataRepoRoot, 'person', payload.person_id);
    const now = ctx.now();
    tx.writeEntity('person', {
      frontmatter: {
        ...person.frontmatter,
        portrait_attachment_id: payload.portrait_attachment_id,
        updated: now,
        updated_by: actingHumanProvenance(),
      },
      body: person.body,
    });
  },
};
