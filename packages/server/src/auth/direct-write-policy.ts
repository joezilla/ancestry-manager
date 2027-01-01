import type { AgentProvenance, Principal } from '@ancestry-manager/core';
import { allowed } from './permissions.js';
import { actingHumanProvenance, actingUsername } from './acting.js';
import { envelopeToAgentProvenance, type ProvenanceEnvelope } from '../provenance/validate.js';

/**
 * Story 35.2 (owner's decision 2027-01-01, ADR-P4 "Direct writes by tokens",
 * IA spec §6.7) — who may change main directly with `direct_execute: true`.
 *
 * No new setting: a personal token's `approve` capability is the switch.
 *   - a person's session (and local mode): yes, the web app's own edits;
 *   - a token with `write` + `approve`: yes, attributed to the token;
 *   - a token with `write` but no `approve`: no — the call is staged for
 *     review, exactly like the same token's MCP write.
 * One rule for HTTP and MCP (MCP never has `direct_execute`; it stages on main).
 */
export function mayWriteMainDirectly(principal: Principal | null | undefined): boolean {
  return principal?.kind !== 'token' || allowed(principal, 'approve');
}

/** The `detail` a write-only token's `direct_execute` call answers with, once staged. */
export const TOKEN_DIRECT_STAGED_DETAIL = "staged for review: this token can't approve, so it can't change main directly";

/**
 * The provenance a token's applied write records: the agent envelope the
 * request carries (`x-ai-*`, required fail-closed) plus the token's user.
 * The commit also names the token (author line + `Via-Token:` trailer).
 */
export function tokenWriteProvenance(envelope: ProvenanceEnvelope): AgentProvenance {
  const user = actingUsername();
  return { ...envelopeToAgentProvenance(envelope), ...(user ? { user } : {}) };
}

/**
 * The provenance of an applied direct write: the person for a session or local
 * mode, the token's agent provenance for a token (never recorded as a person).
 */
export function directWriteProvenance(principal: Principal | null | undefined, envelope: ProvenanceEnvelope): ReturnType<typeof actingHumanProvenance> {
  return principal?.kind === 'token' ? tokenWriteProvenance(envelope) : actingHumanProvenance();
}
