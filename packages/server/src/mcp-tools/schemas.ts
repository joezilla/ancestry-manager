/**
 * Schema pieces every MCP tool table entry shares: the provenance envelope, the
 * idempotency key, the branch argument and the write-tool input schema built
 * from a registry operation's argsSchema.
 */

/** The AI provenance envelope, required on every write tool (project-context Top 10 Rule 2). */
export const PROVENANCE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  description:
    'AI provenance envelope (REQUIRED on every write tool). Per project-context Top 10 Rule 2.',
  properties: {
    model: { type: 'string', minLength: 1 },
    version: { type: 'string', minLength: 1 },
    prompt_template_id: { type: 'string', minLength: 1 },
  },
  required: ['model', 'version', 'prompt_template_id'],
  additionalProperties: false,
};

/**
 * Published so agents know retries are safe. Without it in the schema (which
 * sets additionalProperties:false) strict clients strip the field and every
 * retry stages a duplicate.
 */
export const REQUEST_ID_SCHEMA = {
  type: 'string',
  pattern: '^[0-9A-HJKMNP-TV-Z]{26}$',
  description:
    'Optional idempotency key: a fresh ULID per logical write. Retrying with the same _request_id and the same arguments returns the original result instead of staging a duplicate; reusing it with different arguments is refused (409). Omit it and the server mints one, so a retry after a dropped connection would stage a second copy.',
} as const;

/** Groups a registry write with others in a batch (start_batch's batch_id). */
export const BATCH_ID_SCHEMA = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,100}$' } as const;

/** Every tool takes an optional `branch` (default main), appended to its published schema. */
export const BRANCH_ARG_SCHEMA = {
  type: 'string',
  maxLength: 200,
  description: 'Branch to work on (default main). See list_branches.',
} as const;

/** A registry operation's tool schema: its own argsSchema plus the MCP extensions, `_provenance` required. */
export function buildWriteInputSchema(argsSchema: Record<string, unknown>): Record<string, unknown> {
  const properties = {
    ...((argsSchema.properties as Record<string, unknown>) ?? {}),
    _provenance: PROVENANCE_SCHEMA,
    _batch_id: BATCH_ID_SCHEMA,
    _request_id: REQUEST_ID_SCHEMA,
  };
  const requiredArr = Array.isArray(argsSchema.required) ? [...(argsSchema.required as string[])] : [];
  if (!requiredArr.includes('_provenance')) requiredArr.push('_provenance');
  return {
    type: 'object',
    properties,
    required: requiredArr,
    additionalProperties: false,
  };
}

/** Adds the `branch` argument to a tool's schema (a copy: schema objects may be shared). */
export function withBranchArg(inputSchema: Record<string, unknown>): Record<string, unknown> {
  const schema = inputSchema as { properties?: Record<string, unknown> };
  return { ...schema, properties: { ...(schema.properties ?? {}), branch: BRANCH_ARG_SCHEMA } };
}
