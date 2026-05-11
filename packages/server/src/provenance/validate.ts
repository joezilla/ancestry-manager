import type { AgentProvenance } from '@ancestry-manager/core';
import {
  provenanceProblem,
  type ProblemDetails,
} from '../problem-details.js';

/**
 * The shape every write operation must receive — both HTTP (via headers) and
 * MCP (via the `_provenance` envelope on the tool args) flatten into this.
 */
export interface ProvenanceEnvelope {
  model: string;
  version: string;
  prompt_template_id: string;
}

/**
 * Validate a provenance envelope. Returns the typed envelope on success or
 * a ProblemDetails (`provenance_required`, status 400) on failure.
 *
 * Fail-closed per project-context.md Top 10 Rule 2: any missing field is a
 * 400. We do NOT invent defaults.
 */
export function validateProvenanceEnvelope(
  input: unknown,
  requestId: string,
): ProvenanceEnvelope | ProblemDetails {
  if (!input || typeof input !== 'object') {
    return provenanceProblem(
      requestId,
      'AI provenance envelope is required on write tools (model, version, prompt_template_id).',
    );
  }
  const v = input as Record<string, unknown>;
  const missing: string[] = [];
  if (typeof v.model !== 'string' || v.model.length === 0) missing.push('model');
  if (typeof v.version !== 'string' || v.version.length === 0) missing.push('version');
  if (typeof v.prompt_template_id !== 'string' || v.prompt_template_id.length === 0) {
    missing.push('prompt_template_id');
  }
  if (missing.length > 0) {
    return provenanceProblem(
      requestId,
      `AI provenance fields missing or empty: ${missing.join(', ')}`,
    );
  }
  return {
    model: v.model as string,
    version: v.version as string,
    prompt_template_id: v.prompt_template_id as string,
  };
}

/**
 * Lift the validated envelope into core's AgentProvenance shape so it can be
 * passed straight to `core/staging.stage()`.
 */
export function envelopeToAgentProvenance(env: ProvenanceEnvelope): AgentProvenance {
  return {
    kind: 'agent',
    model: env.model,
    version: env.version,
    prompt_template_id: env.prompt_template_id,
  };
}

/**
 * Extract the provenance envelope from HTTP headers (`x-ai-model`,
 * `x-ai-version`, `x-ai-prompt-template-id`). Returns either a plain object
 * suitable for `validateProvenanceEnvelope` OR a ProblemDetails when any
 * header arrived as an array (ambiguous: F11 — don't silently pick [0]).
 */
export function envelopeFromHeaders(
  headers: Record<string, string | string[] | undefined>,
  requestId: string,
): Record<string, unknown> | import('../problem-details.js').ProblemDetails {
  const keys = ['x-ai-model', 'x-ai-version', 'x-ai-prompt-template-id'] as const;
  for (const k of keys) {
    if (Array.isArray(headers[k])) {
      return provenanceProblem(
        requestId,
        `${k} header arrived with multiple values; ambiguous AI provenance`,
      );
    }
  }
  return {
    model: headers['x-ai-model'],
    version: headers['x-ai-version'],
    prompt_template_id: headers['x-ai-prompt-template-id'],
  };
}
