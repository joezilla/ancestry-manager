import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 12.4 Task 4 — POST /api/create_person: staged by default, direct
 * from the web app (`direct_execute: true`), like every `allowDirect` route.
 *
 * The direct answer is `{person_id, status: 'created'}`: the `AddRelativeModal`
 * "Create new" flow (Story 12.7) chains `update_person_relations(action:'add')`
 * and needs the new person_id back at once. The person's `created_by` is the
 * direct write's provenance (the person for a session, the token for a token
 * with `approve`), never the web's `human-ui` shim.
 *
 * Story 35.10 — one direct-write path: parsing, the branch-write policy (35.3),
 * the request ledger (35.4) and provenance (35.2) live in `registerWriteRoute`.
 */
export function registerCreatePersonRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  registerWriteRoute(app, ctx, registry, 'create_person', {
    allowDirect: true,
    direct: {
      provenanceField: 'created_by',
      summary: (payload) => String(payload['display_name']),
      answer: (payload) => ({ person_id: payload['person_id'], status: 'created' }),
    },
  });
}
