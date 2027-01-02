import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { getEntityRow } from '../index-db/query.js';
import { initializeDataRepo, newFrontmatterBase } from '../canonical-store/write.js';
import { readEntity } from '../canonical-store/read.js';
import { newRequestId } from '../ids/index.js';
import { SchemaValidator } from '../schema-validation/validator.js';
import { withTransaction, type TransactionContext } from '../transaction/index.js';
import { claimRequest, forgetLedger, getProcessedRequest, recordProcessedRequest, RequestIdReusedError, useLedger } from '../transaction/idempotency.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import type { Provenance } from '../types/frontmatter.js';
import { createBranch, branchStatus } from './branches.js';
import { readBranchMeta, requestBranchReview } from './branch-open.js';
import { gitInit } from './commit.js';
import { git } from './exec.js';
import { buildTemplate, copyTemplate, type TemplateHandle } from './test-repo.js';
import { decisionTrailers, listMerges, mergeBranch, parseMergeMessage, planMerge, undoMerge, updateBranchFromMain, MergeError, type MergePreview, type MergeResult } from './merge.js';

/** Story 29.6 — merging a branch into main per record (spec §9, §13). Real git, invented names. */

const NOW = '2026-05-10T14:30:00.000Z';
const P = (n: number) => `P-01AAAAAAAAAAAAAAAAAAAAAA${String(n).padStart(2, '0')}`;
const HUMAN: Provenance = { kind: 'human' };
const ID = { name: 't', email: 't@example.invalid' };

const person = (id: string, name: string, extra: Record<string, unknown> = {}, body = `# ${name}\n`) => ({
  frontmatter: { ...newFrontmatterBase({ id, type: 'person', schemaVersion: 1, now: NOW, by: HUMAN }), display_name: name, ...extra } as never,
  body,
});
const rel = (kind: string, other: string) => ({ kind, other_id: other, surety: 'high' });
const AT1 = 'AT-01AAAAAAAAAAAAAAAAAAAAAA01';
const attachment = (id: string) => ({
  frontmatter: {
    ...newFrontmatterBase({ id, type: 'attachment', schemaVersion: 1, now: NOW, by: HUMAN }),
    kind: 'text',
    mime: 'text/plain',
    local_path: 'attachments/text/letter.txt',
    sha256: 'a'.repeat(64),
    size_bytes: 1,
    original_filename: 'letter.txt',
    extraction_status: 'not_applicable',
  } as never,
  body: '',
});

let validator: SchemaValidator;
beforeAll(async () => {
  validator = new SchemaValidator();
  await validator.init();
});

let root: string;
let wt: string;
let mainIndex: IndexDatabase;
let branchIndex: IndexDatabase;

const write = (r: string, idx: IndexDatabase, fn: (tx: TransactionContext) => void) =>
  withTransaction({ dataRepoRoot: r, index: idx, validator, identity: ID, meta: { operation: 'test', summary: 's', requestId: newRequestId(), provenance: HUMAN } }, fn).then((res) => {
    if (!res.ok) throw new Error(JSON.stringify(res.errors));
    return res;
  });
const onMain = (fn: (tx: TransactionContext) => void) => write(root, mainIndex, fn);
const onBranch = (fn: (tx: TransactionContext) => void) => write(wt, branchIndex, fn);
const sha = async (ref: string) => (await git(root, ['rev-parse', ref])).trim();

/** A merge of b1 (review 29.6: `tip` is required; the helper passes the current tip unless given). */
const merge = async (opts: Partial<Parameters<typeof mergeBranch>[2]> = {}) =>
  (await mergeBranch(root, 'b1', {
    all: 'approve',
    reasoning: 'Looks right',
    requestId: newRequestId(),
    fingerprint: 'f',
    provenance: HUMAN,
    decidedBy: 'owner',
    identity: ID,
    mainIndex,
    validator,
    ...(opts.dryRun ? {} : { expectedTip: await git(root, ['rev-parse', 'refs/heads/b1']).then((x) => x.trim(), () => '0000000') }),
    ...opts,
  })) as MergeResult;

const refusal = async (p: Promise<unknown>): Promise<MergeError> => {
  try {
    await p;
  } catch (err) {
    if (err instanceof MergeError) return err;
    throw err;
  }
  throw new Error('expected a refusal');
};

/**
 * Built once: main with Anna and Hartmut (written through a transaction, as
 * the app does) and branch b1 at the same commit. Each test copies it, opens
 * b1 in a worktree of the copy and indexes both sides from the files (what a
 * server start does).
 */
let template: TemplateHandle | undefined;
beforeAll(async () => {
  template = await buildTemplate('merge-template-', async (dir) => {
    await initializeDataRepo(dir);
    await gitInit(dir);
    const idx = await IndexDatabase.openInMemory();
    try {
      await write(dir, idx, (tx) => {
        tx.writeEntity('person', person(P(1), 'Anna Keller'));
        tx.writeEntity('person', person(P(2), 'Hartmut Keller'));
      });
    } finally {
      idx.close();
    }
    await createBranch(dir, 'b1');
  });
});
afterAll(async () => {
  await template?.dispose();
});

beforeEach(async () => {
  root = await copyTemplate(template!.dir, 'merge-main-');
  mainIndex = await IndexDatabase.openInMemory();
  await rebuildIndex(mainIndex, root);
  wt = path.join(await mkdtemp(path.join(tmpdir(), 'merge-wt-')), 'tree');
  await git(root, ['worktree', 'add', '-q', wt, 'b1']);
  branchIndex = await IndexDatabase.openInMemory();
  await rebuildIndex(branchIndex, wt);
});

afterEach(async () => {
  mainIndex.close();
  branchIndex.close();
  await rm(path.dirname(wt), { recursive: true, force: true });
  await rm(root, { recursive: true, force: true });
});

describe('mergeBranch (spec §9)', () => {
  it('merges a branch-only change as ONE single-parent commit with the decision lines, tags the tip and deletes the branch', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(1), 'Anna Maria Keller')));
    const tip = await sha('refs/heads/b1');
    const mainBefore = await sha('refs/heads/main');
    const res = await merge({ decisions: [{ id: P(1), decision: 'approve', reasoning: 'her baptism record gives both names' }] });
    expect(res).toMatchObject({ status: 'merged', approved: [P(1)], rejected: [], branch_deleted: true, written: 1 });
    const parents = (await git(root, ['rev-list', '--parents', '-n', '1', res.merge_commit])).trim().split(' ');
    expect(parents).toEqual([res.merge_commit, mainBefore]);
    const msg = await git(root, ['show', '-s', '--format=%B', res.merge_commit]);
    expect(msg.split('\n')[0]).toBe('merge(b1): b1');
    expect(msg).toContain(`merged_from: refs/heads/b1@${tip}`);
    expect(msg).toContain(`merge_base: ${mainBefore}`);
    expect(msg).toContain(`merge_decisions_json: [{"id":"${P(1)}","decision":"approve","reasoning":"her baptism record gives both names"}]`);
    expect(msg).toContain('decided_by: owner');
    expect(msg).toContain('reasoning: |\n  Looks right');
    expect((await readEntity(root, 'person', P(1))).frontmatter.display_name).toBe('Anna Maria Keller');
    expect(getEntityRow(mainIndex, P(1))?.display_name).toBe('Anna Maria Keller');
    expect(res.merged_tag).toMatch(/^merged\/b1\//);
    expect(await sha(`refs/tags/${res.merged_tag}^{commit}`)).toBe(tip);
    expect((await branchStatus(root)).branches.map((b) => b.name)).toEqual(['main']);
    const parsed = parseMergeMessage(msg)!;
    expect(parsed).toMatchObject({ branch: 'b1', tip, merge_base: mainBefore, decided_by: 'owner', reasoning: 'Looks right' });
    expect(parsed.decisions).toEqual([{ id: P(1), decision: 'approve', reasoning: 'her baptism record gives both names' }]);
  });

  it('keeps the branch with keepBranch, refuses a moved tip', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller')));
    const e = await refusal(merge({ expectedTip: (await sha('refs/heads/main')).slice(0, 12) }));
    expect(e.code).toBe('branch_moved');
    const res = await merge({ keepBranch: true, expectedTip: await sha('refs/heads/b1') });
    expect(res.branch_deleted).toBe(false);
    expect((await branchStatus(root)).branches.map((b) => b.name)).toContain('b1');
  });

  it('dry run answers the plan; conflicts need resolutions (409) and a resolution settles them', async () => {
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna K. (main)', {}, '# Anna Keller\n')));
    await onBranch((tx) => tx.writeEntity('person', person(P(1), 'Anna K. (branch)', {}, '# Anna Keller\n')));
    const plan = (await merge({ dryRun: true })) as unknown as MergePreview;
    expect(plan.status).toBe('preview');
    expect(plan.entries).toHaveLength(1);
    expect(plan.entries[0]).toMatchObject({ id: P(1), change: 'modified', main_changed: true, decision: null });
    expect(plan.entries[0]!.conflicts).toEqual([{ path: '/display_name', base: 'Anna Keller', main: 'Anna K. (main)', branch: 'Anna K. (branch)' }]);
    // AC3 — all: "approve" covers only records without conflicts: the conflicted one is undecided.
    const e0 = await refusal(merge());
    expect(e0.code).toBe('decisions_incomplete');
    expect(e0.status).toBe(400);
    expect(e0.details).toMatchObject({ ids: [P(1)], conflicts: [{ id: P(1), paths: ['/display_name'] }] });
    const e = await refusal(merge({ decisions: [{ id: P(1), decision: 'approve' }] }));
    expect(e.code).toBe('merge_conflicts');
    expect(e.status).toBe(409);
    expect(e.details.conflicts).toEqual([{ id: P(1), paths: ['/display_name'] }]);
    const bad = await refusal(merge({ decisions: [{ id: P(1), decision: 'approve', resolutions: { '/sex': 'branch' } }] }));
    expect(bad.code).toBe('invalid_resolution');
    const res = await merge({ decisions: [{ id: P(1), decision: 'approve', resolutions: { '/display_name': 'branch' } }] });
    expect(res.approved).toEqual([P(1)]);
    expect((await readEntity(root, 'person', P(1))).frontmatter.display_name).toBe('Anna K. (branch)');
    const msg = await git(root, ['show', '-s', '--format=%B', res.merge_commit]);
    expect(msg).toContain('"resolutions":{"/display_name":"branch"}');
  });

  it('needs a decision for every changed record; unknown ids and missing reasoning are refused', async () => {
    await onBranch((tx) => {
      tx.writeEntity('person', person(P(3), 'Clara Keller'));
      tx.writeEntity('person', person(P(4), 'Dora Keller'));
    });
    expect((await refusal(merge({ all: undefined, decisions: [{ id: P(3), decision: 'approve' }] }))).code).toBe('decisions_incomplete');
    expect((await refusal(merge({ decisions: [{ id: P(9), decision: 'approve' }] }))).code).toBe('invalid_decision');
    expect((await refusal(merge({ reasoning: '  ' }))).code).toBe('reasoning_required');
    const res = await merge({ all: undefined, decisions: [{ id: P(3), decision: 'approve' }, { id: P(4), decision: 'reject', reasoning: 'no source yet' }] });
    expect(res).toMatchObject({ approved: [P(3)], rejected: [P(4)] });
    await expect(readEntity(root, 'person', P(4))).rejects.toThrow();
    const msg = await git(root, ['show', '-s', '--format=%B', res.merge_commit]);
    expect(msg).toContain(`{"id":"${P(4)}","decision":"reject","reasoning":"no source yet"}`);
  });

  it('an all-rejected merge still makes a (single-parent, empty) commit on main with the decisions', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller')));
    const before = await sha('refs/heads/main');
    const res = await merge({ all: undefined, decisions: [{ id: P(3), decision: 'reject', reasoning: 'a duplicate' }] });
    expect(res.written).toBe(0);
    expect((await git(root, ['rev-list', '--parents', '-n', '1', res.merge_commit])).trim().split(' ')).toEqual([res.merge_commit, before]);
    expect(await sha(`${res.merge_commit}^{tree}`)).toBe(await sha(`${before}^{tree}`));
    expect((await git(root, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('a deletion on the branch is merged; a delete still referred to on main is refused (dangling_ref)', async () => {
    await onMain((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller', { relations: [rel('sibling', P(1))] })));
    // re-open the branch from the new main
    await git(root, ['worktree', 'remove', '--force', wt]);
    await git(root, ['branch', '-D', 'b1']);
    await createBranch(root, 'b1');
    await git(root, ['worktree', 'add', '-q', wt, 'b1']);
    await onBranch((tx) => tx.deleteEntity('person', P(1)));
    const e = await refusal(merge());
    expect(e.code).toBe('merge_invalid');
    expect(e.status).toBe(422);
    expect(e.details.problems).toEqual([expect.objectContaining({ code: 'dangling_ref', id: P(1), other_id: P(3) })]);
    await onBranch((tx) => tx.deleteEntity('person', P(2)));
    const res = await merge({ all: undefined, decisions: [{ id: P(1), decision: 'reject' }, { id: P(2), decision: 'approve' }] });
    expect(res.approved).toEqual([P(2)]);
    await expect(readEntity(root, 'person', P(2))).rejects.toThrow();
  });

  describe('graph validation (spec §9.4)', () => {
    it('refuses a third birth parent', async () => {
      await onMain((tx) => {
        tx.writeEntity('person', person(P(5), 'Ella Keller', { relations: [rel('parent', P(1)), rel('parent', P(2))] }));
        tx.writeEntity('person', person(P(1), 'Anna Keller', { relations: [rel('child', P(5))] }));
        tx.writeEntity('person', person(P(2), 'Hartmut Keller', { relations: [rel('child', P(5))] }));
      });
      await git(wt, ['merge', '-q', '--ff-only', 'main']);
      await rebuildIndex(branchIndex, wt);
      await onBranch((tx) => {
        tx.writeEntity('person', person(P(6), 'Fritz Keller', { relations: [rel('child', P(5))] }));
        tx.writeEntity('person', person(P(5), 'Ella Keller', { relations: [rel('parent', P(1)), rel('parent', P(2)), rel('parent', P(6))] }));
      });
      const e = await refusal(merge());
      expect(e.details.problems).toEqual([expect.objectContaining({ code: 'too_many_parents', id: P(5) })]);
    });

    it('refuses an ancestry cycle', async () => {
      await onBranch((tx) => {
        tx.writeEntity('person', person(P(1), 'Anna Keller', { relations: [rel('parent', P(2))] }));
        tx.writeEntity('person', person(P(2), 'Hartmut Keller', { relations: [rel('parent', P(1)), rel('child', P(1))] }));
      });
      const e = await refusal(merge());
      const codes = (e.details.problems as { code: string }[]).map((p) => p.code);
      expect(codes).toContain('ancestry_cycle');
    });

    it('refuses a reference to a record that is nowhere, and an asymmetric relation', async () => {
      await onBranch((tx) => tx.writeEntity('person', person(P(1), 'Anna Keller', { relations: [rel('parent', P(2)), rel('spouse', P(9))] })));
      const e = await refusal(merge());
      const problems = e.details.problems as { code: string; other_id?: string }[];
      expect(problems).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'missing_ref', other_id: P(9) }), expect.objectContaining({ code: 'asymmetric_relation', other_id: P(2) })]),
      );
    });

    it('refuses a record that references one the same merge rejects', async () => {
      await onBranch((tx) => {
        tx.writeEntity('person', person(P(3), 'Clara Keller', { relations: [rel('sibling', P(4))] }));
        tx.writeEntity('person', person(P(4), 'Dora Keller', { relations: [rel('sibling', P(3))] }));
      });
      const e = await refusal(merge({ decisions: [{ id: P(4), decision: 'reject' }] }));
      expect(e.details.problems).toEqual([expect.objectContaining({ code: 'missing_ref', id: P(3), other_id: P(4) })]);
      const ok = await merge();
      expect(ok.approved).toEqual([P(3), P(4)]);
    });

    it('a pre-existing asymmetry on main never blocks a merge', async () => {
      await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna Keller', { relations: [rel('parent', P(2))] })));
      await git(wt, ['merge', '-q', '--ff-only', 'main']);
      await rebuildIndex(branchIndex, wt);
      await onBranch((tx) => tx.writeEntity('person', person(P(1), 'Anna M. Keller', { relations: [rel('parent', P(2))] })));
      const res = await merge();
      expect(res.approved).toEqual([P(1)]);
    });

    it('refuses a file that fails its schema', async () => {
      await onBranch((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller')));
      // hand-edit the branch file into something the schema refuses
      const file = path.join(wt, 'people', `${P(3)}.md`);
      const { readFile, writeFile } = await import('node:fs/promises');
      await writeFile(file, (await readFile(file, 'utf8')).replace('visibility: private', 'visibility: everyone'));
      await git(wt, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qam', 'hand edit']);
      const e = await refusal(merge());
      expect(e.details.problems).toEqual([expect.objectContaining({ code: 'schema', id: P(3) })]);
    });
  });

  it('Story 35.5: artifacts with the AR- and the older A- prefix both merge into main', async () => {
    const artifact = (id: string, name: string) => ({
      frontmatter: { ...newFrontmatterBase({ id, type: 'artifact', schemaVersion: 1, now: NOW, by: HUMAN }), display_name: name } as never,
      body: '',
    });
    const AR1 = 'AR-01AAAAAAAAAAAAAAAAAAAAAA01';
    const A2 = 'A-01AAAAAAAAAAAAAAAAAAAAAA02';
    await onBranch((tx) => {
      tx.writeEntity('artifact', artifact(AR1, 'Pocket watch'));
      tx.writeEntity('artifact', artifact(A2, 'Reppot family bible'));
    });
    const preview = (await merge({ dryRun: true })) as unknown as MergePreview;
    expect(preview.entries.map((e) => [e.id, e.type]).sort()).toEqual([[A2, 'artifact'], [AR1, 'artifact']]);
    expect(preview.ignored_paths).toBe(0);
    const res = await merge({ decisions: [{ id: AR1, decision: 'approve' }, { id: A2, decision: 'approve' }] });
    expect(res).toMatchObject({ status: 'merged', written: 2 });
    expect((await readEntity(root, 'artifact', AR1)).frontmatter.display_name).toBe('Pocket watch');
    expect((await readEntity(root, 'artifact', A2)).frontmatter.display_name).toBe('Reppot family bible');
  });

  it('the merge commit reverts with plain git revert (one parent, FR55)', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(1), 'Anna Maria Keller')));
    const res = await merge();
    await git(root, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'revert', '--no-edit', res.merge_commit]);
    expect((await readEntity(root, 'person', P(1))).frontmatter.display_name).toBe('Anna Keller');
  });

  it('a retry with the same request id answers the first result; other arguments are 409', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller')));
    const requestId = newRequestId();
    const first = await merge({ requestId, fingerprint: 'x', keepBranch: true });
    const again = await merge({ requestId, fingerprint: 'x', keepBranch: true });
    expect(again).toEqual(first);
    expect((await refusal(merge({ requestId, fingerprint: 'y' }))).code).toBe('request_id_reused');
  });

  it('writes decisions above 256 KB as parts that parse back', () => {
    const many = Array.from({ length: 3000 }, (_, i) => ({ id: P(i % 90), decision: 'reject', reasoning: `Grund ${'ä'.repeat(100)} ${i}` }));
    const lines = decisionTrailers(many);
    expect(lines[0]![0]).toBe('merge_decisions_json_parts');
    expect(Number(lines[0]![1])).toBe(lines.length - 1);
    const msg = ['merge(b1): T', '', 'request_id: x', 'provenance: human', 'merged_from: refs/heads/b1@abc', ...lines.map(([k, v]) => `${k}: ${v}`)].join('\n');
    expect(parseMergeMessage(msg)!.decisions).toEqual(many);
  });

  it('carries a translation file with its attachment; both sides changed → file conflict', async () => {
    const at = AT1;
    await onMain((tx) => tx.writeEntity('attachment', attachment(at)));
    const { writeFile: wf, mkdir } = await import('node:fs/promises');
    const put = async (r: string, text: string) => {
      await mkdir(path.join(r, 'translations', at), { recursive: true });
      await wf(path.join(r, 'translations', at, 'de.md'), text);
      await git(r, ['add', 'translations']);
      await git(r, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qm', 'tr']);
    };
    await put(wt, 'Lieber Hartmut\n');
    const plan = await planMerge(root, 'b1');
    expect(plan.entries).toEqual([expect.objectContaining({ id: at, type: 'attachment', files: [`translations/${at}/de.md`], conflicts: [] })]);
    await put(root, 'Liebe Anna\n');
    const p2 = await planMerge(root, 'b1');
    expect(p2.entries[0]!.conflicts).toEqual([{ path: `file:translations/${at}/de.md`, base: null, main: 'Liebe Anna\n', branch: 'Lieber Hartmut\n' }]);
    await merge({ all: undefined, decisions: [{ id: at, decision: 'approve', resolutions: { [`file:translations/${at}/de.md`]: 'branch' } }] });
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(path.join(root, 'translations', at, 'de.md'), 'utf8')).toBe('Lieber Hartmut\n');
  });
});

describe('review 29.6 — merge edge cases', () => {
  const corrupt = async (r: string, id: string) => {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(path.join(r, 'people', `${id}.md`), '---\ndisplay_name: [unclosed\n---\n');
    await git(r, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qam', 'broken by hand']);
  };

  it('requires the reviewed tip; a main that changed a record of the plan since is refused when the caller names it', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(1), 'Anna Maria Keller')));
    expect((await refusal(mergeBranch(root, 'b1', { all: 'approve', reasoning: 'ok', requestId: newRequestId(), fingerprint: 'f', provenance: HUMAN, decidedBy: 'owner', identity: ID, mainIndex, validator }))).code).toBe('tip_required');
    const plan = (await merge({ dryRun: true })) as unknown as MergePreview;
    // main changed another record: what is merged is still what was reviewed
    await onMain((tx) => tx.writeEntity('person', person(P(2), 'Hartmut K.')));
    const plan2 = (await merge({ dryRun: true })) as unknown as MergePreview;
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna Keller', { tags: ['checked'] })));
    const e = await refusal(merge({ expectedTip: plan.tip, expectedMain: plan2.main }));
    expect(e.code).toBe('main_moved');
    expect(e.details.ids).toEqual([P(1)]);
    const res = await merge({ expectedTip: plan.tip, expectedMain: await sha('refs/heads/main') });
    expect(res.approved).toEqual([P(1)]);
    expect((await readEntity(root, 'person', P(1))).frontmatter).toMatchObject({ display_name: 'Anna Maria Keller', tags: ['checked'] });
  });

  it('merges when main moved only elsewhere since the dry run', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller')));
    const plan = (await merge({ dryRun: true })) as unknown as MergePreview;
    await onMain((tx) => tx.writeEntity('person', person(P(2), 'Hartmut K.')));
    expect((await merge({ expectedTip: plan.tip, expectedMain: plan.main })).approved).toEqual([P(3)]);
  });

  it('re-merging a kept branch leaves out what the earlier merge decided (rejected and undone stay so; no false conflicts)', async () => {
    await onBranch((tx) => {
      tx.writeEntity('person', person(P(3), 'Clara Keller'));
      tx.writeEntity('person', person(P(4), 'Dora Keller'));
      tx.writeEntity('person', person(P(1), 'Anna Maria Keller'));
    });
    const m1 = await merge({ all: undefined, keepBranch: true, decisions: [{ id: P(1), decision: 'approve' }, { id: P(3), decision: 'approve' }, { id: P(4), decision: 'reject', reasoning: 'no source' }] });
    // main edits the merged record afterwards, and one record's merge is undone
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna M. Keller')));
    await undoMerge(root, m1.merge_commit, { id: P(3), reasoning: 'too early', requestId: newRequestId(), fingerprint: 'u', provenance: HUMAN, identity: ID, mainIndex, validator });
    await onBranch((tx) => tx.writeEntity('person', person(P(5), 'Emil Keller')));
    const plan = await planMerge(root, 'b1');
    expect(plan.merged_since).toBe(m1.merged_from.split('@')[1]);
    expect(plan.entries.map((e) => e.id)).toEqual([P(5)]);
    const m2 = await merge({ keepBranch: true });
    expect(m2.approved).toEqual([P(5)]);
    await expect(readEntity(root, 'person', P(4))).rejects.toThrow();
    await expect(readEntity(root, 'person', P(3))).rejects.toThrow();
    expect((await readEntity(root, 'person', P(1))).frontmatter.display_name).toBe('Anna M. Keller');
    expect(await git(root, ['show', '-s', '--format=%B', m2.merge_commit])).toContain(`merged_since: ${plan.merged_since}`);
    // a record changed again on the branch after the merge comes back for a decision
    await onBranch((tx) => tx.writeEntity('person', person(P(4), 'Dora Keller (with source)')));
    expect((await planMerge(root, 'b1')).entries.map((e) => e.id)).toEqual([P(4)]);
  });

  it('two identical calls at once make one merge: the second answers the first result', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller')));
    const requestId = newRequestId();
    const before = await sha('refs/heads/main');
    const [a, b] = await Promise.all([merge({ requestId, fingerprint: 'same', keepBranch: true }), merge({ requestId, fingerprint: 'same', keepBranch: true })]);
    expect(b).toEqual(a);
    expect((await git(root, ['rev-list', '--count', `${before}..main`])).trim()).toBe('1');
  });

  it('a readable branch version replaces an unreadable main file when the branch is chosen', async () => {
    await corrupt(root, P(1));
    await onBranch((tx) => tx.writeEntity('person', person(P(1), 'Anna Maria Keller')));
    const plan = await planMerge(root, 'b1');
    expect(plan.entries[0]!.conflicts).toEqual([expect.objectContaining({ path: 'entity', main: 'unreadable', branch: 'readable' })]);
    const res = await merge({ all: undefined, decisions: [{ id: P(1), decision: 'approve', resolutions: { entity: 'branch' } }] });
    expect(res.written).toBe(1);
    expect((await readEntity(root, 'person', P(1))).frontmatter.display_name).toBe('Anna Maria Keller');
  });

  it('refuses resolutions on a rejected record', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller')));
    expect((await refusal(merge({ all: undefined, decisions: [{ id: P(3), decision: 'reject', resolutions: { '/display_name': 'main' } }] }))).code).toBe('invalid_resolution');
  });

  it('marks an approved record main already had as unchanged in the decision line', async () => {
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna Maria Keller')));
    await onBranch((tx) => {
      tx.writeEntity('person', person(P(1), 'Anna Maria Keller'));
      tx.writeEntity('person', person(P(3), 'Clara Keller'));
    });
    const res = await merge();
    const parsed = parseMergeMessage(await git(root, ['show', '-s', '--format=%B', res.merge_commit]))!;
    expect(parsed.decisions).toEqual([{ id: P(1), decision: 'approve', unchanged: true }, { id: P(3), decision: 'approve' }]);
  });

  it('the branch is reported deleted even when the clean-up after the delete fails', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller')));
    const res = await merge({
      afterDelete: () => {
        throw new Error('clean-up failed');
      },
    });
    expect(res.branch_deleted).toBe(true);
  });

  it('reads the branch from merged_from when the title holds "): "', () => {
    const msg = ['merge(ai/x/y): Keller (1900): letters', '', 'merged_from: refs/heads/ai/x/y@0123456789abcdef0123456789abcdef01234567', 'merge_decisions_json: []'].join('\n');
    expect(parseMergeMessage(msg)).toMatchObject({ branch: 'ai/x/y', title: 'Keller (1900): letters', tip: '0123456789abcdef0123456789abcdef01234567' });
  });

  it('reads the reasoning as merges always have: indented lines below a key line still count (Story 35.11 review)', () => {
    const msg = ['merge(ai/x/y): Letters', '', 'reasoning: |', '  first', '', '  second', 'merged_from: refs/heads/ai/x/y@0123456789abcdef0123456789abcdef01234567', '  third', 'merge_decisions_json: []', '', 'Via-Token: t'].join('\n');
    expect(parseMergeMessage(msg)!.reasoning).toBe('first\n\nsecond\nthird');
  });

  it('writes decisions as parts when their UTF-8 bytes pass 256 KB, even under 256 K characters', () => {
    const many = Array.from({ length: 700 }, (_, i) => ({ id: P(i % 90), decision: 'reject', reasoning: `${'ä'.repeat(200)} ${i}` }));
    expect(JSON.stringify(many).length).toBeLessThan(256 * 1024);
    const lines = decisionTrailers(many);
    expect(lines[0]![0]).toBe('merge_decisions_json_parts');
  });

  it('refuses a translation for an attachment that is not on main, and deleting an attachment whose translation stays', async () => {
    const { writeFile: wf, mkdir } = await import('node:fs/promises');
    const put = async (r: string, text: string) => {
      await mkdir(path.join(r, 'translations', AT1), { recursive: true });
      await wf(path.join(r, 'translations', AT1, 'de.md'), text);
      await git(r, ['add', 'translations']);
      await git(r, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qm', 'tr']);
    };
    await put(wt, 'Lieber Hartmut\n');
    const e = await refusal(merge());
    expect(e.code).toBe('merge_invalid');
    expect(e.details.problems).toEqual([expect.objectContaining({ code: 'missing_ref', id: AT1 })]);
  });

  it('refuses deleting an attachment whose translation stays on main', async () => {
    const { writeFile: wf, mkdir } = await import('node:fs/promises');
    await onMain((tx) => tx.writeEntity('attachment', attachment(AT1)));
    await mkdir(path.join(root, 'translations', AT1), { recursive: true });
    await wf(path.join(root, 'translations', AT1, 'de.md'), 'Liebe Anna\n');
    await git(root, ['add', 'translations']);
    await git(root, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qm', 'tr']);
    await git(wt, ['merge', '-q', '--ff-only', 'main']);
    await rebuildIndex(branchIndex, wt);
    await onBranch((tx) => tx.deleteEntity('attachment', AT1));
    const e = await refusal(merge());
    expect(e.details.problems).toEqual([expect.objectContaining({ code: 'dangling_ref', id: AT1 })]);
  });

  it('a reference main already had dangling, or an old cycle, never blocks a merge', async () => {
    // written on main by hand (bypassing nothing the app checks on a direct write)
    await onMain((tx) => {
      tx.writeEntity('person', person(P(1), 'Anna Keller', { relations: [rel('parent', P(2)), rel('child', P(2)), rel('spouse', P(9))] }));
      tx.writeEntity('person', person(P(2), 'Hartmut Keller', { relations: [rel('parent', P(1)), rel('child', P(1))] }));
    });
    await git(wt, ['merge', '-q', '--ff-only', 'main']);
    await rebuildIndex(branchIndex, wt);
    await onBranch((tx) => tx.writeEntity('person', person(P(1), 'Anna M. Keller', { relations: [rel('parent', P(2)), rel('child', P(2)), rel('spouse', P(9))] })));
    expect((await merge()).approved).toEqual([P(1)]);
  });
});

describe('undoMerge (spec §9.7)', () => {
  const undo = (commit: string, opts: Partial<Parameters<typeof undoMerge>[2]> = {}) =>
    undoMerge(root, commit, { reasoning: 'wrong family', requestId: newRequestId(), fingerprint: 'u', provenance: HUMAN, identity: ID, mainIndex, validator, ...opts });

  it('puts back one record to its version just before the merge, as a new commit on main; listMerges shows it undone', async () => {
    await onBranch((tx) => {
      tx.writeEntity('person', person(P(1), 'Anna Maria Keller'));
      tx.writeEntity('person', person(P(3), 'Clara Keller'));
    });
    const m = await merge();
    const u = await undo(m.merge_commit, { id: P(3) });
    expect(u).toMatchObject({ status: 'undone', undone_ids: [P(3)], undoes_merge: m.merge_commit });
    await expect(readEntity(root, 'person', P(3))).rejects.toThrow();
    expect((await readEntity(root, 'person', P(1))).frontmatter.display_name).toBe('Anna Maria Keller');
    expect(getEntityRow(mainIndex, P(3))).toBeUndefined();
    const msg = await git(root, ['show', '-s', '--format=%B', u.commit]);
    expect(msg.split('\n')[0]).toBe(`undo(merge:${P(3)}): b1`);
    expect(msg).toContain(`undoes_merge: ${m.merge_commit}`);
    const list = await listMerges(root);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ commit: m.merge_commit, branch: 'b1', undone_ids: [P(3)] });
    expect((await refusal(undo(m.merge_commit, { id: P(2) }))).code).toBe('not_in_merge');
  });

  it('reverts a whole merge, and refuses one whose records changed on main since', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(1), 'Anna Maria Keller')));
    const m = await merge();
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna M. Keller')));
    const e = await refusal(undo(m.merge_commit));
    expect(e.code).toBe('changed_since_merge');
    expect(e.details.ids).toEqual([P(1)]);
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna Maria Keller')));
    // content equal again, but the file was rewritten: still "changed since" only if content differs
    const ok = await undo(m.merge_commit);
    expect(ok.undone_ids).toEqual([P(1)]);
    expect((await readEntity(root, 'person', P(1))).frontmatter.display_name).toBe('Anna Keller');
  });

  it('after one record is undone, the whole revert undoes the rest; undoing it again is already_undone', async () => {
    await onBranch((tx) => {
      tx.writeEntity('person', person(P(1), 'Anna Maria Keller'));
      tx.writeEntity('person', person(P(3), 'Clara Keller'));
    });
    const m = await merge();
    await undo(m.merge_commit, { id: P(3) });
    expect((await refusal(undo(m.merge_commit, { id: P(3) }))).code).toBe('already_undone');
    const all = await undo(m.merge_commit);
    expect(all.undone_ids).toEqual([P(1)]);
    expect((await readEntity(root, 'person', P(1))).frontmatter.display_name).toBe('Anna Keller');
    expect((await listMerges(root))[0]!.undone_ids).toEqual([P(1), P(3)]);
    expect((await refusal(undo(m.merge_commit))).code).toBe('already_undone');
  });

  it('refuses an undo that would leave a one-sided relation or a dangling reference', async () => {
    await onBranch((tx) => {
      tx.writeEntity('person', person(P(3), 'Clara Keller', { relations: [rel('sibling', P(1))] }));
      tx.writeEntity('person', person(P(1), 'Anna Keller', { relations: [rel('sibling', P(3))] }));
    });
    const m = await merge();
    const one = await refusal(undo(m.merge_commit, { id: P(1) }));
    expect(one.code).toBe('merge_invalid');
    expect((one.details.problems as { code: string }[]).map((p) => p.code)).toContain('asymmetric_relation');
    await onMain((tx) => tx.writeEntity('person', person(P(2), 'Hartmut Keller', { relations: [rel('sibling', P(3))] })));
    const e = await refusal(undo(m.merge_commit));
    expect(e.details.problems).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'dangling_ref', id: P(3), other_id: P(2) })]));
  });

  it('refuses a merge-shaped commit that is not on main\'s first-parent line', async () => {
    const mainTip = await sha('refs/heads/main');
    const side = (
      await git(root, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit-tree', `${mainTip}^{tree}`, '-p', mainTip, '-m', `merge(x): X\n\nmerged_from: refs/heads/x@${mainTip}\nmerge_decisions_json: []`])
    ).trim();
    await git(root, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'merge', '-q', '--no-ff', '-m', 'sync', side]);
    expect((await refusal(undo(side))).code).toBe('merge_not_found');
  });

  it('refuses a commit that is not a merge', async () => {
    expect((await refusal(undo(await sha('refs/heads/main')))).code).toBe('merge_not_found');
  });
});

describe('updateBranchFromMain (spec §9.8)', () => {
  const update = (opts: Partial<Parameters<typeof updateBranchFromMain>[2]> = {}) =>
    updateBranchFromMain(root, 'b1', { branchRoot: wt, branchIndex, requestId: newRequestId(), fingerprint: 'u', provenance: HUMAN, identity: ID, validator, ...opts });

  it('brings main in with a two-parent commit on the branch; the next merge base is main', async () => {
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna K. (main)', {}, '# Anna Keller\n')));
    await onBranch((tx) => tx.writeEntity('person', person(P(2), 'Hartmut K. (branch)')));
    await requestBranchReview(wt, 'b1', { summary: 'Hartmut done', by: 'owner' });
    const mainTip = await sha('refs/heads/main');
    const tip = await sha('refs/heads/b1');
    const res = await update();
    // an update from main is bookkeeping: the review request stands
    expect((await readBranchMeta(root, 'b1')).review).toMatchObject({ requested: true, summary: 'Hartmut done' });
    expect((await readBranchMeta(root, 'b1')).changes).toBe(1);
    expect(res).toMatchObject({ status: 'updated', updated: [P(1)] });
    const commit = (res as { commit: string }).commit;
    expect((await git(root, ['rev-list', '--parents', '-n', '1', commit])).trim().split(' ')).toEqual([commit, tip, mainTip]);
    expect(await sha('refs/heads/b1')).toBe(commit);
    expect((await git(root, ['merge-base', 'main', 'b1'])).trim()).toBe(mainTip);
    expect((await readEntity(wt, 'person', P(1))).frontmatter.display_name).toBe('Anna K. (main)');
    expect(getEntityRow(branchIndex, P(1))?.display_name).toBe('Anna K. (main)');
    expect((await git(wt, ['status', '--porcelain'])).trim()).toBe('');
    expect((await git(root, ['show', '-s', '--format=%s', commit])).trim()).toMatch(/^branch\(update\): main@/);
    // main keeps single-parent history
    expect((await git(root, ['rev-list', '--min-parents=2', 'main'])).trim()).toBe('');
    // the update is bookkeeping for `ahead`
    expect((await branchStatus(root)).branches.find((b) => b.name === 'b1')).toMatchObject({ ahead: 1, behind: 0 });
    // the next merge carries only the branch's own change
    const plan = await planMerge(root, 'b1');
    expect(plan.entries.map((e) => e.id)).toEqual([P(2)]);
    expect((await update()).status).toBe('up_to_date');
  });

  it('review 35.9: the dry run\'s tips pin the update; a moved main or branch is refused and nothing changes', async () => {
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna K. (main)', {}, '# Anna Keller\n')));
    const plan = (await update({ dryRun: true })) as MergePreview;
    const tip = await sha('refs/heads/b1');
    // main moves after the preview: the same resolutions would settle values nobody saw
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna K. (main, later)', {}, '# Anna Keller\n')));
    const e = await refusal(update({ expectedTip: plan.tip, expectedMain: plan.main }));
    expect(e.code).toBe('main_moved');
    expect(e.details.main).toBe(await sha('refs/heads/main'));
    expect(await sha('refs/heads/b1')).toBe(tip);
    // the branch moves after a fresh preview
    const again = (await update({ dryRun: true })) as MergePreview;
    await onBranch((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller')));
    const b = await refusal(update({ expectedTip: again.tip, expectedMain: again.main }));
    expect(b.code).toBe('branch_moved');
    // pinned to what is there now (short ids too): it goes through
    const now = (await update({ dryRun: true })) as MergePreview;
    expect(await update({ expectedTip: now.tip.slice(0, 12), expectedMain: now.main.toUpperCase() })).toMatchObject({ status: 'updated', updated: [P(1)] });
  });

  it('refuses an update that would leave the branch with a dangling reference (graph checked on the branch)', async () => {
    await onBranch((tx) => tx.writeEntity('person', person(P(3), 'Clara Keller', { relations: [rel('sibling', P(2))] })));
    await onMain((tx) => tx.deleteEntity('person', P(2)));
    const e = await refusal(update());
    expect(e.code).toBe('merge_invalid');
    expect(e.details.problems).toEqual([expect.objectContaining({ code: 'dangling_ref', id: P(2), other_id: P(3) })]);
    expect((await readEntity(wt, 'person', P(2))).frontmatter.display_name).toBe('Hartmut Keller');
  });

  it('a retry after the commit step failed really updates: the ledger row comes after the commit (Story 35.4, I-5)', async () => {
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna K. (main)', {}, '# Anna Keller\n')));
    const tip = await sha('refs/heads/b1');
    const requestId = newRequestId();
    // git's own lock on the branch ref makes the update-ref step fail, after the files were written.
    const lock = path.join(root, '.git', 'refs', 'heads', 'b1.lock');
    await writeFile(lock, '');
    await expect(update({ requestId })).rejects.toThrow();
    expect(await sha('refs/heads/b1')).toBe(tip);
    expect((await git(wt, ['status', '--porcelain', '--untracked-files=no'])).trim()).toBe('');
    await rm(lock);
    const res = await update({ requestId });
    expect(res).toMatchObject({ status: 'updated', updated: [P(1)] });
    const commit = (res as { commit: string }).commit;
    expect(await sha('refs/heads/b1')).toBe(commit);
    expect((await readEntity(wt, 'person', P(1))).frontmatter.display_name).toBe('Anna K. (main)');
    // …and the retry after that answers the same result.
    expect(await update({ requestId })).toEqual(res);
  });

  it('a commit-less update row recorded before 35.4 does not answer a retry: the update runs', async () => {
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna K. (main)', {}, '# Anna Keller\n')));
    const requestId = newRequestId();
    recordProcessedRequest(branchIndex, requestId, { ok: true, data: { operation: 'update_branch_from_main', fingerprint: 'u', result: { branch: 'b1', updated: [P(1)] } } });
    const res = await update({ requestId });
    expect(res).toMatchObject({ status: 'updated', updated: [P(1)] });
    expect(await sha('refs/heads/b1')).toBe((res as { commit: string }).commit);
    expect(await update({ requestId })).toEqual(res);
  });

  it('review 35.4: a recorded update whose commit never reached the branch (stopped before update-ref) runs again', async () => {
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna K. (main)', {}, '# Anna Keller\n')));
    const requestId = newRequestId();
    // The row an update writes just before `update-ref`, naming a commit that is not on the branch.
    const notOnBranch = await sha('refs/heads/main');
    recordProcessedRequest(branchIndex, requestId, { operation: 'update_branch_from_main', fingerprint: 'u', result: { status: 'updated', branch: 'b1', updated: [P(1)], commit: notOnBranch } });
    const res = await update({ requestId });
    expect(res).toMatchObject({ status: 'updated', updated: [P(1)] });
    const commit = (res as { commit: string }).commit;
    expect(commit).not.toBe(notOnBranch);
    expect(await sha('refs/heads/b1')).toBe(commit);
    // …and once main moves on, a retry still answers the first update (no second one under the id).
    await onMain((tx) => tx.writeEntity('person', person(P(2), 'Hartmut K. (main)')));
    expect(await update({ requestId })).toEqual(res);
    expect(await sha('refs/heads/b1')).toBe(commit);
  });

  it('review 35.4: the request id stays claimed for the branch for the whole update (another branch cannot apply it meanwhile)', async () => {
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Anna K. (main)', {}, '# Anna Keller\n')));
    useLedger(branchIndex, mainIndex, 'b1');
    const other = await IndexDatabase.openInMemory();
    useLedger(other, mainIndex, 'b2');
    const requestId = newRequestId();
    // Hold the branch's write lock, so the update waits right after it started.
    let unlock!: () => void;
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = withRepoWriteLock(wt, 'test', () => new Promise<void>((r) => { unlock = r; locked(); }));
    await isLocked;
    const running = update({ requestId });
    expect(() => claimRequest(other, requestId)).toThrow(RequestIdReusedError);
    unlock();
    await holder;
    expect(await running).toMatchObject({ status: 'updated' });
    claimRequest(other, requestId)(); // the claim is gone; the row now answers for b1
    expect(() => getProcessedRequest(other, requestId)).toThrow(RequestIdReusedError);
    forgetLedger(branchIndex);
    other.close();
  });

  it('conflicts need resolutions per record', async () => {
    await onMain((tx) => tx.writeEntity('person', person(P(1), 'Main name', {}, '# Anna Keller\n')));
    await onBranch((tx) => tx.writeEntity('person', person(P(1), 'Branch name', {}, '# Anna Keller\n')));
    const e = await refusal(update());
    expect(e.code).toBe('merge_conflicts');
    expect(e.details.conflicts).toEqual([{ id: P(1), paths: ['/display_name'] }]);
    const res = await update({ resolutions: { [P(1)]: { '/display_name': 'branch' } } });
    expect(res.status).toBe('updated');
    expect((await readEntity(wt, 'person', P(1))).frontmatter.display_name).toBe('Branch name');
    const plan = await planMerge(root, 'b1');
    expect(plan.entries).toEqual([expect.objectContaining({ id: P(1), conflicts: [], main_changed: false })]);
  });
});
