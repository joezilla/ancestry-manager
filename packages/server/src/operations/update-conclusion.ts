import { readEntity, type TransactionContext } from '@ancestry-manager/core';
import { checkFactAttachments } from './conclusion-attachments.js';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';

const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const CONCLUSION_ID_PATTERN = /^CO-[0-9A-HJKMNP-TV-Z]{26}$/;
const REASONING_MAX_LENGTH = 10_000;
const ATTACHMENT_ID_PATTERN = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
const EVIDENCE_REF_PATTERN = /^S-[0-9A-HJKMNP-TV-Z]{26}#EV-[0-9A-HJKMNP-TV-Z]{26}$/;
const ATTACHMENT_IDS_MAX = 50;
const EVIDENCE_REFS_MAX = 100;
/** Serialized size cap for value_patch (descriptions are long, but bounded). */
const VALUE_PATCH_MAX_BYTES = 50_000;
/** Reference keys in a value that must keep their id shape. */
const VALUE_REF_PATTERNS: Record<string, RegExp> = {
  place_ref: /^PL-[0-9A-HJKMNP-TV-Z]{26}$/,
  spouse_ref: /^P-[0-9A-HJKMNP-TV-Z]{26}$/,
};

export interface UpdateConclusionArgs {
  entity_id: string; // Person ID
  conclusion_id: string;
  /** Optional new reasoning text. At least one of `reasoning` / `preferred` must be supplied. */
  reasoning?: string;
  /**
   * Story 12.5 AC12 — optional preferred toggle. When `true`, atomically
   * demotes sibling conclusions on the same `fact` to `preferred: false`
   * in the same write (mirrors Story 12.4's `create_conclusion` atomic-flip).
   * When `false`, just patches this conclusion's preferred field.
   */
  preferred?: boolean;
  /**
   * Story 21.5 — shallow merge into the conclusion's object value: each key
   * is set; a key set to null is removed. The value must be an object (or
   * absent). e.g. { "description": "…", "title": "Bank founder" }.
   */
  value_patch?: Record<string, unknown>;
  /** Story 21.5 — media on this fact (AT- ids); replaces the list, [] clears it. */
  attachment_ids?: string[];
  /** Story 21.5 — the evidence citations; replaces the list. */
  evidence_refs?: string[];
}

export interface UpdateConclusionPayload {
  entity_id: string;
  conclusion_id: string;
  reasoning?: string;
  preferred?: boolean;
  value_patch?: Record<string, unknown>;
  attachment_ids?: string[];
  evidence_refs?: string[];
  /** The provenance of the proposer (Story 2.6 sends "human-shaped" agent provenance). */
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    entity_id: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    conclusion_id: { type: 'string', pattern: CONCLUSION_ID_PATTERN.source },
    reasoning: { type: 'string', minLength: 1, maxLength: REASONING_MAX_LENGTH },
    preferred: { type: 'boolean' },
    value_patch: {
      type: 'object',
      description:
        "Shallow merge into the fact's value object: keys are set, a key set to null is removed. Common keys: date, place_text, place_ref (PL-…), title (custom event name), description (the fact's text), value (plain text), spouse, spouse_ref (P-…).",
      additionalProperties: true,
    },
    attachment_ids: {
      type: 'array',
      items: { type: 'string', pattern: ATTACHMENT_ID_PATTERN.source },
      uniqueItems: true,
      maxItems: ATTACHMENT_IDS_MAX,
      description: 'Media on this fact (AT- ids of existing Attachments, or created in the same _batch_id). Replaces the list; [] clears it.',
    },
    evidence_refs: {
      type: 'array',
      items: { type: 'string', pattern: EVIDENCE_REF_PATTERN.source },
      uniqueItems: true,
      maxItems: EVIDENCE_REFS_MAX,
      description: 'Evidence citations (S-…#EV-…). Replaces the list.',
    },
  },
  required: ['entity_id', 'conclusion_id'],
  additionalProperties: false,
};

/**
 * Story 2.6 — the FIRST write path through the SPA. Updates a Person
 * Conclusion's `reasoning` field. Per FR60 (no silent autocorrect): writes
 * through `core/withTransaction`, stages by default, requires explicit
 * approve via `approve_staged_write`.
 *
 * Story 12.5 AC12 — extended to support an optional `preferred` toggle
 * with atomic-flip semantics. The edit page (Story 12.5) uses this to
 * mark a sibling conclusion as preferred without going through the
 * create-then-demote-old workflow. At least one of `reasoning` /
 * `preferred` must be supplied per request.
 *
 * **Provenance discipline:** the operation execution layer assumes
 * `AgentProvenance` shape throughout (see `server/src/operations/execute.ts`).
 * For v0.5 human edits the SPA sends "human-shaped" agent provenance headers
 * (`x-ai-model: human-ui` / `x-ai-version: 1` / `x-ai-prompt-template-id:
 * spa-reasoning-edit-v1`). The staged file records this as the proposer.
 * Future Epic 7 story will refactor the operations layer to natively
 * distinguish human vs agent provenance.
 */
export const updateConclusionOperation: OperationDefinition<
  UpdateConclusionArgs,
  UpdateConclusionPayload
> = {
  name: 'update_conclusion',
  description:
    "Update a Person Conclusion (a fact): reasoning, preferred flag, its value (value_patch: shallow merge, null removes a key — e.g. add a description or title), its media (attachment_ids) and its citations (evidence_refs). Per FR60, writes are staged; approve via approve_staged_write. When preferred:true, atomically demotes sibling conclusions on the same fact to preferred:false in the same write.",
  argsSchema,
  parseArgs(input, requestId): UpdateConclusionArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(requestId, 'update_conclusion: args must be an object');
    }
    const v = input as Record<string, unknown>;
    // Story 2.6 review patch P14: reject extra properties (matches the
    // declared `argsSchema.additionalProperties: false`).
    const ALLOWED_KEYS = new Set([
      'entity_id',
      'conclusion_id',
      'reasoning',
      'preferred',
      'value_patch',
      'attachment_ids',
      'evidence_refs',
    ]);
    for (const k of Object.keys(v)) {
      if (!ALLOWED_KEYS.has(k)) {
        return validationProblem(
          requestId,
          `update_conclusion: unexpected property '${k}' (allowed: ${[...ALLOWED_KEYS].join(', ')})`,
        );
      }
    }
    if (typeof v.entity_id !== 'string' || !PERSON_ID_PATTERN.test(v.entity_id)) {
      return validationProblem(
        requestId,
        'update_conclusion: entity_id must be a valid Person ID (P-<ULID>)',
      );
    }
    if (typeof v.conclusion_id !== 'string' || !CONCLUSION_ID_PATTERN.test(v.conclusion_id)) {
      return validationProblem(
        requestId,
        'update_conclusion: conclusion_id must match CO-<ULID>',
      );
    }
    // Story 12.5 AC12: at least one of reasoning / preferred must be supplied.
    const hasReasoning = v.reasoning !== undefined;
    const hasPreferred = v.preferred !== undefined;
    if (
      !hasReasoning &&
      !hasPreferred &&
      v.value_patch === undefined &&
      v.attachment_ids === undefined &&
      v.evidence_refs === undefined
    ) {
      return validationProblem(
        requestId,
        'update_conclusion: supply at least one of reasoning, preferred, value_patch, attachment_ids, evidence_refs',
      );
    }
    let value_patch: Record<string, unknown> | undefined;
    if (v.value_patch !== undefined) {
      if (v.value_patch === null || typeof v.value_patch !== 'object' || Array.isArray(v.value_patch)) {
        return validationProblem(requestId, 'update_conclusion: value_patch must be an object');
      }
      const patch = v.value_patch as Record<string, unknown>;
      if (Object.keys(patch).length === 0) {
        return validationProblem(requestId, 'update_conclusion: value_patch is empty');
      }
      if (JSON.stringify(patch).length > VALUE_PATCH_MAX_BYTES) {
        return validationProblem(requestId, `update_conclusion: value_patch exceeds ${VALUE_PATCH_MAX_BYTES} characters`);
      }
      for (const [k, val] of Object.entries(patch)) {
        const re = VALUE_REF_PATTERNS[k];
        if (re && val !== null && (typeof val !== 'string' || !re.test(val))) {
          return validationProblem(requestId, `update_conclusion: value_patch.${k} must match ${re.source} (or null to remove)`);
        }
        if ((k === 'description' || k === 'title' || k === 'value' || k === 'place_text' || k === 'spouse') && val !== null && typeof val !== 'string') {
          return validationProblem(requestId, `update_conclusion: value_patch.${k} must be a string (or null to remove)`);
        }
      }
      value_patch = patch;
    }
    const idList = (
      key: 'attachment_ids' | 'evidence_refs',
      re: RegExp,
      max: number,
    ): string[] | ProblemDetails | undefined => {
      const raw = v[key];
      if (raw === undefined) return undefined;
      if (!Array.isArray(raw)) return validationProblem(requestId, `update_conclusion: ${key} must be an array`);
      if (raw.length > max) return validationProblem(requestId, `update_conclusion: ${key} exceeds ${max} entries`);
      for (const [i, x] of raw.entries()) {
        if (typeof x !== 'string' || !re.test(x)) {
          return validationProblem(requestId, `update_conclusion: ${key}[${i}] must match ${re.source}`);
        }
      }
      if (new Set(raw).size !== raw.length) return validationProblem(requestId, `update_conclusion: duplicate ${key}`);
      return raw as string[];
    };
    const attachment_ids = idList('attachment_ids', ATTACHMENT_ID_PATTERN, ATTACHMENT_IDS_MAX);
    if (attachment_ids && !Array.isArray(attachment_ids)) return attachment_ids;
    const evidence_refs = idList('evidence_refs', EVIDENCE_REF_PATTERN, EVIDENCE_REFS_MAX);
    if (evidence_refs && !Array.isArray(evidence_refs)) return evidence_refs;
    let reasoning: string | undefined;
    if (hasReasoning) {
      // Story 2.6 review patch P13: reject whitespace-only reasoning when supplied.
      if (typeof v.reasoning !== 'string' || v.reasoning.trim().length === 0) {
        return validationProblem(
          requestId,
          'update_conclusion: reasoning (when supplied) must be a non-empty, non-whitespace string',
        );
      }
      if (v.reasoning.length > REASONING_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `update_conclusion: reasoning exceeds ${REASONING_MAX_LENGTH} chars`,
        );
      }
      reasoning = v.reasoning;
    }
    let preferred: boolean | undefined;
    if (hasPreferred) {
      if (typeof v.preferred !== 'boolean') {
        return validationProblem(
          requestId,
          'update_conclusion: preferred must be a boolean when supplied',
        );
      }
      preferred = v.preferred;
    }
    return {
      entity_id: v.entity_id,
      conclusion_id: v.conclusion_id,
      ...(reasoning !== undefined ? { reasoning } : {}),
      ...(preferred !== undefined ? { preferred } : {}),
      ...(value_patch !== undefined ? { value_patch } : {}),
      ...(attachment_ids !== undefined ? { attachment_ids: attachment_ids as string[] } : {}),
      ...(evidence_refs !== undefined ? { evidence_refs: evidence_refs as string[] } : {}),
    };
  },
  buildPayload(args, ectx: OperationExecutionCtx): UpdateConclusionPayload {
    return {
      entity_id: args.entity_id,
      conclusion_id: args.conclusion_id,
      ...(args.reasoning !== undefined ? { reasoning: args.reasoning } : {}),
      ...(args.preferred !== undefined ? { preferred: args.preferred } : {}),
      ...(args.value_patch !== undefined ? { value_patch: args.value_patch } : {}),
      ...(args.attachment_ids !== undefined ? { attachment_ids: args.attachment_ids } : {}),
      ...(args.evidence_refs !== undefined ? { evidence_refs: args.evidence_refs } : {}),
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  async validateAsync(args, ectx): Promise<ProblemDetails | null> {
    // The conclusion must exist, and a value_patch needs an object value.
    let conclusion: { value?: unknown } | undefined;
    try {
      const person = await readEntity(ectx.ctx.dataRepoRoot, 'person', args.entity_id);
      const list = (person.frontmatter as { conclusions?: Array<{ id: string; value?: unknown }> }).conclusions ?? [];
      conclusion = list.find((c) => c.id === args.conclusion_id);
    } catch {
      return validationProblem(ectx.requestId, `update_conclusion: person ${args.entity_id} not found`);
    }
    if (!conclusion) {
      return validationProblem(ectx.requestId, `update_conclusion: conclusion ${args.conclusion_id} not found on ${args.entity_id}`);
    }
    if (args.value_patch && !isPatchable(conclusion.value)) {
      return validationProblem(
        ectx.requestId,
        `update_conclusion: value_patch needs an object value, but ${args.conclusion_id} has a ${typeof conclusion.value} value (or a date value)`,
      );
    }
    const attErr = await checkFactAttachments('update_conclusion', args.attachment_ids, ectx);
    if (attErr) return attErr;
    return null;
  },
  targetEntity(args): string {
    return args.entity_id;
  },
  async apply(
    tx: TransactionContext,
    payload: UpdateConclusionPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const entity = await readEntity(ctx.dataRepoRoot, 'person', payload.entity_id);
    const fm = entity.frontmatter as {
      conclusions?: Array<{ id: string; fact?: string; preferred?: boolean; reasoning?: string; [k: string]: unknown }>;
    };
    const conclusions = fm.conclusions ?? [];
    const idx = conclusions.findIndex((c) => c.id === payload.conclusion_id);
    if (idx < 0) {
      // No silent autocorrect (Top-10 Rule 7) — refuse the apply.
      throw new Error(
        `update_conclusion.apply: conclusion_id ${payload.conclusion_id} not found in person ${payload.entity_id}`,
      );
    }
    const target = conclusions[idx]!;
    const now = ctx.now();
    // Story 12.5 AC12 — atomic preferred-flip. When the patch sets
    // preferred:true, demote every sibling conclusion on the same fact
    // that is currently preferred. Mirrors Story 12.4 create-conclusion's
    // logic at create-conclusion.ts:303-309.
    let updatedConclusions = conclusions.map((c, i) => {
      if (i === idx) {
        // Story 2.6 review patch P7: bump the Conclusion's own updated/updated_by
        // so the per-Conclusion audit trail reflects this edit. Conclusion
        // schema lists these as required; without the bump, schema validation
        // could reject the apply step on schema-strict data.
        const next: Record<string, unknown> = {
          ...c,
          ...(payload.reasoning !== undefined ? { reasoning: payload.reasoning } : {}),
          ...(payload.preferred !== undefined ? { preferred: payload.preferred } : {}),
          updated: now,
          updated_by: actingHumanProvenance(),
        };
        if (payload.value_patch) {
          if (!isPatchable(c.value)) {
            throw new Error(`update_conclusion.apply: ${payload.conclusion_id} value is not an object; cannot apply value_patch`);
          }
          const merged: Record<string, unknown> = { ...((c.value as Record<string, unknown>) ?? {}) };
          for (const [k, val] of Object.entries(payload.value_patch)) {
            if (val === null) delete merged[k];
            else merged[k] = val;
          }
          next.value = merged;
        }
        if (payload.attachment_ids !== undefined) {
          if (payload.attachment_ids.length === 0) delete next.attachment_ids;
          else next.attachment_ids = payload.attachment_ids;
        }
        if (payload.evidence_refs !== undefined) next.evidence_refs = payload.evidence_refs;
        return next as typeof c;
      }
      return c;
    });
    if (payload.preferred === true) {
      const targetFact = target.fact;
      // Review patch (Edge H7) — guard against legacy data that has
      // conclusions without a `fact` field. The schema requires fact,
      // but apply-time defense ensures we never silently demote
      // unrelated fact-less siblings when targetFact is undefined.
      if (typeof targetFact !== 'string' || targetFact.length === 0) {
        throw new Error(
          `update_conclusion.apply: conclusion ${payload.conclusion_id} has no fact; cannot atomic-flip preferred`,
        );
      }
      updatedConclusions = updatedConclusions.map((c, i) => {
        if (i !== idx && c.fact === targetFact && c.preferred === true) {
          return {
            ...c,
            preferred: false,
            updated: now,
            updated_by: actingHumanProvenance(),
          };
        }
        return c;
      });
    }
    tx.writeEntity('person', {
      frontmatter: {
        ...entity.frontmatter,
        conclusions: updatedConclusions,
        updated: now, // Same timestamp as the conclusion's `updated` for consistency.
        // Approval is human-initiated regardless of who proposed; the staged
        // file records the proposer via `proposed_by`. Mirrors create-note's
        // approach.
        updated_by: actingHumanProvenance(),
      },
      body: entity.body,
    });
  },
};

/** A value value_patch can merge into: absent, or a plain object that isn't a DateValue. */
function isPatchable(value: unknown): boolean {
  if (value === undefined) return true;
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !('precision' in (value as object));
}

