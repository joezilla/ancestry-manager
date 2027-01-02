import { DIFF_ENTITY_TYPES, DIFF_STATUS_KINDS, getProcessedRequest, recordProcessedRequest, type SnapshotProvenance } from '@otlet/core';
import type { ServerContext } from '../context.js';
import { actingPrincipal } from '../auth/acting.js';
import { refProvenance } from '../auth/direct-write-policy.js';
import { requestFingerprint } from '../operations/execute.js';
import { ERROR_TYPES, isProblemDetails, problem, validationProblem } from '../problem-details.js';
import { validateProvenanceEnvelope, type ProvenanceEnvelope } from '../provenance/validate.js';
import { executeDiffEntity, executeGetBranchChanges } from '../routes/diff.js';
import { executeCreateSnapshot, executeListSnapshots } from '../routes/snapshots.js';
import { executeDiscardBranch, executeOpenBranch, executeRequestReview, listBranches } from '../routes/branches.js';
import { executeListMerges, executeMergeBranch, executeUndoMerge, executeUpdateBranch } from '../routes/branch-merge.js';
import { PROVENANCE_SCHEMA, REQUEST_ID_SCHEMA } from './schemas.js';
import { withProvenance, type BranchRule, type ToolCall, type ToolDef, type ToolEntry } from './tool-entry.js';

/**
 * The branch and snapshot tools (git-refs-spec §4–§11). All are main-only: they
 * take the refs they act on as arguments (`name`, `from`, `to`, `at`) and never
 * run in a branch lease; the ones that change a ref ask the branch-write policy
 * in their executors (MCP_WRITE_POLICY `named`).
 */
const BRANCH_TOOL_DEFS: ToolDef[] = [
  {
    name: 'list_branches',
    description:
      'List the branches of the archive: main (the research) first, then the others, each with its title, purpose, kind (ai, plain…), who opened it, how many changes it has that main lacks (ahead) and main has that it lacks (behind), whether review was requested, proposals still waiting on it, and whether it is open now. Pass a branch name as `branch` to any other tool to read or write on it. review_requested: true lists only the branches waiting for review (they appear in the researcher\'s review queue beside proposals; decide one record by record with merge_branch).',
    inputSchema: {
      type: 'object',
      properties: { review_requested: { type: 'boolean', description: 'true: only branches whose review was requested and that have not changed since; false: the other branches. Either way main is left out.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'diff_entity',
    description:
      'Compare one record (person, source, place…) between two points of the archive, field by field, with the notes as line changes. `from` and `to` each take main, a branch name, a snapshot tag (snap/…) or a commit SHA. The answer is added, deleted, modified, moved (same content, new folder) or unchanged, with `names` for the records it mentions. The branch argument is not used here; pass refs.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', maxLength: 40, description: 'Record id, e.g. P-…' },
        from: { type: 'string', maxLength: 250, description: 'main, a branch, snap/<slug>, or a commit SHA.' },
        to: { type: 'string', maxLength: 250, description: 'main, a branch, snap/<slug>, or a commit SHA.' },
      },
      required: ['id', 'from', 'to'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_branch_changes',
    description:
      'What a branch changed, compared with where it left main: counts per record type, all changed ids and each record\'s kind (summary.status: added, modified or deleted; first page), then the changes field by field, a page at a time. Pass the returned next_cursor to get the next page. `kinds` keeps only added, modified or deleted records (e.g. kinds: ["deleted"] lists what the branch deleted, with each record\'s name). The branch argument is not used here; pass the branch as `name`.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 200, description: 'The branch (not main).' },
        types: { type: 'array', items: { type: 'string', enum: [...DIFF_ENTITY_TYPES] }, maxItems: DIFF_ENTITY_TYPES.length, description: 'Only these record types (person, source, place…).' },
        kinds: { type: 'array', items: { type: 'string', enum: [...DIFF_STATUS_KINDS] }, maxItems: DIFF_STATUS_KINDS.length, description: 'Only these kinds of change: added, modified, deleted.' },
        cursor: { type: 'string', maxLength: 1000, description: 'next_cursor from the previous page.' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Changes per page (default 50).' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'open_branch',
    description:
      'Open your own branch for bulk or coherent work (an import, a family line, more than about 20 writes). It is named ai/<you>/<title> and starts from main (or from a snapshot, `from: "snap/<slug>"`). Then pass its name as `branch` on every call: your writes there apply at once (status "applied"), nothing is staged, and main is untouched until the researcher merges the branch. Call request_branch_review when done. Opening the same title again answers status "exists" with the same branch.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 200, description: 'One line, e.g. "Smith letters import". The branch name is made from it.' },
        purpose: { type: 'string', maxLength: 2000, description: 'What you will do on the branch and why.' },
        from: { type: 'string', maxLength: 100, description: 'main (default) or a snapshot, snap/<slug>.' },
        _provenance: PROVENANCE_SCHEMA,
        _request_id: REQUEST_ID_SCHEMA,
      },
      required: ['title', '_provenance'],
      additionalProperties: false,
    },
  },
  {
    name: 'request_branch_review',
    description:
      'Ask the researcher to review a branch you finished: the branch is `name`, else the `branch` you pass. The summary says what it holds (what you added or changed, the sources, anything uncertain). Writing to the branch afterwards withdraws the request until you ask again.',
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', minLength: 1, maxLength: 2000 },
        name: { type: 'string', maxLength: 200, description: 'The branch (not main). Default: the branch argument.' },
        _provenance: PROVENANCE_SCHEMA,
        _request_id: REQUEST_ID_SCHEMA,
      },
      required: ['summary', '_provenance'],
      additionalProperties: false,
    },
  },
  {
    name: 'discard_branch',
    description:
      'Throw away one of your branches, with your reasoning: its changes leave the app (main is not touched) and its last state is kept as a tag (discarded/…), so it can be brought back. Only your own branches, unless you may approve.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 200 },
        reasoning: { type: 'string', minLength: 1, maxLength: 2000 },
        _provenance: PROVENANCE_SCHEMA,
        _request_id: REQUEST_ID_SCHEMA,
      },
      required: ['name', 'reasoning', '_provenance'],
      additionalProperties: false,
    },
  },
  {
    name: 'merge_branch',
    description:
      'Merge a branch into main, record by record, with your reasoning. Call it first with dry_run: true: the answer lists every record the branch changed (added, deleted, modified), whether main changed it too, and its conflicts (field paths such as /display_name, /relations/parent:P-…, body, entity, file:translations/…). Then call it again with tip (required: the tip from the dry run, so a branch that moved since is refused; main likewise refuses a moved main), a decision per record (approve or reject, with reasoning) or all: "approve" for every record without conflicts, and resolutions for each conflict you approve (path → "main", "branch" or {"value": …}). The result is one commit on main that records every decision; the branch is deleted (its last state kept as a merged/… tag) unless keep_branch. Refused while the branch has proposals waiting, or when the merged archive would break (a missing or dangling reference, a one-sided relation, more than two birth parents, an ancestry cycle, a schema error). Needs the approve capability; agents that have it may merge.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 200, description: 'The branch to merge (not main).' },
        dry_run: { type: 'boolean', description: 'Only answer the plan; nothing changes.' },
        decisions: {
          type: 'array',
          maxItems: 5000,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', maxLength: 40 },
              decision: { type: 'string', enum: ['approve', 'reject'] },
              reasoning: { type: 'string', maxLength: 2000 },
              resolutions: { type: 'object', description: 'Conflict path → "main", "branch" or {"value": …}.' },
            },
            required: ['id', 'decision'],
            additionalProperties: false,
          },
        },
        all: { type: 'string', enum: ['approve'], description: 'Approve every record without conflicts that has no decision.' },
        reasoning: { type: 'string', minLength: 1, maxLength: 4000, description: 'Why the merge is right (required unless dry_run).' },
        keep_branch: { type: 'boolean', description: 'Keep the branch after the merge (default: delete it).' },
        tip: { type: 'string', maxLength: 64, description: 'The branch tip the dry run answered (required unless dry_run).' },
        main: { type: 'string', maxLength: 64, description: 'Main\'s tip the dry run answered: a main that moved since is refused (409 main_moved).' },
        _provenance: PROVENANCE_SCHEMA,
        _request_id: REQUEST_ID_SCHEMA,
      },
      required: ['name', '_provenance'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_branch_from_main',
    description:
      'Bring main\'s newer changes into a branch (your own, unless you may approve), so it is reviewed against today\'s main. dry_run: true answers what would come in and the conflicts; give resolutions per record (record id → path → "main", "branch" or {"value": …}). Main is not touched.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 200, description: 'The branch (not main). Default: the branch argument.' },
        dry_run: { type: 'boolean' },
        resolutions: { type: 'object', description: 'Record id → { conflict path → "main" | "branch" | {"value": …} }.' },
        tip: { type: 'string', maxLength: 64, description: 'The branch tip the dry run answered (optional): a branch that moved since is refused (409 branch_moved).' },
        main: { type: 'string', maxLength: 64, description: 'Main\'s tip the dry run answered (optional): a main that moved since is refused (409 main_moved).' },
        _provenance: PROVENANCE_SCHEMA,
        _request_id: REQUEST_ID_SCHEMA,
      },
      required: ['_provenance'],
      additionalProperties: false,
    },
  },
  {
    name: 'undo_merge',
    description:
      'Undo a merge on main (see list_merges), or only one record of it (id): each record goes back to its version just before the merge, as a new change on main with your reasoning. Refused for a record changed on main since the merge, or when putting it back would leave a broken reference or a one-sided relation. Needs the approve capability; agents that have it may undo.',
    inputSchema: {
      type: 'object',
      properties: {
        commit: { type: 'string', minLength: 7, maxLength: 40, description: 'The merge commit (from list_merges).' },
        id: { type: 'string', maxLength: 40, description: 'Only this record.' },
        reasoning: { type: 'string', minLength: 1, maxLength: 4000 },
        _provenance: PROVENANCE_SCHEMA,
        _request_id: REQUEST_ID_SCHEMA,
      },
      required: ['commit', 'reasoning', '_provenance'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_merges',
    description: 'The merges into main, newest first: the branch, who decided, the reasoning, each record\'s decision with its reasoning, names, and which records were undone since.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Default 20.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'list_snapshots',
    description:
      'List the snapshots of the archive, newest first: each a named point of the research with a title, the reasoning, who took it and when. View one read-only by passing its name (snap/<slug>) as `branch` to any read tool; compare a record with it through diff_entity { from: "snap/<slug>", to: "main" }.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'create_snapshot',
    description:
      'Take a snapshot: name the state of the research now (or of a branch or commit given as `at`), with your reasoning. Take one before a large import or a risky change, so the researcher can always see and compare what was known before. Applied at once (a snapshot changes no record and is never moved). Repeating the same title on the same point answers status "exists".',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 200, description: 'One line, e.g. "Before the DNA results".' },
        reasoning: { type: 'string', minLength: 1, maxLength: 2000, description: 'Why this point matters.' },
        at: { type: 'string', maxLength: 250, description: 'main, a branch name or a commit SHA (7–40 hex). Default: the branch you work on (`branch`), else main. Tags are refused.' },
        _provenance: PROVENANCE_SCHEMA,
        _request_id: REQUEST_ID_SCHEMA,
      },
      required: ['title', 'reasoning', '_provenance'],
      additionalProperties: false,
    },
  },
];

/** A branch or snapshot tool's provenance; a token's `human-ui` shim is the token's own. */
const agentRef = (envelope: ProvenanceEnvelope): SnapshotProvenance => refProvenance(actingPrincipal(), { kind: 'agent', ...envelope });

const actsOnName = (tool: string): NonNullable<BranchRule['foreign']> => ({ refuse: 'unless-name', detail: `${tool} acts on the branch in \`name\`; leave \`branch\` out` });

/** How each branch or snapshot tool answers, and how it treats the branch the call is on. */
const BRANCH_TOOL_RUNS: Record<string, { run: (call: ToolCall) => unknown; branch?: BranchRule }> = {
  list_branches: {
    // As the route: a value that is not true or false is refused, not ignored.
    run: ({ ctx, requestId, args }) => {
      if (args.review_requested !== undefined && typeof args.review_requested !== 'boolean') return validationProblem(requestId, 'list_branches: review_requested must be true or false');
      return listBranches(ctx, typeof args.review_requested === 'boolean' ? { reviewRequested: args.review_requested } : {});
    },
  },
  diff_entity: { run: ({ ctx, requestId, args }) => executeDiffEntity(ctx, requestId, args) },
  get_branch_changes: { run: ({ ctx, requestId, args }) => executeGetBranchChanges(ctx, requestId, args) },
  // Applied at once (refs), so the retry ledger keeps each result.
  open_branch: {
    run: ({ ctx, requestId, name, args }) => withToolLedger(ctx, requestId, name, args, (rest, envelope) => executeOpenBranch(ctx, requestId, rest, agentRef(envelope), { agent: true })),
    branch: { foreign: { refuse: 'always', detail: 'open_branch starts from main; to start from a snapshot pass `from: "snap/<slug>"`, not `branch`' } },
  },
  request_branch_review: {
    run: ({ ctx, requestId, name, args }) => withToolLedger(ctx, requestId, name, args, (rest) => executeRequestReview(ctx, requestId, rest)),
    branch: { fill: 'name' },
  },
  discard_branch: {
    run: ({ ctx, requestId, name, args }) => withToolLedger(ctx, requestId, name, args, (rest) => executeDiscardBranch(ctx, requestId, rest)),
    branch: { foreign: actsOnName('discard_branch') },
  },
  // Merges keep each result in the retry ledger in core (a dry run uses none), so no withToolLedger.
  merge_branch: {
    run: ({ ctx, requestId, args }) => withProvenance(requestId, args, (rest, envelope) => executeMergeBranch(ctx, requestId, rest, agentRef(envelope))),
    branch: { foreign: actsOnName('merge_branch') },
  },
  update_branch_from_main: {
    run: ({ ctx, requestId, args }) => withProvenance(requestId, args, (rest, envelope) => executeUpdateBranch(ctx, requestId, rest, agentRef(envelope))),
    branch: { fill: 'name', foreign: actsOnName('update_branch_from_main') },
  },
  undo_merge: { run: ({ ctx, requestId, args }) => withProvenance(requestId, args, (rest, envelope) => executeUndoMerge(ctx, requestId, rest, agentRef(envelope))) },
  list_merges: { run: ({ ctx, requestId, args }) => executeListMerges(ctx, requestId, args) },
  list_snapshots: { run: ({ ctx }) => executeListSnapshots(ctx) },
  // Taken on the branch the call is on when `at` is absent.
  create_snapshot: {
    run: ({ ctx, requestId, name, args }) => withToolLedger(ctx, requestId, name, args, (rest, envelope) => executeCreateSnapshot(ctx, requestId, rest, agentRef(envelope))),
    branch: { fill: 'at' },
  },
};

/** Joined by name and checked both ways at load, as `entriesOf` in tool-table.ts. */
export const BRANCH_TOOL_ENTRIES: ToolEntry[] = branchToolEntries(BRANCH_TOOL_DEFS, BRANCH_TOOL_RUNS);

export function branchToolEntries(defs: readonly ToolDef[], runs: Record<string, { run: (call: ToolCall) => unknown; branch?: BranchRule }>): ToolEntry[] {
  const names = new Set(defs.map((d) => d.name));
  const orphan = Object.keys(runs).find((n) => !names.has(n));
  if (orphan !== undefined) throw new Error(`branch tool run ${orphan} has no definition`);
  return defs.map((def) => {
    const spec = runs[def.name];
    if (!spec) throw new Error(`branch tool ${def.name} has no run`);
    return { def, run: spec.run, mainOnly: true, ...(spec.branch ? { branch: spec.branch } : {}) };
  });
}

/**
 * A main-only tool applied at once (snapshots, branches): provenance required,
 * and the retry ledger (`processed_requests`, main's) keeps the result, so the
 * same call with the same `_request_id` answers it again and other arguments
 * are `409 request_id_reused`.
 */
async function withToolLedger(
  ctx: ServerContext,
  requestId: string,
  tool: string,
  args: Record<string, unknown>,
  run: (rest: Record<string, unknown>, envelope: ProvenanceEnvelope) => Promise<unknown>,
): Promise<unknown> {
  const envelope = validateProvenanceEnvelope(args._provenance, requestId);
  if (isProblemDetails(envelope)) return envelope;
  const { _provenance: _ignored, _request_id: _rid, ...rest } = args;
  const ledger = ctx.main?.index ?? ctx.index;
  const fingerprint = requestFingerprint(tool, rest);
  const prior = getProcessedRequest(ledger, requestId) as { operation?: string; fingerprint?: string; result?: unknown } | null;
  if (prior !== null) {
    if (prior.operation === tool && prior.fingerprint === fingerprint) return prior.result;
    return {
      ...problem({ type: ERROR_TYPES.conflict, title: 'Request id reused', status: 409, detail: `request_id_reused: _request_id ${requestId} was already used for another call; reuse a request id only to retry the identical call`, requestId }),
      code: 'request_id_reused',
    };
  }
  const made = await run(rest, envelope as ProvenanceEnvelope);
  if (!isProblemDetails(made)) recordProcessedRequest(ledger, requestId, { operation: tool, fingerprint, result: made });
  return made;
}
