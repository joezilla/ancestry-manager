import { readEntity, type TransactionContext } from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';

const ENTITY_ID_PATTERN = /^(P|S|A|E|PL)-[0-9A-HJKMNP-TV-Z]{26}$/;
const PREFIX_TO_TYPE: Record<string, 'person' | 'source' | 'artifact' | 'event' | 'place'> = {
  P: 'person',
  S: 'source',
  A: 'artifact',
  E: 'event',
  PL: 'place',
};
const PREFIX_TO_REF_KIND: Record<string, string> = {
  P: 'person',
  S: 'source',
  A: 'artifact',
  E: 'event',
  PL: 'place',
};

export interface AttachToEntityArgs {
  target_id: string;
  attachment_id: string;
  attachment_kind?: string; // optional human-readable label
}

export interface AttachToEntityPayload {
  target_id: string;
  attachment_id: string;
  attachment_kind?: string;
  created_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  created_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    target_id: { type: 'string', pattern: ENTITY_ID_PATTERN.source },
    attachment_id: { type: 'string', pattern: ENTITY_ID_PATTERN.source },
    attachment_kind: { type: 'string' },
  },
  required: ['target_id', 'attachment_id'],
  additionalProperties: false,
};

export const attachToEntityOperation: OperationDefinition<
  AttachToEntityArgs,
  AttachToEntityPayload
> = {
  name: 'attach_to_entity',
  description:
    'Propose an attachment relationship — appends an [[<type>:<id>]] reference to the target entity\'s body. v0.1 minimum semantics; Story 4.x revisits when artifacts/custody-chains land.',
  argsSchema,
  parseArgs(input, requestId): AttachToEntityArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(requestId, 'attach_to_entity: args must be an object');
    }
    const v = input as Record<string, unknown>;
    if (typeof v.target_id !== 'string' || !ENTITY_ID_PATTERN.test(v.target_id)) {
      return validationProblem(requestId, 'attach_to_entity: target_id must be a valid entity ID');
    }
    if (typeof v.attachment_id !== 'string' || !ENTITY_ID_PATTERN.test(v.attachment_id)) {
      return validationProblem(
        requestId,
        'attach_to_entity: attachment_id must be a valid entity ID',
      );
    }
    if (v.target_id === v.attachment_id) {
      return validationProblem(
        requestId,
        'attach_to_entity: target_id and attachment_id cannot be the same entity',
      );
    }
    let attachment_kind: string | undefined;
    if (v.attachment_kind !== undefined) {
      if (typeof v.attachment_kind !== 'string') {
        return validationProblem(
          requestId,
          'attach_to_entity: attachment_kind must be a string',
        );
      }
      attachment_kind = v.attachment_kind;
    }
    return {
      target_id: v.target_id,
      attachment_id: v.attachment_id,
      ...(attachment_kind !== undefined ? { attachment_kind } : {}),
    };
  },
  buildPayload(args, ectx: OperationExecutionCtx): AttachToEntityPayload {
    return {
      target_id: args.target_id,
      attachment_id: args.attachment_id,
      ...(args.attachment_kind !== undefined ? { attachment_kind: args.attachment_kind } : {}),
      created_by: ectx.provenance,
      created_at: ectx.ctx.now(),
    };
  },
  targetEntity(args): string | null {
    return args.target_id;
  },
  async apply(
    tx: TransactionContext,
    payload: AttachToEntityPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const targetPrefix = payload.target_id.split('-', 1)[0];
    const targetType = targetPrefix !== undefined ? PREFIX_TO_TYPE[targetPrefix] : undefined;
    if (!targetType) {
      throw new Error(`attach_to_entity.apply: unknown target prefix in ${payload.target_id}`);
    }
    const attachPrefix = payload.attachment_id.split('-', 1)[0];
    const refKind = attachPrefix !== undefined ? PREFIX_TO_REF_KIND[attachPrefix] : undefined;
    if (!refKind) {
      throw new Error(
        `attach_to_entity.apply: unknown attachment prefix in ${payload.attachment_id}`,
      );
    }
    const entity = await readEntity(ctx.dataRepoRoot, targetType, payload.target_id);
    const label = payload.attachment_kind ? ` (${payload.attachment_kind})` : '';
    const appended =
      entity.body +
      (entity.body.endsWith('\n') ? '' : '\n') +
      `\n[[${refKind}:${payload.attachment_id}]]${label}\n`;
    tx.writeEntity(targetType, {
      frontmatter: {
        ...entity.frontmatter,
        updated: ctx.now(),
        updated_by: { kind: 'human' },
      },
      body: appended,
    });
  },
};
