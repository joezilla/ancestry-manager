import { checkFactAttachments } from './conclusion-attachments.js';
import {
  newConclusionId,
  readEntity,
  type TransactionContext,
  validateDateValue,
} from '@ancestry-manager/core';
import {
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';

const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const SOURCE_ID_PATTERN = /^S-[0-9A-HJKMNP-TV-Z]{26}$/;
const EVIDENCE_ID_PATTERN = /^EV-[0-9A-HJKMNP-TV-Z]{26}$/;
const COMPOSITE_EVIDENCE_REF_PATTERN =
  /^S-[0-9A-HJKMNP-TV-Z]{26}#EV-[0-9A-HJKMNP-TV-Z]{26}$/;
const FACT_MAX_LENGTH = 80;
const REASONING_MAX_LENGTH = 10_000;
const EVIDENCE_REFS_MAX = 100;
const CONTROL_CHARS_PATTERN = /[\x00-\x1f]/;

/**
 * Review patch (H9) — per-fact value-shape validators. The spec calls out
 * vital-fact discriminants (born/died/etc. require DateValue), name
 * requires a string, and other facts (event/note/occupation/residence)
 * accept freeform shapes (validated downstream by tx.writeEntity's Ajv
 * pass against conclusion.schema.json's anyOf).
 *
 * Vital facts mirror update_source_metadata.ts:88-135's DateValue shape:
 * exact / circa / before / after / between with `from <= to`.
 */
const DATE_VALUE_FACTS: ReadonlySet<string> = new Set([
  'born',
  'died',
  'baptized',
  'buried',
  'married',
]);
const STRING_VALUE_FACTS: ReadonlySet<string> = new Set(['name']);

const SURETY_VALUES = ['negligible', 'low', 'medium', 'high', 'certain'] as const;
type Surety = (typeof SURETY_VALUES)[number];
const SURETY_RANK: Record<Surety, number> = {
  negligible: 1,
  low: 2,
  medium: 3,
  high: 4,
  certain: 5,
};

export interface CreateConclusionArgs {
  target_entity: string;
  fact: string;
  value: unknown;
  surety: Surety;
  evidence_refs?: string[];
  reasoning?: string;
  qualifiers?: { start_time?: string; end_time?: string };
  preferred?: boolean;
  /** Story 21.5 — media on this fact (AT- ids). */
  attachment_ids?: string[];
}

export interface CreateConclusionPayload {
  conclusion_id: string;
  target_entity: string;
  fact: string;
  value: unknown;
  surety: Surety;
  evidence_refs: string[];
  reasoning?: string;
  qualifiers?: { start_time?: string; end_time?: string };
  preferred: boolean;
  attachment_ids?: string[];
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    target_entity: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    fact: { type: 'string', minLength: 1, maxLength: FACT_MAX_LENGTH },
    value: {},
    surety: { type: 'string', enum: [...SURETY_VALUES] },
    evidence_refs: {
      type: 'array',
      items: { type: 'string', pattern: COMPOSITE_EVIDENCE_REF_PATTERN.source },
      maxItems: 100,
    },
    reasoning: { type: 'string', maxLength: REASONING_MAX_LENGTH },
    qualifiers: {
      type: 'object',
      properties: {
        start_time: { type: 'string' },
        end_time: { type: 'string' },
      },
      additionalProperties: false,
    },
    preferred: { type: 'boolean' },
    attachment_ids: {
      type: 'array',
      items: { type: 'string', pattern: '^AT-[0-9A-HJKMNP-TV-Z]{26}$' },
      uniqueItems: true,
      maxItems: 50,
      description: 'Story 21.5 — media on this fact (AT- ids of existing Attachments, or created in the same _batch_id).',
    },
  },
  required: ['target_entity', 'fact', 'value', 'surety'],
  additionalProperties: false,
};

const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'target_entity',
  'fact',
  'value',
  'surety',
  'evidence_refs',
  'reasoning',
  'qualifiers',
  'preferred',
  'attachment_ids',
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isSurety(value: unknown): value is Surety {
  return typeof value === 'string' && (SURETY_VALUES as readonly string[]).includes(value);
}

/**
 * Story 12.4 Task 6 — create_conclusion.
 *
 * Appends a new Conclusion to a Person's `conclusions[]`. When
 * `preferred: true`, atomically demotes all sibling conclusions with the
 * same `fact` to `preferred: false` in the same write.
 *
 * **Surety-divergence rule (AC6)**: when `evidence_refs` is non-empty AND
 * the new conclusion's surety differs from any cited evidence's surety
 * by >1 step in SURETY_RANK, `reasoning` is required. Resolution walks
 * each cited source's `evidence[]` array; unresolvable refs fail the
 * apply step (the parseArgs stage cannot read sources, so divergence
 * resolution happens at apply-time). parseArgs handles the format
 * validation only.
 */
export const createConclusionOperation: OperationDefinition<
  CreateConclusionArgs,
  CreateConclusionPayload
> = {
  name: 'create_conclusion',
  description:
    "Append a new Conclusion to a Person's conclusions[]. Atomically demotes sibling conclusions on the same fact to preferred:false when preferred:true. Per FR60 the write is staged.",
  argsSchema,
  parseArgs(input, requestId): CreateConclusionArgs | ProblemDetails {
    if (!isPlainObject(input)) {
      return validationProblem(requestId, 'create_conclusion: args must be an object');
    }
    const v = input as Record<string, unknown>;
    for (const k of Object.keys(v)) {
      if (!ALLOWED_KEYS.has(k)) {
        return validationProblem(
          requestId,
          `create_conclusion: unexpected property '${k}' (allowed: ${[...ALLOWED_KEYS].join(', ')})`,
        );
      }
    }
    if (typeof v.target_entity !== 'string' || !PERSON_ID_PATTERN.test(v.target_entity)) {
      return validationProblem(
        requestId,
        'create_conclusion: target_entity must be a Person ID (P-<ULID>)',
      );
    }
    if (typeof v.fact !== 'string' || v.fact.trim().length === 0) {
      return validationProblem(requestId, 'create_conclusion: fact must be a non-empty string');
    }
    if (v.fact.length > FACT_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `create_conclusion: fact exceeds ${FACT_MAX_LENGTH} chars`,
      );
    }
    if (CONTROL_CHARS_PATTERN.test(v.fact)) {
      return validationProblem(
        requestId,
        'create_conclusion: fact must not contain NUL or control characters',
      );
    }
    if (v.value === undefined || v.value === null) {
      return validationProblem(requestId, 'create_conclusion: value is required');
    }
    // Review patch (H9) — per-fact value-shape validation at the boundary.
    if (DATE_VALUE_FACTS.has(v.fact)) {
      if (!isPlainObject(v.value)) {
        return validationProblem(
          requestId,
          `create_conclusion: value for fact '${v.fact}' must be a DateValue object`,
        );
      }
      const dvErr = validateDateValue(v.value, 'value');
      if (dvErr) {
        return validationProblem(
          requestId,
          `create_conclusion: ${dvErr}`,
        );
      }
    } else if (STRING_VALUE_FACTS.has(v.fact)) {
      if (typeof v.value !== 'string' || v.value.trim().length === 0) {
        return validationProblem(
          requestId,
          `create_conclusion: value for fact '${v.fact}' must be a non-empty string`,
        );
      }
    }
    // Other facts (event/note/occupation/residence/religion/baptized…)
    // accept freeform shapes; tx.writeEntity's Ajv pass against
    // conclusion.schema.json catches malformed shapes downstream.
    if (!isSurety(v.surety)) {
      return validationProblem(
        requestId,
        `create_conclusion: surety must be one of ${SURETY_VALUES.join(', ')}`,
      );
    }
    let evidence_refs: string[] = [];
    if (v.evidence_refs !== undefined) {
      if (!Array.isArray(v.evidence_refs)) {
        return validationProblem(requestId, 'create_conclusion: evidence_refs must be an array');
      }
      if (v.evidence_refs.length > EVIDENCE_REFS_MAX) {
        return validationProblem(
          requestId,
          `create_conclusion: evidence_refs exceeds ${EVIDENCE_REFS_MAX} entries`,
        );
      }
      for (let i = 0; i < v.evidence_refs.length; i += 1) {
        const ref = v.evidence_refs[i];
        if (typeof ref !== 'string' || !COMPOSITE_EVIDENCE_REF_PATTERN.test(ref)) {
          return validationProblem(
            requestId,
            `create_conclusion: evidence_refs[${i}] must match S-<ULID>#EV-<ULID>`,
          );
        }
      }
      evidence_refs = v.evidence_refs as string[];
    }
    let reasoning: string | undefined;
    if (v.reasoning !== undefined) {
      if (typeof v.reasoning !== 'string') {
        return validationProblem(requestId, 'create_conclusion: reasoning must be a string');
      }
      // Review patch (LOW): reject empty/whitespace-only reasoning at the
      // boundary; only divergence-rule callers need to know whether it's
      // present. An empty string would have passed the previous check and
      // confused the divergence error message later.
      if (v.reasoning.trim().length === 0) {
        return validationProblem(
          requestId,
          'create_conclusion: reasoning must be a non-empty, non-whitespace string when provided',
        );
      }
      if (v.reasoning.length > REASONING_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `create_conclusion: reasoning exceeds ${REASONING_MAX_LENGTH} chars`,
        );
      }
      reasoning = v.reasoning;
    }
    // Review patch (H10) — when there is no evidence cited AND surety is
    // 'high' or 'certain', require reasoning. Closes the AI-peer footgun
    // where the schema permits "inferences without underlying Evidence"
    // but the conclusion schema's own comment says "typically have low
    // surety." Human curators using direct knowledge (e.g., "gravestone
    // in person") satisfy this by writing a one-line reasoning note.
    if (evidence_refs.length === 0 && (v.surety === 'high' || v.surety === 'certain')) {
      if (!reasoning || reasoning.trim().length === 0) {
        return validationProblem(
          requestId,
          `create_conclusion: reasoning is required when surety is '${v.surety}' and no evidence_refs are cited`,
        );
      }
    }
    let qualifiers: { start_time?: string; end_time?: string } | undefined;
    if (v.qualifiers !== undefined) {
      if (!isPlainObject(v.qualifiers)) {
        return validationProblem(requestId, 'create_conclusion: qualifiers must be an object');
      }
      const q = v.qualifiers;
      const ALLOWED_Q = new Set(['start_time', 'end_time']);
      for (const k of Object.keys(q)) {
        if (!ALLOWED_Q.has(k)) {
          return validationProblem(
            requestId,
            `create_conclusion: qualifiers.${k} is not allowed (only start_time, end_time)`,
          );
        }
      }
      qualifiers = {};
      if (q.start_time !== undefined) {
        if (typeof q.start_time !== 'string') {
          return validationProblem(
            requestId,
            'create_conclusion: qualifiers.start_time must be a string',
          );
        }
        qualifiers.start_time = q.start_time;
      }
      if (q.end_time !== undefined) {
        if (typeof q.end_time !== 'string') {
          return validationProblem(
            requestId,
            'create_conclusion: qualifiers.end_time must be a string',
          );
        }
        qualifiers.end_time = q.end_time;
      }
      // Review patch (MED) — mirror update_source_metadata's
      // `between.from <= between.to` discipline. Reject inverted time
      // bounds so the staged conclusion can't persist a logically
      // impossible date range.
      if (qualifiers.start_time && qualifiers.end_time) {
        if (qualifiers.start_time > qualifiers.end_time) {
          return validationProblem(
            requestId,
            'create_conclusion: qualifiers.start_time must be <= end_time',
          );
        }
      }
    }
    let preferred = false;
    if (v.preferred !== undefined) {
      if (typeof v.preferred !== 'boolean') {
        return validationProblem(requestId, 'create_conclusion: preferred must be a boolean');
      }
      preferred = v.preferred;
    }
    let attachment_ids: string[] | undefined;
    if (v.attachment_ids !== undefined) {
      if (!Array.isArray(v.attachment_ids) || v.attachment_ids.length > 50) {
        return validationProblem(requestId, 'create_conclusion: attachment_ids must be an array of at most 50 AT- ids');
      }
      for (const [i, id] of v.attachment_ids.entries()) {
        if (typeof id !== 'string' || !/^AT-[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) {
          return validationProblem(requestId, `create_conclusion: attachment_ids[${i}] must match AT-<ULID>`);
        }
      }
      if (new Set(v.attachment_ids).size !== v.attachment_ids.length) {
        return validationProblem(requestId, 'create_conclusion: duplicate attachment_ids');
      }
      if (v.attachment_ids.length > 0) attachment_ids = v.attachment_ids as string[];
    }
    return {
      target_entity: v.target_entity,
      fact: v.fact,
      value: v.value,
      surety: v.surety,
      evidence_refs,
      ...(attachment_ids !== undefined ? { attachment_ids } : {}),
      ...(reasoning !== undefined ? { reasoning } : {}),
      ...(qualifiers !== undefined ? { qualifiers } : {}),
      preferred,
    };
  },
  buildPayload(args, ectx: OperationExecutionCtx): CreateConclusionPayload {
    return {
      conclusion_id: newConclusionId(),
      target_entity: args.target_entity,
      fact: args.fact,
      value: args.value,
      surety: args.surety,
      evidence_refs: args.evidence_refs ?? [],
      ...(args.reasoning !== undefined ? { reasoning: args.reasoning } : {}),
      ...(args.qualifiers !== undefined ? { qualifiers: { ...args.qualifiers } } : {}),
      preferred: args.preferred ?? false,
      ...(args.attachment_ids !== undefined ? { attachment_ids: args.attachment_ids } : {}),
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  async validateAsync(args, ectx) {
    return checkFactAttachments('create_conclusion', args.attachment_ids, ectx);
  },
  targetEntity(args): string {
    return args.target_entity;
  },
  async apply(
    tx: TransactionContext,
    payload: CreateConclusionPayload,
    ctx: ServerContext,
  ): Promise<void> {
    // Surety-divergence enforcement at apply-time (parseArgs can't read
    // source files). If evidence_refs is non-empty, resolve each cited
    // evidence's surety and compare to this conclusion's surety.
    if (payload.evidence_refs.length > 0) {
      const maxDivergence = await computeMaxSuretyDivergence(
        ctx,
        payload.evidence_refs,
        payload.surety,
      );
      if (maxDivergence > 1 && (!payload.reasoning || payload.reasoning.trim().length === 0)) {
        throw new Error(
          `create_conclusion.apply: surety '${payload.surety}' differs from cited evidence by ${maxDivergence} steps; reasoning is required`,
        );
      }
    }
    const person = await readEntity(ctx.dataRepoRoot, 'person', payload.target_entity);
    const fm = person.frontmatter as {
      conclusions?: Array<Record<string, unknown>>;
      [k: string]: unknown;
    };
    const conclusions = fm.conclusions ?? [];
    const now = ctx.now();
    // Atomic preferred-flip: if the new conclusion is preferred, demote
    // every sibling on the same fact to preferred:false.
    const updatedConclusions = payload.preferred
      ? conclusions.map((c) =>
          c.fact === payload.fact && c.preferred === true
            ? { ...c, preferred: false, updated: now, updated_by: actingHumanProvenance() }
            : c,
        )
      : conclusions;
    const newConclusion = {
      id: payload.conclusion_id,
      fact: payload.fact,
      value: payload.value,
      surety: payload.surety,
      evidence_refs: payload.evidence_refs,
      ...(payload.attachment_ids !== undefined ? { attachment_ids: payload.attachment_ids } : {}),
      ...(payload.reasoning !== undefined ? { reasoning: payload.reasoning } : {}),
      ...(payload.qualifiers !== undefined ? { qualifiers: payload.qualifiers } : {}),
      preferred: payload.preferred,
      created: now,
      created_by: actingHumanProvenance(),
      updated: now,
      updated_by: actingHumanProvenance(),
    };
    tx.writeEntity('person', {
      frontmatter: {
        ...person.frontmatter,
        conclusions: [...updatedConclusions, newConclusion],
        updated: now,
        updated_by: actingHumanProvenance(),
      },
      body: person.body,
    });
  },
};

/**
 * Walk the cited evidence refs and compute the maximum surety divergence
 * (in SURETY_RANK steps) between the conclusion's surety and any cited
 * evidence row's surety. Unresolvable refs (source not found OR evidence
 * id not present in source.evidence[]) throw — surety-divergence
 * enforcement requires being able to read the cited evidence.
 */
async function computeMaxSuretyDivergence(
  ctx: ServerContext,
  evidenceRefs: string[],
  conclusionSurety: Surety,
): Promise<number> {
  let maxDelta = 0;
  // Cache source reads to avoid re-reading the same source for multiple
  // evidence refs against it.
  const sourceCache = new Map<string, Record<string, unknown>>();
  for (const ref of evidenceRefs) {
    const [sourceId, evidenceFrag] = ref.split('#');
    if (!sourceId || !evidenceFrag) {
      throw new Error(`create_conclusion.apply: malformed evidence_ref '${ref}'`);
    }
    if (!SOURCE_ID_PATTERN.test(sourceId)) {
      throw new Error(`create_conclusion.apply: invalid source id in evidence_ref '${ref}'`);
    }
    if (!EVIDENCE_ID_PATTERN.test(evidenceFrag)) {
      throw new Error(
        `create_conclusion.apply: invalid evidence id in evidence_ref '${ref}'`,
      );
    }
    let sourceFm = sourceCache.get(sourceId);
    if (!sourceFm) {
      const sourceEntity = await readEntity(ctx.dataRepoRoot, 'source', sourceId);
      sourceFm = sourceEntity.frontmatter as Record<string, unknown>;
      sourceCache.set(sourceId, sourceFm);
    }
    const evidence = (sourceFm.evidence as Array<Record<string, unknown>> | undefined) ?? [];
    const row = evidence.find((e) => e.id === evidenceFrag);
    if (!row) {
      throw new Error(
        `create_conclusion.apply: evidence ${evidenceFrag} not found in source ${sourceId}`,
      );
    }
    const evidenceSurety = row.surety;
    if (!isSurety(evidenceSurety)) {
      throw new Error(
        `create_conclusion.apply: evidence ${evidenceFrag} has missing or invalid surety`,
      );
    }
    const delta = Math.abs(SURETY_RANK[conclusionSurety] - SURETY_RANK[evidenceSurety]);
    if (delta > maxDelta) maxDelta = delta;
  }
  return maxDelta;
}
