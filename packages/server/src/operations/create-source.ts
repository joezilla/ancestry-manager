import {
  newFrontmatterBase,
  newSourceId,
  type TransactionContext,
} from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';

export interface CreateSourceArgs {
  title?: string;
  source_type?: string;
  author?: string;
  external_image_url?: string;
  image_local_path?: string;
  ancestry_source_id?: string;
}

export interface CreateSourcePayload {
  source_id: string;
  title?: string;
  source_type?: string;
  author?: string;
  external_image_url?: string;
  image_local_path?: string;
  ancestry_source_id?: string;
  created_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  created_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1 },
    source_type: { type: 'string', minLength: 1 },
    author: { type: 'string', minLength: 1 },
    external_image_url: { type: 'string', format: 'uri' },
    image_local_path: { type: 'string', minLength: 1 },
    ancestry_source_id: { type: 'string', minLength: 1 },
  },
  additionalProperties: false,
};

export const createSourceOperation: OperationDefinition<CreateSourceArgs, CreateSourcePayload> = {
  name: 'create_source',
  description: 'Propose a new Source entity (image, document, citation).',
  argsSchema,
  parseArgs(input, requestId): CreateSourceArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(requestId, 'create_source: args must be an object');
    }
    const v = input as Record<string, unknown>;
    const out: CreateSourceArgs = {};
    if (v.title !== undefined) {
      if (typeof v.title !== 'string' || v.title.length === 0) {
        return validationProblem(requestId, 'create_source: title must be a non-empty string');
      }
      out.title = v.title;
    }
    if (v.source_type !== undefined) {
      if (typeof v.source_type !== 'string') {
        return validationProblem(requestId, 'create_source: source_type must be a string');
      }
      out.source_type = v.source_type;
    }
    if (v.author !== undefined) {
      if (typeof v.author !== 'string') {
        return validationProblem(requestId, 'create_source: author must be a string');
      }
      out.author = v.author;
    }
    if (v.external_image_url !== undefined) {
      if (typeof v.external_image_url !== 'string') {
        return validationProblem(requestId, 'create_source: external_image_url must be a string');
      }
      out.external_image_url = v.external_image_url;
    }
    if (v.image_local_path !== undefined) {
      if (typeof v.image_local_path !== 'string') {
        return validationProblem(requestId, 'create_source: image_local_path must be a string');
      }
      out.image_local_path = v.image_local_path;
    }
    if (v.ancestry_source_id !== undefined) {
      if (typeof v.ancestry_source_id !== 'string') {
        return validationProblem(requestId, 'create_source: ancestry_source_id must be a string');
      }
      out.ancestry_source_id = v.ancestry_source_id;
    }
    return out;
  },
  buildPayload(args, ectx: OperationExecutionCtx): CreateSourcePayload {
    return {
      source_id: newSourceId(),
      ...(args.title !== undefined ? { title: args.title } : {}),
      ...(args.source_type !== undefined ? { source_type: args.source_type } : {}),
      ...(args.author !== undefined ? { author: args.author } : {}),
      ...(args.external_image_url !== undefined
        ? { external_image_url: args.external_image_url }
        : {}),
      ...(args.image_local_path !== undefined
        ? { image_local_path: args.image_local_path }
        : {}),
      ...(args.ancestry_source_id !== undefined
        ? { ancestry_source_id: args.ancestry_source_id }
        : {}),
      created_by: ectx.provenance,
      created_at: ectx.ctx.now(),
    };
  },
  targetEntity(): string | null {
    // create_source creates a new entity; no pre-existing target.
    return null;
  },
  apply(tx: TransactionContext, payload: CreateSourcePayload, ctx: ServerContext): void {
    const fm = newFrontmatterBase({
      id: payload.source_id,
      type: 'source',
      schemaVersion: 1,
      now: ctx.now(),
      by: payload.created_by,
    });
    tx.writeEntity('source', {
      frontmatter: {
        ...fm,
        ...(payload.title !== undefined ? { title: payload.title } : {}),
        ...(payload.source_type !== undefined ? { source_type: payload.source_type } : {}),
        ...(payload.author !== undefined ? { author: payload.author } : {}),
        ...(payload.external_image_url !== undefined
          ? { external_image_url: payload.external_image_url }
          : {}),
        ...(payload.image_local_path !== undefined
          ? { image_local_path: payload.image_local_path }
          : {}),
        ...(payload.ancestry_source_id !== undefined
          ? { ancestry_source_id: payload.ancestry_source_id }
          : {}),
      },
      body: payload.title ? `# ${payload.title}\n` : '',
    });
  },
};
