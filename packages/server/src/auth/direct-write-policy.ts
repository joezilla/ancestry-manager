import { principalUsername, type AgentProvenance, type Principal } from '@ancestry-manager/core';
import { allowed } from './permissions.js';
import { actingHumanProvenance, actingUsername, runWithWriteProvenance } from './acting.js';
import { envelopeFromHeaders, envelopeToAgentProvenance, validateProvenanceEnvelope, type ProvenanceEnvelope } from '../provenance/validate.js';
import { ERROR_TYPES, isProblemDetails, problem, type ProblemDetails } from '../problem-details.js';

/**
 * Story 35.2 (owner's decision 2027-01-01, ADR-P4 "Direct writes by tokens",
 * IA spec §6.7) — who may change main directly, and how a token's writes are
 * recorded. The one place this rule lives (Story 35.3 builds on it).
 *
 * No new setting: a personal token's `approve` capability is the switch.
 *   - a person's session (and local mode): yes, the web app's own edits;
 *   - a token with `write` + `approve`: yes, attributed to the token;
 *   - a token with `write` but no `approve`: no — a `direct_execute` call is
 *     staged for review, exactly like the same token's MCP write, and deleting
 *     records (web-only by design, no MCP delete tools) is refused.
 * Writes that have no staged form (to-dos, saved views, smart groups, uploads)
 * stay direct for tokens, as they are for agents over MCP.
 *
 * Every write a token makes (direct, staged, approved, on a branch) is
 * recorded as the token (agent provenance + `user`), never as a person.
 */
export function mayWriteMainDirectly(principal: Principal | null | undefined): boolean {
  if (!principal) return false;
  if (principal.kind === 'token') return allowed(principal, 'approve');
  // Review 35.2 — an allow-list: a share link, or a principal kind added later, never writes main directly.
  return principal.kind === 'user' || principal.kind === 'local';
}

/** The `detail` a write-only token's `direct_execute` call answers with, once staged. */
export const TOKEN_DIRECT_STAGED_DETAIL = "staged for review: this token can't approve, so it can't change main directly";

/**
 * Review 35.2 — the agent provenance a token's write records when the call
 * names no agent (no or incomplete `x-ai-*` headers: to-dos, deletes,
 * approvals over HTTP or MCP) or names the web app's `human-ui` shim, which
 * stands for a person only under a session. The commit also names the token
 * (author line + `Via-Token:` trailer).
 */
export const TOKEN_PROVENANCE = Object.freeze({ model: 'personal-token', version: '1', prompt_template_id: 'personal-token-v1' });

const HUMAN_UI_MODEL = 'human-ui';

/**
 * The provenance a token's write records: the agent envelope the call carries
 * (`x-ai-*` or MCP `_provenance`) plus the token's user; `TOKEN_PROVENANCE`
 * when it carries none or the `human-ui` shim. A fresh object on every call.
 */
export function tokenWriteProvenance(envelope?: ProvenanceEnvelope | null, principal?: Principal): AgentProvenance {
  const user = principal ? principalUsername(principal) : actingUsername();
  const base: AgentProvenance =
    envelope && envelope.model !== HUMAN_UI_MODEL ? envelopeToAgentProvenance(envelope) : { kind: 'agent', ...TOKEN_PROVENANCE };
  return { ...base, ...(user ? { user } : {}) };
}

/**
 * The provenance of an applied direct write: the person for a session or local
 * mode, the token's agent provenance for a token (never recorded as a person).
 */
export function directWriteProvenance(principal: Principal | null | undefined, envelope: ProvenanceEnvelope): ReturnType<typeof actingHumanProvenance> {
  return principal?.kind === 'token' ? tokenWriteProvenance(envelope) : actingHumanProvenance();
}

/**
 * Review 35.2 — the provenance an operation's `buildPayload` sees on the
 * direct path (the `created_by` of attachments, links, notes…): a token's
 * carries its `user`, as the staged path's does. A session keeps its envelope.
 */
export function directExecutionProvenance(principal: Principal | null | undefined, envelope: ProvenanceEnvelope): AgentProvenance {
  return principal?.kind === 'token' ? tokenWriteProvenance(envelope) : envelopeToAgentProvenance(envelope);
}

/** A valid agent envelope, or null (absent or incomplete: the token's own provenance is used). */
function envelopeOrNull(raw: unknown, requestId: string): ProvenanceEnvelope | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.model === undefined && r.version === undefined && r.prompt_template_id === undefined) return null;
  const env = validateProvenanceEnvelope(r, requestId);
  return isProblemDetails(env) ? null : env;
}

/**
 * Review 35.2 — run a token's HTTP request (`app.ts`) or MCP tool call
 * (`mcp-tools/register.ts`) so that every write it makes is recorded as the
 * token: operations that stamp `actingHumanProvenance()` (in `apply`, during
 * approvals and payload edits, to-dos, saved views, smart groups, deletes)
 * answer the token's agent provenance. Anyone else runs `fn` unchanged.
 */
export function runAsTokenWrite<T>(principal: Principal | null | undefined, rawEnvelope: unknown, requestId: string, fn: () => T): T {
  if (principal?.kind !== 'token') return fn();
  return runWithWriteProvenance(tokenWriteProvenance(envelopeOrNull(rawEnvelope, requestId), principal), fn);
}

/** The `x-ai-*` headers of an HTTP request as a raw envelope for `runAsTokenWrite` (null when ambiguous). */
export function rawEnvelopeFromHeaders(headers: Record<string, string | string[] | undefined>, requestId: string): unknown {
  const raw = envelopeFromHeaders(headers, requestId);
  return isProblemDetails(raw) ? null : raw;
}

/**
 * Review 35.2 (the owner's rule on routes with no staged form) — deleting
 * records is web-only by design (no MCP delete tools), so over HTTP a token
 * needs `approve` to delete. Saved views and smart groups are lists, not
 * records, and stay open to `write` like their create and update routes.
 */
const TOKEN_DELETE_WITHOUT_APPROVE = new Set(['/api/saved_views/:id', '/api/smart_groups/:id']);

export function tokenDeleteRefusal(principal: Principal | null | undefined, method: string, routeUrl: string, capability: string | undefined, requestId: string): ProblemDetails | null {
  if (principal?.kind !== 'token' || method.toUpperCase() !== 'DELETE' || capability !== 'write') return null;
  if (TOKEN_DELETE_WITHOUT_APPROVE.has(routeUrl) || mayWriteMainDirectly(principal)) return null;
  return problem({
    type: ERROR_TYPES.forbidden,
    title: 'Forbidden',
    status: 403,
    detail: "This token can't approve, so it can't delete records. Delete in the app, or use a token that can approve.",
    requestId,
  });
}
