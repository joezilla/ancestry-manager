/**
 * Sync and index performance bench (I-13, I-14).
 *
 * A generated archive of invented people (default 3,000) and the app's own
 * writes on it, then the times of what sync, the branch list and the blob
 * audit do with it. Each part also proves that the index after the app's
 * writes equals the index a re-index over the same commits (what sync used
 * to do) and a full rebuild give, table by table.
 *
 * Skipped by default. Run:
 *   SKIP_BENCH=0 npx vitest --run packages/core/src/git/sync-performance.bench.test.ts
 * Knobs: BENCH_PEOPLE (3000), BENCH_WRITES (150), BENCH_RUNS (3), BENCH_BRANCHES (20).
 */
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IndexDatabase, indexDatabasePath } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { SchemaValidator } from '../schema-validation/validator.js';
import { initializeDataRepo, newFrontmatterBase, writeEntityFile } from '../canonical-store/write.js';
import { ENTITY_DIRECTORIES } from '../canonical-store/paths.js';
import { newPersonId, newRequestId } from '../ids/index.js';
import { withTransaction } from '../transaction/with-transaction.js';
import { stage } from '../staging/stage.js';
import { approve } from '../staging/approve.js';
import { reject } from '../staging/reject.js';
import { rebuild as rebuildStaging } from '../staging/rebuild.js';
import { createLocalBlobStore } from '../blobs/local.js';
import { auditBlobs } from '../attachments/audit.js';
import { onPerf, setPerfEnabledForTests } from '../perf/index.js';
import { git } from './exec.js';
import { branchStatus, MAIN_BRANCH } from './branches.js';
import { readBranchMeta } from './branch-open.js';
import { catchUpIndex, changedPaths, readIndexHead, refreshIndexForPaths, writeIndexHead } from './sync.js';
import * as branchOpenModule from './branch-open.js';
import { diffIndexDumps, dumpIndexTables } from '../index-db/table-dump.js';

const RUN = process.env.SKIP_BENCH === '0';
const PEOPLE = Number(process.env.BENCH_PEOPLE ?? 3000);
const WRITES = Number(process.env.BENCH_WRITES ?? 150);
const RUNS = Number(process.env.BENCH_RUNS ?? 3);
const BRANCHES = Number(process.env.BENCH_BRANCHES ?? 20);
const ID = { name: 'Bench', email: 'bench@example.invalid' };
const AGENT = { kind: 'agent' as const, model: 'bench-model', version: '1', prompt_template_id: 'bench-v1' };
const FIRST = ['Otto', 'Anna', 'Karl', 'Greta', 'Lukas', 'Elise', 'Hermann', 'Ingrid'];
const LAST = ['Reppot', 'Brandel', 'Osterkamp', 'Wendling', 'Quaast'];
const GITC = ['-c', `user.name=${ID.name}`, '-c', `user.email=${ID.email}`];

/** Results go to a file too: vitest may hide the output of passing tests. */
const OUT = process.env.BENCH_OUT ?? path.join(tmpdir(), 'ancestry-sync-bench.txt');
const report = async (text: string): Promise<void> => {
  process.stdout.write(`${text}\n`);
  await appendFile(OUT, `${text}\n`);
};
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const ms = (n: number): string => `${n.toFixed(1)} ms`;
/** Every index table; `index_meta` holds one-time backfill markers with the time they ran (a full rebuild sets them again), not data from files. */
const dump = (index: IndexDatabase) => dumpIndexTables(index, { skip: ['index_meta'] });

function personFile(id: string, n: number, parent: string | null, now: string) {
  return {
    frontmatter: {
      // `created` stays (the index keeps a record's first `created` on update, as the app never changes it).
      ...newFrontmatterBase({ id, type: 'person', schemaVersion: 1, now, by: { kind: 'human' } }),
      created: '2026-01-01T00:00:00.000Z',
      display_name: `${LAST[n % LAST.length]}, ${FIRST[n % FIRST.length]} (${1800 + (n % 150)})`,
      sex: n % 2 === 0 ? 'male' : 'female',
      tags: n % 7 === 0 ? ['bench', `gen-${n % 5}`] : [],
      relations: parent ? [{ kind: 'parent', other_id: parent, surety: 'medium' }] : [],
    },
    body: `Invented person number ${n}, lived in Testburg.\n`,
  } as never;
}

interface Archive {
  root: string;
  index: IndexDatabase;
  ids: string[];
  cleanup: () => Promise<void>;
}

async function makeArchive(validator: SchemaValidator, people: number): Promise<Archive> {
  const root = await mkdtemp(path.join(tmpdir(), 'ancestry-sync-bench-'));
  await initializeDataRepo(root);
  await git(root, ['init', '-q', '-b', 'main']);
  const now = '2026-01-01T00:00:00.000Z';
  const ids: string[] = [];
  for (let n = 0; n < people; n++) {
    const id = newPersonId();
    await writeEntityFile(root, 'person', id, personFile(id, n, n > 0 ? ids[Math.floor((n - 1) / 2)]! : null, now));
    ids.push(id);
  }
  await git(root, ['add', '-A']);
  await git(root, [...GITC, 'commit', '-q', '-m', 'generated archive']);
  // The index file beside its index-head, as the server keeps it (an in-memory index never moves index-head).
  const index = await IndexDatabase.open(indexDatabasePath(root));
  await rebuildIndex(index, root);
  await rebuildStaging(index, root);
  await writeIndexHead(root, (await git(root, ['rev-parse', 'HEAD'])).trim());
  void validator;
  return { root, index, ids, cleanup: async () => (index.close(), rm(root, { recursive: true, force: true })) };
}

/** The app's own writes: person edits, proposals, approvals and rejections. */
async function appWrites(a: Archive, validator: SchemaValidator, writes: number): Promise<{ perWriteMs: number }> {
  const t0 = performance.now();
  const now = '2026-02-01T00:00:00.000Z';
  for (let i = 0; i < writes; i++) {
    const id = a.ids[(i * 17) % a.ids.length]!;
    const r = await withTransaction(
      { dataRepoRoot: a.root, index: a.index, validator, identity: ID, meta: { operation: 'update_person_metadata', summary: 'bench edit', requestId: newRequestId(), provenance: { kind: 'human' } } },
      (tx) => tx.writeEntity('person', personFile(id, i + 1, null, now)),
    );
    if (!r.ok) throw new Error(`write failed: ${JSON.stringify(r.errors)}`);
  }
  const perWriteMs = (performance.now() - t0) / writes;
  const proposals: Array<{ req: string; person: string }> = [];
  for (let i = 0; i < 20; i++) {
    const req = newRequestId();
    const person = newPersonId();
    const r = await stage({ dataRepoRoot: a.root, index: a.index, validator, identity: ID, now: () => now, args: { requestId: req, batchId: 'bench-batch', proposedBy: AGENT, targetEntity: person, operation: 'create_person', payload: { id: person, display_name: `Reppot, Proposed ${i}` } } });
    if (!r.ok) throw new Error('stage failed');
    proposals.push({ req, person });
  }
  for (const [i, p] of proposals.entries()) {
    if (i >= 16) break; // four stay open
    if (i % 2 === 0) {
      const r = await approve({
        dataRepoRoot: a.root,
        index: a.index,
        validator,
        identity: ID,
        now: () => now,
        args: {
          stagedRequestId: p.req,
          approvalRequestId: newRequestId(),
          humanReasoning: 'bench approval',
          applyFn: (tx, payload) => {
            const q = payload as { id: string; display_name: string };
            tx.writeEntity('person', { frontmatter: { ...newFrontmatterBase({ id: q.id, type: 'person', schemaVersion: 1, now, by: { kind: 'human' } }), display_name: q.display_name }, body: '' } as never);
          },
        },
      });
      if (!r.ok) throw new Error('approve failed');
    } else {
      const r = await reject({ dataRepoRoot: a.root, index: a.index, validator, identity: ID, now: () => now, args: { stagedRequestId: p.req, rejectionRequestId: newRequestId(), humanReasoning: 'bench rejection' } } as never);
      if (!r.ok) throw new Error('reject failed');
    }
  }
  return { perWriteMs };
}

/** What sync ran inside the write lock before 35.17 when index-head lagged: a re-index of index-head..HEAD. */
async function forcedReindex(a: Archive, from: string): Promise<void> {
  const head = (await git(a.root, ['rev-parse', 'HEAD'])).trim();
  const paths = await changedPaths(a.root, from, head);
  await refreshIndexForPaths(a.index, a.root, paths, { from, to: head });
}

describe.skipIf(!RUN)('sync and index performance bench', () => {
  let validator: SchemaValidator;
  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });
  afterAll(() => setPerfEnabledForTests(undefined));

  it(`sync catch-up after ${WRITES} app writes on ${PEOPLE} people`, async () => {
    const catchUp: number[] = [];
    const perWrite: number[] = [];
    const reindex: number[] = [];
    for (let run = 0; run < RUNS; run++) {
      const a = await makeArchive(validator, PEOPLE);
      try {
        const start = (await readIndexHead(a.root))!;
        // What the server does at start (and 35.17 relies on): catch up, which also tracks index-head.
        await catchUpIndex(a.index, a.root);
        const w = await appWrites(a, validator, WRITES);
        perWrite.push(w.perWriteMs);
        // Every app commit proved its changes were indexed, so index-head followed them.
        expect.soft(await readIndexHead(a.root)).toBe((await git(a.root, ['rev-parse', 'HEAD'])).trim());
        const live = dump(a.index);
        // The sync step: catch up when index-head is behind HEAD.
        let t = performance.now();
        await catchUpIndex(a.index, a.root);
        catchUp.push(performance.now() - t);
        expect.soft(diffIndexDumps(live, dump(a.index))).toEqual([]);
        // The old work, forced, for its time and to prove it changes nothing.
        t = performance.now();
        await forcedReindex(a, start);
        reindex.push(performance.now() - t);
        expect.soft(diffIndexDumps(live, dump(a.index))).toEqual([]);
        // And a full rebuild from the files and history gives the same tables.
        await rebuildIndex(a.index, a.root);
        await rebuildStaging(a.index, a.root);
        expect.soft(diffIndexDumps(live, dump(a.index))).toEqual([]);
      } finally {
        await a.cleanup();
      }
    }
    await report(`[bench] people=${PEOPLE} writes=${WRITES} runs=${RUNS}\n  sync catch-up (as run): median ${ms(median(catchUp))} [${catchUp.map(ms).join(', ')}]\n  re-index of the app's commits (old sync work): median ${ms(median(reindex))} [${reindex.map(ms).join(', ')}]\n  per app write: median ${ms(median(perWrite))} [${perWrite.map(ms).join(', ')}]`);
  }, 900_000);

  it(`sync catch-up after one app import of 2,100 people (full-rebuild threshold)`, async () => {
    const catchUp: number[] = [];
    for (let run = 0; run < RUNS; run++) {
      const a = await makeArchive(validator, PEOPLE);
      try {
        await catchUpIndex(a.index, a.root);
        const now = '2026-03-01T00:00:00.000Z';
        const r = await withTransaction(
          { dataRepoRoot: a.root, index: a.index, validator, identity: ID, meta: { operation: 'import', summary: 'bench import', requestId: newRequestId(), provenance: { kind: 'human' } } },
          (tx) => {
            for (let n = 0; n < 2100; n++) {
              const id = newPersonId();
              tx.writeEntity('person', personFile(id, n, null, now));
            }
          },
        );
        if (!r.ok) throw new Error('import failed');
        expect.soft(await readIndexHead(a.root)).toBe((await git(a.root, ['rev-parse', 'HEAD'])).trim());
        const live = dump(a.index);
        const t = performance.now();
        await catchUpIndex(a.index, a.root);
        catchUp.push(performance.now() - t);
        expect.soft(diffIndexDumps(live, dump(a.index))).toEqual([]);
      } finally {
        await a.cleanup();
      }
    }
    await report(`[bench] import 2,100 on ${PEOPLE}: sync catch-up median ${ms(median(catchUp))} [${catchUp.map(ms).join(', ')}]`);
  }, 900_000);

  it(`branch list with ${BRANCHES} branches`, async () => {
    const a = await makeArchive(validator, 200);
    try {
      for (let b = 0; b < BRANCHES; b++) {
        const name = b % 2 ? `hypo/bench-${b}` : `bench-${b}`;
        const wt = path.join(a.root, '..', `${path.basename(a.root)}-wt-${b}`);
        await git(a.root, ['worktree', 'add', '-q', '-b', name, wt, MAIN_BRANCH]);
        await git(wt, [...GITC, 'commit', '-q', '--allow-empty', '-m', `branch(open): Bench ${b}\n\nbranch_title: Bench ${b}\nbranch_kind: ${b % 2 ? 'hypo' : 'plain'}\nopened_by: bench`]);
        for (let c = 0; c < 3; c++) {
          await mkdir(path.join(wt, 'staging', 'bench'), { recursive: true });
          await writeFile(path.join(wt, 'staging', 'bench', `01ARZ3NDEKTSV4RRFFQ69G5F${String(b).padStart(2, '0')}`.slice(0, 26) + `.md`), `x${c}\n`);
          await git(wt, ['add', '-A']);
          await git(wt, [...GITC, 'commit', '-q', '--allow-empty', '-m', `update_person(x): work ${c}`]);
        }
        await git(a.root, ['worktree', 'remove', '--force', wt]);
      }
      // A few commits on main so branches are behind.
      for (let c = 0; c < 5; c++) await git(a.root, [...GITC, 'commit', '-q', '--allow-empty', '-m', `update_person(x): main ${c}`]);

      setPerfEnabledForTests(true);
      let spawns = 0;
      const off = onPerf((e) => {
        if (e.kind === 'span' && e.name.startsWith('git.')) spawns++;
      });
      const before: number[] = [];
      let beforeSpawns = 0;
      const after: number[] = [];
      let afterSpawns = 0;
      let oldShape: unknown;
      let newShape: unknown;
      for (let run = 0; run < RUNS; run++) {
        spawns = 0;
        let t = performance.now();
        // The server's list before 35.17: branchStatus, then readBranchMeta per branch, four at a time.
        const s = await branchStatus(a.root);
        const metas = new Array(s.branches.length);
        let next = 0;
        await Promise.all(
          Array.from({ length: 4 }, async () => {
            while (next < s.branches.length) {
              const at = next++;
              const b = s.branches[at]!;
              metas[at] = await readBranchMeta(a.root, b.name);
            }
          }),
        );
        before.push(performance.now() - t);
        beforeSpawns = spawns;
        oldShape = s.branches.map((b, i) => ({ ...b, meta: metas[i] }));
        const listed = (branchOpenModule as unknown as { listBranchesWithMeta?: (repo: string) => Promise<{ branches: Array<{ name: string; ahead: number; behind: number; meta: unknown }> }> }).listBranchesWithMeta;
        if (listed) {
          spawns = 0;
          t = performance.now();
          const l = await listed(a.root);
          after.push(performance.now() - t);
          afterSpawns = spawns;
          newShape = l.branches.map((b) => ({ name: b.name, ahead: b.ahead, behind: b.behind, meta: b.meta }));
        }
      }
      off();
      setPerfEnabledForTests(undefined);
      if (newShape !== undefined) expect(newShape).toEqual(oldShape);
      await report(`[bench] branch list, ${BRANCHES} branches: per-branch reads median ${ms(median(before))} (${beforeSpawns} git spawns)${after.length ? `; batched median ${ms(median(after))} (${afterSpawns} git spawns)` : ''}`);
    } finally {
      await a.cleanup();
    }
  }, 900_000);

  it('blob audit over many refs', async () => {
    const a = await makeArchive(validator, 50);
    const storeDir = await mkdtemp(path.join(tmpdir(), 'ancestry-sync-bench-blobs-'));
    try {
      const dir = path.join(a.root, ENTITY_DIRECTORIES.attachment);
      await mkdir(dir, { recursive: true });
      const hex = (n: number) => n.toString(16).padStart(64, '0');
      for (let n = 0; n < 3000; n++) await writeFile(path.join(dir, `AT-BENCH${String(n).padStart(6, '0')}.md`), `---\nsha256: ${hex(n)}\n---\n`);
      await git(a.root, ['add', '-A']);
      await git(a.root, [...GITC, 'commit', '-q', '-m', 'attachments']);
      // 40 refs, each a few files apart.
      for (let r = 0; r < 40; r++) {
        await writeFile(path.join(dir, `AT-BENCHREF${String(r).padStart(3, '0')}.md`), `---\nsha256: ${hex(100000 + r)}\n---\n`);
        await git(a.root, ['add', '-A']);
        await git(a.root, [...GITC, 'commit', '-q', '-m', `ref ${r}`]);
        await git(a.root, r % 2 ? ['tag', `discarded/bench-${r}/2026-01-01T00-00-00-000Z`] : ['branch', `bench-${r}`]);
      }
      const store = await createLocalBlobStore({ dir: storeDir, dataRepoRoot: a.root });
      const times: number[] = [];
      let first: unknown;
      for (let run = 0; run < RUNS; run++) {
        const t = performance.now();
        const report = await auditBlobs({ dataRepoRoot: a.root, blobStore: store });
        times.push(performance.now() - t);
        if (first === undefined) first = report;
        else expect(report).toEqual(first);
      }
      await report(`[bench] blob audit, 3,040 attachment records, 41 refs: median ${ms(median(times))} [${times.map(ms).join(', ')}]`);
    } finally {
      await rm(storeDir, { recursive: true, force: true });
      await a.cleanup();
    }
  }, 900_000);
});
