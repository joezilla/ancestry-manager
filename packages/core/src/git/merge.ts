/**
 * ADR-P6 decision 9, git-refs-spec §9 — merging a branch into
 * main record by record, with every decision and its reasoning kept in the
 * merge commit.
 *
 * - `planMerge`: what the branch changed since it left main, what main changed
 *   meanwhile, and the conflicts per field (read only; git objects only).
 * - `mergeBranch`: decisions → graph validation → ONE single-parent commit on
 *   main (never a git merge commit), the tip kept as `merged/<branch>/<time>`,
 *   the branch deleted unless kept.
 * - `updateBranchFromMain`: the same merge the other way, committed on the
 *   branch with two parents (the only two-parent commit the app makes).
 * - `undoMerge`: a whole merge, or one record of it, put back to its version
 *   just before the merge, as a new direct write on main.
 * - `listMerges` / `parseMergeMessage`: the merges on main's first-parent line.
 *
 * The plan lives in `merge-plan.ts`, the retry ledger in `merge-ledger.ts`,
 * message writing and reading in `merge-message.ts`; this file applies.
 *
 * Git runs in main's root (worktrees share refs and objects). Writes go
 * through `withTransaction`. Refs are never moved by force.
 */

import path from 'node:path';
import type { IndexDatabase } from '../index-db/database.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import { claimRequest, dropProcessedRequest, recordProcessedRequest } from '../transaction/idempotency.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { withTransaction } from '../transaction/with-transaction.js';
import type { EntityFile, FrontmatterBase, Provenance } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { readBranchMeta } from './branch-open.js';
import { MAIN_BRANCH } from './branches.js';
import { committablePaths, formatCommitMessage, gitAdd } from './commit.js';
import { entityTypeOfId, readObjects } from './diff.js';
import { git } from './exec.js';
import { identityConfigArgs, viaTokenTrailerLine, type CommitIdentity } from './identity.js';
import type { MergeDoc, Resolutions } from './merge-engine.js';
import { validateMergeGraph, type GraphFile, type GraphProblem } from './merge-graph.js';
import { replayOf } from './merge-ledger.js';
import { decisionTrailers, parseMergeMessage, REC, SEP, trailer, undoneIdsOf, UNDO_SUBJECT_PREFIX } from './merge-message.js';
import {
  badResolutions,
  checkReasoning,
  checkResolutionShape,
  computePlan,
  deltas,
  ENTITY_DIRS,
  MERGE_ENTITY_REASONING_MAX,
  MERGE_REASONING_MAX,
  MergeError,
  mergeRefsOf,
  planOf,
  refsOf,
  toDoc,
  type MergePlan,
  type MergeRefs,
  type PlanItem,
} from './merge-plan.js';
import { isAncestor, revParseCommit, withMessageFile } from './refs-util.js';

export { MergeError, MERGE_REASONING_MAX, MERGE_ENTITY_REASONING_MAX, planMerge, type MergePlan, type MergePlanEntry } from './merge-plan.js';
export { decisionTrailers, parseMergeMessage, listMerges, MERGE_DECISIONS_INLINE_MAX, MERGE_SUBJECT_PREFIX, UNDO_SUBJECT_PREFIX, type MergeDecisionLine, type ParsedMerge, type MergeInfo } from './merge-message.js';

// ─── Merge ─────────────────────────────────────────────────────────────────

export interface MergeDecision {
  id: string;
  decision: 'approve' | 'reject';
  reasoning?: string;
  resolutions?: Resolutions;
}

export interface MergeBranchOptions {
  decisions?: unknown;
  all?: unknown;
  reasoning: unknown;
  keepBranch?: boolean;
  dryRun?: boolean;
  /**
   * The tip the caller reviewed (from a dry run). Required unless `dryRun`
   * (nothing reaches main unreviewed): a moved branch is
   * `409 branch_moved`.
   */
  expectedTip?: string;
  /** Main's tip the dry run was made against (optional): a moved main is `409 main_moved`. */
  expectedMain?: string;
  requestId: string;
  /** Of the call's arguments, for retries. */
  fingerprint: string;
  provenance: Provenance;
  /** Who decides (the acting principal's name), for `decided_by`. */
  decidedBy: string;
  identity?: CommitIdentity;
  mainIndex: IndexDatabase;
  validator: SchemaValidator;
  /**
   * The branch's worktree root, for its write lock (spec §3: main's lock, then
   * the branch's; the server passes `pool.folderOf(ref)/tree`). Without it
   * (core callers and tests, where no pool writes to branches) a lock of its
   * own under `.git/merge-lock/` keeps two merges of one branch apart.
   */
  branchLockRoot?: string;
  /** Checks run under the locks before anything changes (pending proposals, an open batch). */
  preflight?: () => Promise<void>;
  /** Closes and removes the branch's worktree before the commit (refuses while dirty or busy). */
  closeBranch?: (name: string) => Promise<void>;
  /** After the branch is deleted (forget its batches and request ids). */
  afterDelete?: (name: string) => void;
  now?: () => Date;
}

export interface MergeResult {
  status: 'merged';
  branch: string;
  merge_commit: string;
  merged_tag: string | null;
  branch_deleted: boolean;
  merged_from: string;
  merge_base: string;
  approved: string[];
  rejected: string[];
  /** Approved records that changed main (the others were already equal). */
  written: number;
}

export interface MergePreview extends MergePlan {
  status: 'preview';
}

function parseDecisions(raw: unknown): MergeDecision[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new MergeError('decisions must be a list of {id, decision, reasoning?, resolutions?}', 400, 'invalid_decision');
  const seen = new Set<string>();
  return raw.map((d, i) => {
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new MergeError(`decisions[${i}] must be an object`, 400, 'invalid_decision');
    const o = d as Record<string, unknown>;
    const extra = Object.keys(o).find((k) => !['id', 'decision', 'reasoning', 'resolutions'].includes(k));
    if (extra) throw new MergeError(`decisions[${i}]: unexpected property '${extra.slice(0, 40)}'`, 400, 'invalid_decision');
    if (typeof o.id !== 'string' || !entityTypeOfId(o.id)) throw new MergeError(`decisions[${i}].id must be a record id`, 400, 'invalid_decision');
    if (seen.has(o.id)) throw new MergeError(`decisions: ${o.id} is decided twice`, 400, 'invalid_decision');
    seen.add(o.id);
    if (o.decision !== 'approve' && o.decision !== 'reject') throw new MergeError(`decisions[${i}].decision must be approve or reject`, 400, 'invalid_decision');
    const out: MergeDecision = { id: o.id, decision: o.decision };
    if (o.reasoning !== undefined && o.reasoning !== null && o.reasoning !== '') out.reasoning = checkReasoning(o.reasoning, MERGE_ENTITY_REASONING_MAX, `reasoning for ${o.id}`);
    const res = checkResolutionShape(o.resolutions, `decisions[${i}]`);
    // A rejected record is not written, so a resolution for it would be dropped unseen.
    if (Object.keys(res).length && o.decision === 'reject') throw new MergeError(`decisions[${i}]: ${o.id} is rejected, so it takes no resolutions`, 400, 'invalid_resolution');
    if (Object.keys(res).length) out.resolutions = res;
    return out;
  });
}

/** `Via-Token:` as a trailer paragraph for plumbing commits (porcelain commits get it from `--trailer`). */
function viaTrailer(identity?: CommitIdentity): string {
  const line = viaTokenTrailerLine(identity);
  return line ? `\n\n${line}` : '';
}

/** Does the item change anything on `ours`' side (the record or one of its files)? */
const changesOurs = (i: PlanItem) => i.writes || i.files.some((f) => f.result !== f.ours);

/** Apply the merged items on a checkout through one transaction's context. */
function applyItems(tx: { writeEntity: (t: EntityType, f: EntityFile) => unknown; deleteEntity: (t: EntityType, id: string) => void; writeFile: (p: string, c: string) => void; deleteFile: (p: string) => void }, items: PlanItem[]): number {
  let n = 0;
  for (const i of items) {
    if (i.writes) {
      if (i.result === null) tx.deleteEntity(i.type, i.entry.id);
      else tx.writeEntity(i.type, { frontmatter: i.result.fm as unknown as FrontmatterBase, body: i.result.body });
      n++;
    }
    for (const f of i.files) {
      if (f.result === f.ours) continue;
      if (f.result === null) tx.deleteFile(f.path);
      else tx.writeFile(f.path, f.result);
      n++;
    }
  }
  return n;
}

/** Graph validation input for the items a merge (or an update) applies: records written and translation files changed. */
function graphInput(items: PlanItem[]): { records: { id: string; type: EntityType; result: MergeDoc | null; before: MergeDoc | null }[]; files: GraphFile[] } {
  return {
    records: items.filter((i) => i.writes).map((i) => ({ id: i.entry.id, type: i.type, result: i.result, before: i.ours })),
    files: items.flatMap((i) => i.files.filter((f) => f.result !== f.ours).map((f) => ({ path: f.path, id: i.entry.id, result: f.result }))),
  };
}

/**
 * Merge a branch into main (spec §9). Dry run: the plan with the decisions.
 * Otherwise one single-parent commit on main, the `merged/…` tag, and the
 * branch deleted unless `keepBranch`.
 */
export async function mergeBranch(mainRoot: string, name: string, opts: MergeBranchOptions): Promise<MergeResult | MergePreview> {
  if (name === MAIN_BRANCH) throw new MergeError('main is not merged into itself', 400, 'invalid_branch');
  const reasoning = opts.dryRun ? null : checkReasoning(opts.reasoning, MERGE_REASONING_MAX, 'reasoning');
  const decisions = parseDecisions(opts.decisions);
  if (opts.all !== undefined && opts.all !== null && opts.all !== 'approve') throw new MergeError('all may only be "approve"', 400, 'invalid_decision');
  // Nothing reaches main unreviewed: the caller names the tip it reviewed.
  if (!opts.dryRun && !opts.expectedTip) throw new MergeError('pass tip: the branch tip from the dry run you reviewed (dry_run: true answers it)', 400, 'tip_required');
  const all = opts.all === 'approve';
  const byId = new Map(decisions.map((d) => [d.id, d]));

  const decide = async (refs: MergeRefs) => {
    const { items, ignored } = await computePlan(mainRoot, { base: refs.base, ours: refs.main, theirs: refs.tip, oursLabel: 'main', resolutionsFor: (id) => byId.get(id)?.resolutions, since: refs.since ?? null });
    const known = new Set(items.map((i) => i.entry.id));
    const unknown = decisions.filter((d) => !known.has(d.id)).map((d) => d.id);
    if (unknown.length) throw new MergeError(`the branch did not change ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ', …' : ''}`, 400, 'invalid_decision', { ids: unknown });
    const approvedIds = new Set<string>();
    const undecided: string[] = [];
    const undecidedConflicts: { id: string; paths: string[] }[] = [];
    const unresolved: { id: string; paths: string[] }[] = [];
    for (const i of items) {
      const d = byId.get(i.entry.id);
      const decision = d ? d.decision : all && i.entry.conflicts.length === 0 ? 'approve' : null;
      i.entry.decision = decision;
      if (decision === 'approve') {
        approvedIds.add(i.entry.id);
        if (i.entry.conflicts.length) unresolved.push({ id: i.entry.id, paths: i.entry.conflicts.map((c) => c.path) });
      } else if (decision === null) {
        // AC3 — `all` covers only records without conflicts; the others still need a decision.
        undecided.push(i.entry.id);
        if (i.entry.conflicts.length) undecidedConflicts.push({ id: i.entry.id, paths: i.entry.conflicts.map((c) => c.path) });
      }
    }
    const bad = badResolutions(items, approvedIds);
    return { items, ignored, approvedIds, undecided, undecidedConflicts, unresolved, bad };
  };

  const throwIfNotReady = (d: Awaited<ReturnType<typeof decide>>) => {
    if (d.bad.length) throw new MergeError(`these resolutions settle no conflict: ${d.bad.map((b) => `${b.id} ${b.paths.join(', ')}`).slice(0, 5).join('; ')}`, 400, 'invalid_resolution', { resolutions: d.bad });
    if (d.undecided.length) {
      throw new MergeError(
        `decide every record the branch changed (all: "approve" covers only those without conflicts); undecided: ${d.undecided.slice(0, 5).join(', ')}${d.undecided.length > 5 ? ', …' : ''}`,
        400,
        'decisions_incomplete',
        { ids: d.undecided, ...(d.undecidedConflicts.length ? { conflicts: d.undecidedConflicts } : {}) },
      );
    }
    if (d.unresolved.length) {
      throw new MergeError(
        `${d.unresolved.length} record${d.unresolved.length === 1 ? ' has' : 's have'} conflicts to resolve (resolutions per path: main, branch or {value}), or reject ${d.unresolved.length === 1 ? 'it' : 'them'}`,
        409,
        'merge_conflicts',
        { conflicts: d.unresolved },
      );
    }
  };

  if (opts.dryRun) {
    const refs = await mergeRefsOf(mainRoot, name);
    const d = await decide(refs);
    return { status: 'preview', ...planOf(name, refs, d.items, d.ignored) };
  }

  const replay = replayOf(opts.mainIndex, opts.requestId, 'merge_branch', opts.fingerprint);
  if (replay) return replay as unknown as MergeResult;

  const lockBranch = opts.branchLockRoot ?? path.join(mainRoot, '.git', 'merge-lock', name);
  return withRepoWriteLock(mainRoot, 'merge', () =>
    withRepoWriteLock(lockBranch, 'merge', async () => {
      // A retry that waited for the first call's locks answers its result.
      const again = replayOf(opts.mainIndex, opts.requestId, 'merge_branch', opts.fingerprint);
      if (again) return again as unknown as MergeResult;
      const meta = await readBranchMeta(mainRoot, name);
      const title = meta.title ?? name;
      const refs = await mergeRefsOf(mainRoot, name);
      const expected = opts.expectedTip!.toLowerCase();
      if (expected !== refs.tip && !refs.tip.startsWith(expected)) {
        throw new MergeError(`branch "${name}" changed since it was reviewed; look at it again`, 409, 'branch_moved', { tip: refs.tip });
      }
      // The checkout written to must be main at the tip the plan is made from.
      const headRef = (await git(mainRoot, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')).trim();
      const head = (await git(mainRoot, ['rev-parse', 'HEAD'])).trim();
      if (headRef !== `refs/heads/${MAIN_BRANCH}` || head !== refs.main) throw new MergeError('main moved while the merge was prepared; try again', 409, 'main_moved', { main: refs.main });
      await opts.preflight?.();
      let d: Awaited<ReturnType<typeof decide>>;
      try {
        d = await decide(refs);
      } catch (err) {
        // A decision or resolution the reviewed plan had but main's newer commits took away
        // (main got the same change, so the record left the plan) is a moved main, not a bad request:
        // the reviewer looks again instead of retrying the same refusal.
        const em = opts.expectedMain?.toLowerCase();
        if (err instanceof MergeError && (err.code === 'invalid_decision' || err.code === 'invalid_resolution') && em && em !== refs.main && !refs.main.startsWith(em)) {
          throw new MergeError('main changed records of this merge since it was reviewed; look at it again', 409, 'main_moved', { main: refs.main, ...(err.details ?? {}) });
        }
        throw err;
      }
      if (opts.expectedMain) {
        // Main moved since the dry run: refused when its new commits touch a record of the plan
        // (the reviewer saw another merge); commits elsewhere on main don't change what is merged.
        const em = opts.expectedMain.toLowerCase();
        if (em !== refs.main && !refs.main.startsWith(em)) {
          const from = await revParseCommit(mainRoot, em);
          const moved = from ? await deltas(mainRoot, from, refs.main) : null;
          const touched = moved ? d.items.filter((i) => moved.entities.has(i.entry.id) || i.files.some((f) => moved.files.has(f.path))).map((i) => i.entry.id) : d.items.map((i) => i.entry.id);
          if (touched.length) throw new MergeError('main changed records of this merge since it was reviewed; look at it again', 409, 'main_moved', { main: refs.main, ids: touched });
        }
      }
      throwIfNotReady(d);
      const approved = d.items.filter((i) => d.approvedIds.has(i.entry.id));
      const rejected = d.items.filter((i) => i.entry.decision === 'reject');
      const graph = graphInput(approved);
      const problems: GraphProblem[] = await validateMergeGraph(mainRoot, refs.main, graph.records, opts.validator, graph.files);
      if (problems.length) throw new MergeError(`the merged archive would have ${problems.length} problem${problems.length === 1 ? '' : 's'}; reject or fix the records named`, 422, 'merge_invalid', { problems });

      const decisionLines = d.items
        .filter((i) => i.entry.decision)
        .map((i) => {
          const dd = byId.get(i.entry.id);
          return {
            id: i.entry.id,
            decision: i.entry.decision,
            ...(dd?.reasoning ? { reasoning: dd.reasoning } : {}),
            ...(dd?.resolutions && i.entry.decision === 'approve' ? { resolutions: dd.resolutions } : {}),
            // Approved, but main already had it: nothing to undo for it.
            ...(i.entry.decision === 'approve' && !changesOurs(i) ? { unchanged: true } : {}),
          };
        });
      const time = (opts.now ?? (() => new Date()))().toISOString().replace(/[:.]/g, '-');
      const tag = `merged/${name}/${time}`;
      const commitMeta = {
        operation: 'merge',
        scope: name,
        summary: title.replace(/\s+/g, ' ').trim(),
        requestId: opts.requestId,
        provenance: opts.provenance,
        trailers: [
          ['merged_from', `refs/heads/${name}@${refs.tip}`],
          ['merge_base', refs.base],
          ...(refs.since ? ([['merged_since', refs.since]] as [string, string][]) : []),
          ...decisionTrailers(decisionLines),
          ['decided_by', opts.decidedBy.replace(/\s+/g, ' ').trim() || 'owner'],
        ] as [string, string][],
        reasoning: reasoning!,
      };

      if (!opts.keepBranch) await opts.closeBranch?.(name);
      const summary = { branch: name, merged_from: `refs/heads/${name}@${refs.tip}`, merge_base: refs.base, approved: approved.map((i) => i.entry.id), rejected: rejected.map((i) => i.entry.id) };
      let written = 0;
      // One transaction on main; nothing changed (all rejected, or already equal) still commits: the decisions are history.
      const tx = await withTransaction(
        { dataRepoRoot: mainRoot, index: opts.mainIndex, validator: opts.validator, meta: commitMeta, allowEmptyCommit: true, ...(opts.identity ? { identity: opts.identity } : {}) },
        (t) => {
          written = applyItems(t, approved);
          return { operation: 'merge_branch', fingerprint: opts.fingerprint, result: summary };
        },
      );
      if (!tx.ok || !tx.commitSha) throw new MergeError(`the merge was not written: ${(tx.errors ?? []).map((e) => `${e.path} ${e.message}`).join('; ')}`, 422, 'merge_invalid', { problems: (tx.errors ?? []).map((e) => ({ id: '', code: 'schema', detail: `${e.path} ${e.message}` })) });
      const commit = tx.commitSha;

      // The tip is kept as a tag, then the branch goes (its old value checked: never a forced move).
      let mergedTag: string | null = tag;
      try {
        await withMessageFile(`branch(merge): ${name}\n\nmerge_commit: ${commit}\ndecided_by: ${commitMeta.trailers.find((t) => t[0] === 'decided_by')![1]}\n`, (file) =>
          git(mainRoot, [...identityConfigArgs(opts.identity), 'tag', '-a', tag, '-F', file, refs.tip]),
        );
      } catch {
        mergedTag = null;
      }
      let deleted = false;
      if (!opts.keepBranch && mergedTag) {
        try {
          await git(mainRoot, ['update-ref', '-d', `refs/heads/${name}`, refs.tip]);
          deleted = true;
        } catch {
          deleted = false;
        }
        // The ref is gone either way; a failing clean-up doesn't make it "not deleted".
        if (deleted) {
          try {
            opts.afterDelete?.(name);
          } catch {
            /* best effort: batches and request ids of a deleted branch */
          }
        }
      }
      const result: MergeResult = { status: 'merged', ...summary, merge_commit: commit, merged_tag: mergedTag, branch_deleted: deleted, written };
      recordProcessedRequest(opts.mainIndex, opts.requestId, { operation: 'merge_branch', fingerprint: opts.fingerprint, result });
      return result;
    }),
  );
}

// ─── Update a branch from main ─────────────────────────────────────────────

export interface UpdateBranchOptions {
  /** The branch's worktree and index (the server opens the context). */
  branchRoot: string;
  branchIndex: IndexDatabase;
  resolutions?: unknown;
  dryRun?: boolean;
  /**
   * The branch tip the dry run answered (optional): a branch that
   * moved since is `409 branch_moved`, so resolutions never settle values the
   * caller did not see.
   */
  expectedTip?: string;
  /** Main's tip the dry run answered (optional): a main that moved since is `409 main_moved`. */
  expectedMain?: string;
  requestId: string;
  fingerprint: string;
  provenance: Provenance;
  identity?: CommitIdentity;
  validator: SchemaValidator;
}

export interface UpdateResult {
  status: 'updated' | 'up_to_date';
  branch: string;
  commit?: string;
  merged_from?: string;
  merge_base?: string;
  updated?: string[];
}

/**
 * Bring main's newer changes into a branch (spec §9.8): the three-way merge
 * (base, branch, main) for every record main changed, written in the branch's
 * worktree and committed with two parents (the branch tip, then main), so
 * the next merge base is main's tip. Never on main.
 */
export async function updateBranchFromMain(mainRoot: string, name: string, opts: UpdateBranchOptions): Promise<UpdateResult | MergePreview> {
  if (name === MAIN_BRANCH) throw new MergeError('main is never updated from itself', 400, 'invalid_branch');
  const raw = opts.resolutions;
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) throw new MergeError('resolutions must be an object: record id → {path: main | branch | {value}}', 400, 'invalid_resolution');
  const byId = new Map<string, Resolutions>();
  for (const [id, r] of Object.entries((raw ?? {}) as Record<string, unknown>)) byId.set(id, checkResolutionShape(r, `resolutions.${id.slice(0, 40)}`));

  const run = async (refs: { tip: string; main: string; base: string }) => {
    const { items, ignored } = await computePlan(mainRoot, { base: refs.base, ours: refs.tip, theirs: refs.main, oursLabel: 'branch', resolutionsFor: (id) => byId.get(id) });
    const known = new Set(items.map((i) => i.entry.id));
    const unknown = [...byId.keys()].filter((id) => !known.has(id));
    const bad = [...badResolutions(items), ...unknown.map((id) => ({ id, paths: Object.keys(byId.get(id) ?? {}) }))];
    if (bad.length) throw new MergeError(`these resolutions settle no conflict: ${bad.map((b) => `${b.id} ${b.paths.join(', ')}`).slice(0, 5).join('; ')}`, 400, 'invalid_resolution', { resolutions: bad });
    return { items, ignored };
  };

  if (opts.dryRun) {
    const refs = await refsOf(mainRoot, name);
    const { items, ignored } = await run(refs);
    return { status: 'preview', ...planOf(name, refs, items, ignored) };
  }
  // An update's row names its commit, recorded just before `update-ref`: it answers a
  // retry only once that commit is on the branch (outside the lock a row whose commit is not there yet
  // may be a first call still running; the locked check below decides).
  const onBranch = async (r: Record<string, unknown>) => typeof r.commit !== 'string' || (await isAncestor(opts.branchRoot, r.commit, `refs/heads/${name}`));
  const replay = replayOf(opts.branchIndex, opts.requestId, 'update_branch_from_main', opts.fingerprint);
  if (replay && (await onBranch(replay))) return replay as unknown as UpdateResult;

  // The request id stays claimed for this branch until its row is written after the
  // transaction (`recordRequest: false`), so the same id can't apply on another branch in between.
  const release = claimRequest(opts.branchIndex, opts.requestId);
  try {
    return await withRepoWriteLock(opts.branchRoot, 'update', async () => {
      // A retry that waited for the first call's lock answers its result.
      const again = replayOf(opts.branchIndex, opts.requestId, 'update_branch_from_main', opts.fingerprint);
      if (again) {
        if (await onBranch(again)) return again as unknown as UpdateResult;
        // Recorded, but its commit never reached the branch (the process stopped before
        // `update-ref`): nothing was updated, so the update runs again.
        dropProcessedRequest(opts.branchIndex, opts.requestId);
      }
      const refs = await refsOf(mainRoot, name);
      // The reviewed plan is pinned: everything main changed comes in, and a
      // resolution settles one value, so any move of either tip means the caller looks again.
      const moved = (expected: string | undefined, actual: string) => {
        const e = expected?.toLowerCase();
        return e !== undefined && e !== actual && !actual.startsWith(e);
      };
      if (moved(opts.expectedTip, refs.tip)) throw new MergeError(`branch "${name}" changed since the update was previewed; look at it again (nothing was changed)`, 409, 'branch_moved', { tip: refs.tip });
      if (moved(opts.expectedMain, refs.main)) throw new MergeError('main changed since the update was previewed; look at it again (nothing was changed)', 409, 'main_moved', { main: refs.main });
      if (refs.base === refs.main) {
        const result: UpdateResult = { status: 'up_to_date', branch: name };
        return result;
      }
      const head = (await git(opts.branchRoot, ['rev-parse', 'HEAD'])).trim();
      if (head !== refs.tip) throw new MergeError(`the checkout of branch "${name}" is not at its tip`, 409, 'branch_moved');
      const dirty = (await git(opts.branchRoot, ['status', '--porcelain', '--untracked-files=no'])).trim();
      if (dirty) throw new MergeError(`branch "${name}" has uncommitted changes in its folder; nothing was changed`, 409, 'branch_dirty');
      const { items } = await run(refs);
      const unresolved = items.filter((i) => i.entry.conflicts.length).map((i) => ({ id: i.entry.id, paths: i.entry.conflicts.map((c) => c.path) }));
      if (unresolved.length) {
        throw new MergeError(`${unresolved.length} record${unresolved.length === 1 ? '' : 's'} changed on both main and the branch; give resolutions (record id → path → main, branch or {value})`, 409, 'merge_conflicts', { conflicts: unresolved });
      }
      // The updated branch must hold together too (checked on the branch's tree).
      const graph = graphInput(items);
      const problems = await validateMergeGraph(mainRoot, refs.tip, graph.records, opts.validator, graph.files);
      if (problems.length) throw new MergeError(`the updated branch would have ${problems.length} problem${problems.length === 1 ? '' : 's'}; fix the records named on the branch first`, 422, 'merge_invalid', { problems });
      const commitMeta = {
        operation: 'branch',
        scope: 'update',
        summary: `main@${refs.main.slice(0, 12)}`,
        requestId: opts.requestId,
        provenance: opts.provenance,
        trailers: [
          ['merged_from', `refs/heads/${MAIN_BRANCH}@${refs.main}`],
          ['merge_base', refs.base],
          ...(byId.size ? ([['update_resolutions_json', JSON.stringify(Object.fromEntries(byId))]] as [string, string][]) : []),
        ] as [string, string][],
      };
      const changed = items.filter(changesOurs).map((i) => i.entry.id);
      const summary = { branch: name, merged_from: `refs/heads/${MAIN_BRANCH}@${refs.main}`, merge_base: refs.base, updated: changed };
      const tx = await withTransaction(
        { dataRepoRoot: opts.branchRoot, index: opts.branchIndex, validator: opts.validator, meta: commitMeta, skipGitCommit: true, recordRequest: false, ...(opts.identity ? { identity: opts.identity } : {}) },
        (t) => {
          applyItems(t, items);
          return { operation: 'update_branch_from_main', fingerprint: opts.fingerprint, result: summary };
        },
      );
      // Never an update commit from a replayed (unapplied) transaction.
      if (tx.ok && tx.replayed) throw new MergeError(`_request_id ${opts.requestId} was already used for another call; reuse a request id only to retry the identical call`, 409, 'request_id_reused');
      if (!tx.ok) throw new MergeError(`the update was not written: ${(tx.errors ?? []).map((e) => `${e.path} ${e.message}`).join('; ')}`, 422, 'merge_invalid', { problems: (tx.errors ?? []).map((e) => ({ id: '', code: 'schema', detail: `${e.path} ${e.message}` })) });
      let commit: string;
      try {
        const paths = await committablePaths(opts.branchRoot, tx.writtenPaths ?? []);
        if (paths.length) await gitAdd(opts.branchRoot, paths);
        const tree = (await git(opts.branchRoot, ['write-tree'])).trim();
        commit = await withMessageFile(formatCommitMessage(commitMeta) + viaTrailer(opts.identity), async (file) =>
          (await git(opts.branchRoot, [...identityConfigArgs(opts.identity), 'commit-tree', tree, '-p', refs.tip, '-p', refs.main, '-F', file])).trim(),
        );
      } catch (err) {
        await tx.rollback?.().catch(() => undefined);
        throw err;
      }
      const result: UpdateResult = { status: 'updated', ...summary, commit };
      // I-5 — the only ledger row of an update, with its commit. Written just
      // before `update-ref`, so no moment exists where the branch moved and no row says so (a retry
      // would run a second update under the same id); a row whose commit is not on the branch is
      // treated as not done (above), and a failed `update-ref` drops it at once.
      recordProcessedRequest(opts.branchIndex, opts.requestId, { operation: 'update_branch_from_main', fingerprint: opts.fingerprint, result });
      try {
        await git(opts.branchRoot, ['update-ref', `refs/heads/${name}`, commit, refs.tip]);
      } catch (err) {
        dropProcessedRequest(opts.branchIndex, opts.requestId);
        await tx.rollback?.().catch(() => undefined);
        throw err;
      }
      return result;
    });
  } finally {
    release();
  }
}

// ─── Undo ──────────────────────────────────────────────────────────────────

export interface UndoMergeOptions {
  /** Only this record (else every record the merge changed). */
  id?: string;
  reasoning: unknown;
  requestId: string;
  fingerprint: string;
  provenance: Provenance;
  identity?: CommitIdentity;
  mainIndex: IndexDatabase;
  validator: SchemaValidator;
}

export interface UndoResult {
  status: 'undone';
  commit: string;
  undoes_merge: string;
  branch: string;
  undone_ids: string[];
}

/**
 * Put back what a merge changed (spec §9.7, "Undo this entity's merge"): each
 * record (or the one `id`) to its version just before the merge, as one new
 * direct write on main. A record changed on main since the merge is refused
 * (`409 changed_since_merge`); nothing is written then.
 */
export async function undoMerge(mainRoot: string, commit: string, opts: UndoMergeOptions): Promise<UndoResult> {
  const reasoning = checkReasoning(opts.reasoning, MERGE_REASONING_MAX, 'reasoning');
  if (typeof commit !== 'string' || !/^[0-9a-f]{7,40}$/i.test(commit)) throw new MergeError('commit must be a merge commit id', 400, 'invalid_ref');
  if (opts.id !== undefined && (typeof opts.id !== 'string' || !entityTypeOfId(opts.id))) throw new MergeError('id must be a record id', 400, 'invalid_id');
  const replay = replayOf(opts.mainIndex, opts.requestId, 'undo_merge', opts.fingerprint);
  if (replay) return replay as unknown as UndoResult;

  return withRepoWriteLock(mainRoot, 'undo_merge', async () => {
    // A retry that waited for the first call's lock answers its result.
    const again = replayOf(opts.mainIndex, opts.requestId, 'undo_merge', opts.fingerprint);
    if (again) return again as unknown as UndoResult;
    const sha = await revParseCommit(mainRoot, commit);
    const main = await revParseCommit(mainRoot, `refs/heads/${MAIN_BRANCH}`);
    if (!sha || !main) throw new MergeError('no such merge on main', 404, 'merge_not_found');
    const [parents, message] = await Promise.all([git(mainRoot, ['rev-list', '--parents', '-n', '1', sha]), git(mainRoot, ['show', '-s', '--format=%B', sha])]);
    const parsed = parseMergeMessage(message);
    const ps = parents.trim().split(/\s+/);
    if (!parsed || ps.length !== 2) throw new MergeError('no such merge on main', 404, 'merge_not_found');
    // AC8 — a merge commit on main's first-parent line (not one reached through a second parent).
    const firstParent = await git(mainRoot, ['log', '--first-parent', '--format=%H', '-F', '--grep=merged_from: ', `refs/heads/${MAIN_BRANCH}`]);
    if (!firstParent.split('\n').includes(sha)) throw new MergeError('no such merge on main', 404, 'merge_not_found');
    const parent = ps[1]!;

    // Records undone since (one by one) are left out: they are back already.
    const undoLog = sha === main ? '' : await git(mainRoot, ['log', '--format=%s%x00%B%x01', '-F', `--grep=undoes_merge: ${sha}`, `${sha}..${main}`]);
    const alreadyUndone = new Set<string>();
    for (const rec of undoLog.split(REC)) {
      const at = rec.indexOf(SEP);
      if (at < 0 || !rec.slice(0, at).replace(/^\n/, '').startsWith(UNDO_SUBJECT_PREFIX)) continue;
      const lines = rec.slice(at + 1).split('\n');
      if (trailer(lines, 'undoes_merge') === sha) undoneIdsOf(lines).forEach((i) => alreadyUndone.add(i));
    }

    const changed = await deltas(mainRoot, parent, sha, [...ENTITY_DIRS, 'translations']);
    let ids = [...changed.entities.keys()];
    let files = [...changed.files.entries()];
    if (opts.id) {
      ids = ids.filter((i) => i === opts.id);
      files = files.filter(([, f]) => f.id === opts.id);
      if (!ids.length && !files.length) throw new MergeError(`the merge did not change ${opts.id}`, 400, 'not_in_merge');
      if (alreadyUndone.has(opts.id)) throw new MergeError(`the merge of ${opts.id} was undone already`, 409, 'already_undone', { ids: [opts.id] });
    }
    if (!ids.length && !files.length) throw new MergeError('the merge changed no record', 400, 'not_in_merge');
    ids = ids.filter((i) => !alreadyUndone.has(i));
    files = files.filter(([, f]) => !alreadyUndone.has(f.id));
    if (!ids.length && !files.length) throw new MergeError('every record of this merge was undone already', 409, 'already_undone', { ids: [...alreadyUndone].sort() });

    // Changed on main since the merge? Then the undo would overwrite newer work.
    const since = await deltas(mainRoot, sha, main, [...ENTITY_DIRS, 'translations']);
    const moved = [...ids.filter((i) => since.entities.has(i)), ...files.filter(([p]) => since.files.has(p)).map(([, f]) => f.id)];
    if (moved.length) {
      const u = [...new Set(moved)];
      throw new MergeError(`${u.length} record${u.length === 1 ? ' was' : 's were'} changed on main after the merge; change ${u.length === 1 ? 'it' : 'them'} by hand instead`, 409, 'changed_since_merge', { ids: u });
    }

    const blobNames = new Set<string>();
    for (const i of ids) {
      const d = changed.entities.get(i)!;
      if (d.fromBlob) blobNames.add(d.fromBlob);
      if (d.toBlob) blobNames.add(d.toBlob);
    }
    for (const [, f] of files) if (f.from) blobNames.add(f.from);
    const objects = await readObjects(mainRoot, [...blobNames]);
    // Every record must come back readable, and the archive must hold together afterwards.
    const restored = new Map<string, MergeDoc | null>();
    const unreadable: string[] = [];
    for (const i of ids) {
      const d = changed.entities.get(i)!;
      if (!d.fromBlob) {
        restored.set(i, null);
        continue;
      }
      const doc = toDoc(objects.get(d.fromBlob)).doc;
      if (doc) restored.set(i, doc);
      else unreadable.push(i);
    }
    for (const [, f] of files) if (f.from && !objects.has(f.from)) unreadable.push(f.id);
    if (unreadable.length) {
      const u = [...new Set(unreadable)];
      throw new MergeError(`the version before the merge of ${u.slice(0, 5).join(', ')} can't be read; nothing was changed`, 422, 'merge_invalid', { problems: u.map((id) => ({ id, code: 'schema', detail: `${id}: the version before the merge can't be read` })) });
    }
    const problems = await validateMergeGraph(
      mainRoot,
      main,
      ids.map((i) => {
        const d = changed.entities.get(i)!;
        return { id: i, type: d.type, result: restored.get(i) ?? null, before: toDoc(d.toBlob ? objects.get(d.toBlob) : undefined).doc };
      }),
      opts.validator,
      files.map(([p, f]) => ({ path: p, id: f.id, result: f.from ? (objects.get(f.from)?.toString('utf8') ?? '') : null })),
    );
    if (problems.length) throw new MergeError(`undoing it would leave ${problems.length} problem${problems.length === 1 ? '' : 's'} on main; undo the records named with it, or change them by hand`, 422, 'merge_invalid', { problems });
    const undone = [...new Set([...ids, ...files.map(([, f]) => f.id)])].sort();
    const commitMeta = {
      operation: 'undo',
      scope: opts.id ? `merge:${opts.id}` : 'merge',
      summary: parsed.branch,
      requestId: opts.requestId,
      provenance: opts.provenance,
      trailers: [
        ['undoes_merge', sha],
        ['undone_ids_json', JSON.stringify(undone)],
      ] as [string, string][],
      reasoning,
    };
    const summary = { undoes_merge: sha, branch: parsed.branch, undone_ids: undone };
    const tx = await withTransaction(
      { dataRepoRoot: mainRoot, index: opts.mainIndex, validator: opts.validator, meta: commitMeta, ...(opts.identity ? { identity: opts.identity } : {}) },
      (t) => {
        for (const i of ids) {
          const d = changed.entities.get(i)!;
          const doc = restored.get(i) ?? null;
          if (doc === null) t.deleteEntity(d.type, i);
          else t.writeEntity(d.type, { frontmatter: doc.fm as unknown as FrontmatterBase, body: doc.body });
        }
        for (const [p, f] of files) {
          if (!f.from) t.deleteFile(p);
          else t.writeFile(p, objects.get(f.from)?.toString('utf8') ?? '');
        }
        return { operation: 'undo_merge', fingerprint: opts.fingerprint, result: summary };
      },
    );
    if (!tx.ok || !tx.commitSha) throw new MergeError(`the undo was not written: ${(tx.errors ?? []).map((e) => `${e.path} ${e.message}`).join('; ') || 'nothing to put back'}`, 422, 'merge_invalid');
    const result: UndoResult = { status: 'undone', commit: tx.commitSha, ...summary };
    recordProcessedRequest(opts.mainIndex, opts.requestId, { operation: 'undo_merge', fingerprint: opts.fingerprint, result });
    return result;
  });
}
