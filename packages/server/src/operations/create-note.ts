import { MARKDOWN_SUPPORT } from '../mcp-text-format.js';
import { readEntity, type TransactionContext } from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';

const ENTITY_ID_PATTERN = /^(P|S|AR|A|E|PL)-[0-9A-HJKMNP-TV-Z]{26}$/;

const PREFIX_TO_TYPE: Record<string, 'person' | 'source' | 'artifact' | 'event' | 'place'> = {
  P: 'person',
  S: 'source',
  AR: 'artifact',
  A: 'artifact', // Story 35.5: artifacts created before it carry A-; still valid.
  E: 'event',
  PL: 'place',
};

export interface CreateNoteArgs {
  target_id: string; // any entity
  body: string;
}

export interface CreateNotePayload {
  target_id: string;
  body: string;
  created_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  created_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    target_id: { type: 'string', pattern: ENTITY_ID_PATTERN.source },
    body: {
      type: 'string',
      minLength: 1,
      description: `The note text. ${MARKDOWN_SUPPORT} Don't start a line with "## Note (" (reserved section header).`,
    },
  },
  required: ['target_id', 'body'],
  additionalProperties: false,
};

export const createNoteOperation: OperationDefinition<CreateNoteArgs, CreateNotePayload> = {
  name: 'create_note',
  description:
    'Propose a Note appended to an entity (staged for the researcher\'s review). The note is appended to the entity\'s ' +
    'Markdown body as its own "## Note (timestamp, author)" section and shown on the entity\'s Notes tab, rendered as ' +
    'GitHub-flavored Markdown with [[type:ID|text]] citations as links (see the body field).',
  argsSchema,
  parseArgs(input, requestId): CreateNoteArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(requestId, 'create_note: args must be an object');
    }
    const v = input as Record<string, unknown>;
    if (typeof v.target_id !== 'string' || !ENTITY_ID_PATTERN.test(v.target_id)) {
      return validationProblem(
        requestId,
        'create_note: target_id must be a valid entity ID (P-, S-, AR- or A-, E-, PL- prefix)',
      );
    }
    if (typeof v.body !== 'string' || v.body.length === 0) {
      return validationProblem(requestId, 'create_note: body is required (non-empty string)');
    }
    return { target_id: v.target_id, body: v.body };
  },
  buildPayload(args, ectx: OperationExecutionCtx): CreateNotePayload {
    return {
      target_id: args.target_id,
      body: args.body,
      created_by: ectx.provenance,
      created_at: ectx.ctx.now(),
    };
  },
  targetEntity(args): string | null {
    return args.target_id;
  },
  async apply(
    tx: TransactionContext,
    payload: CreateNotePayload,
    ctx: ServerContext,
  ): Promise<void> {
    const prefix = payload.target_id.split('-', 1)[0];
    const type = prefix !== undefined ? PREFIX_TO_TYPE[prefix] : undefined;
    if (!type) {
      throw new Error(`create_note.apply: unknown entity prefix in ${payload.target_id}`);
    }
    const entity = await readEntity(ctx.dataRepoRoot, type, payload.target_id);
    const provenanceTag =
      `agent:${payload.created_by.model}@${payload.created_by.version}/${payload.created_by.prompt_template_id}`;
    const appended =
      entity.body +
      (entity.body.endsWith('\n') ? '' : '\n') +
      `\n## Note (${payload.created_at}, ${provenanceTag})\n\n${payload.body}\n`;
    tx.writeEntity(type, {
      frontmatter: {
        ...entity.frontmatter,
        updated: ctx.now(),
        updated_by: actingHumanProvenance(),
      },
      body: appended,
    });
  },
};
