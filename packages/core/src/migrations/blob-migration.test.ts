import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  IndexDatabase,
  SchemaValidator,
  createLocalBlobStore,
  git,
  gitInit,
  initializeDataRepo,
  newFrontmatterBase,
  readEntity,
  repoLayout,
  withTransaction,
  type BlobStore,
  type EntityFile,
} from '../index.js';
import { exportArchive } from '../backup/index.js';
import { stage } from '../staging/stage.js';
import {
  MigrationRefusedError,
  blobStageA,
  blobStageB,
  blobStageC,
  blobStageD,
  checkFreshExport,
  legacyLeftovers,
  nonRenameEntries,
  stageDExit,
  undoInterruptedStage,
  pathKey,
  REWRITE_PATHS,
  verifyBlobsStored,
} from './blob-migration.js';

/** Story 26.7 — the four migration stages on a synthetic v1 repo. */

const ID = { name: 'Test User', email: 'test@example.com' };
const NOW = '2026-05-11T10:00:00.000Z';
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const AT = (n: number): string => `AT-01HX5K3J9P0E2VKQ8M2NWNZA${String(n).padStart(2, '0').replace(/[ILOU]/g, '0')}`;
const P = (n: number): string => `P-01HX5K3J9P0E2VKQ8M2NWNZB${String(n).padStart(2, '0')}`;
const S = (n: number): string => `S-01HX5K3J9P0E2VKQ8M2NWNZC${String(n).padStart(2, '0')}`;

let validator: SchemaValidator;
beforeAll(async () => {
  validator = new SchemaValidator();
  await validator.init();
});

let tmp: string;
let repo: string;
let store: BlobStore;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'ancestry-26-7-'));
  repo = path.join(tmp, 'data');
  await mkdir(repo);
  await initializeDataRepo(repo);
  await gitInit(repo);
  await git(repo, ['config', 'user.name', ID.name]);
  await git(repo, ['config', 'user.email', ID.email]);
  store = await createLocalBlobStore({ dir: path.join(tmp, 'blobs'), dataRepoRoot: repo });
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const base = (id: string, type: 'attachment' | 'person' | 'source', schemaVersion = 1) => newFrontmatterBase({ id, type, schemaVersion, now: NOW, by: { kind: 'human' } });

async function writeAll(files: Array<{ type: 'attachment' | 'person' | 'source'; fm: Record<string, unknown>; body?: string }>): Promise<void> {
  const idx = await IndexDatabase.openInMemory();
  try {
    const r = await withTransaction(
      { dataRepoRoot: repo, index: idx, validator, meta: { operation: 'seed', summary: 'seed', requestId: '01HX5K3J9P0E2VKQ8M2NWNZA0Q', provenance: { kind: 'human' } }, identity: ID },
      (tx) => {
        for (const f of files) tx.writeEntity(f.type, { frontmatter: f.fm as unknown as EntityFile['frontmatter'], body: f.body ?? '' });
      },
    );
    expect(r.errors ?? []).toEqual([]);
  } finally {
    idx.close();
  }
}

/** A v1 repo: img ×3 (two share bytes), doc, text, an orphan doc, two sources, four people. */
async function seed(): Promise<{ bytes: Record<string, Buffer> }> {
  const bytes = {
    a: Buffer.from('image A bytes'),
    b: Buffer.from('image B bytes'),
    doc: Buffer.from('%PDF-1.4 doc bytes'),
    text: Buffer.from('a transcription\n'),
    orphan: Buffer.from('%PDF-1.4 orphan'),
  };
  const files: Array<[string, Buffer]> = [
    ['attachments/img/a.jpg', bytes.a],
    ['attachments/img/a-copy.jpg', bytes.a],
    ['attachments/img/b.jpg', bytes.b],
    ['attachments/doc/d.pdf', bytes.doc],
    ['attachments/text/t.txt', bytes.text],
    ['attachments/doc/orphan.pdf', bytes.orphan],
  ];
  for (const [p, b] of files) {
    await mkdir(path.dirname(path.join(repo, p)), { recursive: true });
    await writeFile(path.join(repo, p), b);
  }
  const rec = (n: number, kind: string, mime: string, lp: string, b: Buffer) => ({
    type: 'attachment' as const,
    fm: { ...base(AT(n), 'attachment'), kind, mime, local_path: lp, sha256: sha(b), size_bytes: b.length, original_filename: path.basename(lp), extraction_status: 'not_applicable' },
  });
  await writeAll([
    rec(1, 'img', 'image/jpeg', 'attachments/img/a.jpg', bytes.a),
    rec(2, 'img', 'image/jpeg', 'attachments/img/a-copy.jpg', bytes.a),
    rec(3, 'img', 'image/jpeg', 'attachments/img/b.jpg', bytes.b),
    rec(4, 'doc', 'application/pdf', 'attachments/doc/d.pdf', bytes.doc),
    rec(5, 'text', 'text/plain', 'attachments/text/t.txt', bytes.text),
    // Source 1: image already linked. Source 2: image not linked.
    { type: 'source', fm: { ...base(S(1), 'source'), title: 'Census', image_local_path: 'attachments/img/a.jpg', attachments: [{ attachment_id: AT(1), role: 'primary_scan' }] } },
    { type: 'source', fm: { ...base(S(2), 'source'), title: 'Letter', image_local_path: 'attachments/doc/d.pdf' } },
    // Person 1: portrait linked with another role, plus another portrait entry (demoted).
    { type: 'person', fm: { ...base(P(1), 'person'), display_name: 'One', portrait_attachment_id: 'b.jpg', attachments: [{ attachment_id: AT(3), role: 'other' }, { attachment_id: AT(1), role: 'portrait' }] } },
    // Person 2: portrait record not linked.
    { type: 'person', fm: { ...base(P(2), 'person'), display_name: 'Two', portrait_attachment_id: 'a-copy.jpg' } },
    // Person 3: already the portrait entry.
    { type: 'person', fm: { ...base(P(3), 'person'), display_name: 'Three', portrait_attachment_id: 'b.jpg', attachments: [{ attachment_id: AT(3), role: 'portrait' }] } },
    { type: 'person', fm: { ...base(P(4), 'person'), display_name: 'Four' } },
  ]);
  await git(repo, ['add', '-A']);
  await git(repo, ['commit', '-qm', 'seed v1 repo']);
  return { bytes };
}

const ctx = (extra: Partial<{ dryRun: boolean }> = {}) => ({ dataRepoRoot: repo, store, identity: ID, ...extra });
const fm = async (type: 'attachment' | 'person' | 'source', id: string) => (await readEntity(repo, type, id)).frontmatter as unknown as Record<string, unknown>;

describe('stage A — upload and verify', () => {
  it('dry run uploads nothing; the run uploads each distinct blob once; a re-run uploads nothing', async () => {
    await seed();
    const dry = await blobStageA(ctx({ dryRun: true }));
    expect(dry).toMatchObject({ records_to_check: 4, text_records: 1, distinct_blobs: 3, uploaded: 0, mismatches: 0, unreferenced_files: 1 });
    expect((await verifyBlobsStored(ctx())).ok).toBe(false);
    const run = await blobStageA(ctx());
    expect(run).toMatchObject({ distinct_blobs: 3, uploaded: 3, already_stored: 0, exit: { ok: true, checked: 3, missing: 0 } });
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
    const again = await blobStageA(ctx());
    expect(again).toMatchObject({ uploaded: 0, already_stored: 3 });
  });

  it('a record whose sha256 does not match its file stops the stage before any upload', async () => {
    await seed();
    await writeFile(path.join(repo, 'attachments/img/b.jpg'), 'tampered');
    await git(repo, ['commit', '-qam', 'tamper']);
    const err = await blobStageA(ctx()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MigrationRefusedError);
    expect((err as MigrationRefusedError).message).toMatch(/1 record\(s\) don't match/);
    expect(((err as MigrationRefusedError).details as { details: { mismatches: unknown[] } }).details.mismatches).toEqual([{ attachment_id: AT(3), problem: 'sha256 differs from the file' }]);
    let n = 0;
    for await (const _ of store.list()) n++;
    expect(n).toBe(0);
  });

  it('refuses a dirty tree', async () => {
    await seed();
    await writeFile(path.join(repo, 'stray.txt'), 'x');
    await expect(blobStageA(ctx())).rejects.toThrow(/uncommitted/);
  });
});

describe('stage B — records to v2, legacy references, binaries out of git', () => {
  it('refuses before stage A', async () => {
    await seed();
    await expect(blobStageB({ ...ctx(), validator })).rejects.toThrow(/run stage A first/);
  });

  it('converts records and references in one commit and passes its exit checks', async () => {
    await seed();
    await blobStageA(ctx());
    const head = await git(repo, ['rev-parse', 'HEAD']);
    const dry = await blobStageB({ ...ctx({ dryRun: true }), validator });
    expect(dry).toMatchObject({ records_to_blob: 4, records_to_git: 1, sources_image_path_removed: 2, sources_entry_added: 1, portraits_converted: 3, binaries_removed: 4, unreferenced_kept: 1 });
    expect(await git(repo, ['rev-parse', 'HEAD'])).toBe(head);

    const r = await blobStageB({ ...ctx(), validator });
    expect(r.exit).toMatchObject({ ok: true, index_errors: 0, open_failures: 0, audit_problems: 0, leftovers: 0 });
    expect(await git(repo, ['rev-list', '--count', `${head}..HEAD`])).toBe('1');
    expect(r).toMatchObject({ portrait_entries_added: 1, portrait_entries_promoted: 1, portrait_entries_demoted: 1 });

    expect(await fm('attachment', AT(1))).toMatchObject({ schema_version: 2, storage: 'blob' });
    expect((await fm('attachment', AT(1)))['local_path']).toBeUndefined();
    expect(await fm('attachment', AT(5))).toMatchObject({ schema_version: 2, storage: 'git', local_path: 'attachments/text/t.txt' });
    const s2 = await fm('source', S(2));
    expect(s2['image_local_path']).toBeUndefined();
    expect(s2['attachments']).toEqual([{ attachment_id: AT(4), role: 'primary_scan' }]);
    const p1 = await fm('person', P(1));
    expect(p1['portrait_attachment_id']).toBeUndefined();
    expect(p1['attachments']).toEqual([{ attachment_id: AT(3), role: 'portrait' }, { attachment_id: AT(1), role: 'other' }]);
    expect((await fm('person', P(2)))['attachments']).toEqual([{ attachment_id: AT(2), role: 'portrait' }]);
    expect((await fm('person', P(3)))['attachments']).toEqual([{ attachment_id: AT(3), role: 'portrait' }]);

    expect((await git(repo, ['ls-files', 'attachments'])).split('\n').sort()).toEqual(['attachments/text/t.txt', 'attachments/unreferenced/doc/orphan.pdf']);
    expect(existsSync(path.join(repo, 'attachments/img/a.jpg'))).toBe(false);
    expect(await legacyLeftovers(repo)).toEqual([]);
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
    expect(await git(repo, ['log', '-1', '--format=%s'])).toBe('migrate(blobs): stage B — 4 records to blob storage, 5 legacy references');
  });

  it('a legacy reference that matches no record stops the stage; nothing changes', async () => {
    await seed();
    await writeAll([{ type: 'person', fm: { ...base(P(5), 'person'), display_name: 'Five', portrait_attachment_id: 'missing.jpg' } }]);
    await blobStageA(ctx());
    const head = await git(repo, ['rev-parse', 'HEAD']);
    await expect(blobStageB({ ...ctx(), validator })).rejects.toThrow(/1 legacy reference\(s\) can't be converted/);
    expect(await git(repo, ['rev-parse', 'HEAD'])).toBe(head);
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
  });

  it('a body that mentions a binary path stops the stage', async () => {
    await seed();
    await writeAll([{ type: 'person', fm: { ...base(P(6), 'person'), display_name: 'Six' }, body: 'See attachments/img/a.jpg\n' }]);
    await blobStageA(ctx());
    await expect(blobStageB({ ...ctx(), validator })).rejects.toThrow(/can't be converted/);
  });
});

describe('stage C — reshard', () => {
  it('refuses before B; then moves every entity file in one rename-only commit with the marker', async () => {
    await seed();
    await expect(blobStageC(ctx())).rejects.toThrow(/stage B's exit checks don't hold/);
    await blobStageA(ctx());
    await blobStageB({ ...ctx(), validator });
    const dry = await blobStageC(ctx({ dryRun: true }));
    expect(dry.moves).toBe(11);
    expect(repoLayout(repo)).toBe('flat');
    const r = await blobStageC(ctx());
    expect(r.exit).toMatchObject({ ok: true, renames_only: true, counts_equal: true, index_errors: 0, index_entities: 11 });
    expect(repoLayout(repo)).toBe('bucketed-v1');
    const status = await git(repo, ['diff', '--name-status', '-M100%', 'HEAD~1', 'HEAD']);
    expect(status.split('\n').filter((l) => !l.startsWith('R100')).map((l) => l.trim())).toEqual(['A\t.ancestry-layout.json']);
    // Re-running a finished stage only re-checks it.
    expect(await blobStageC(ctx())).toMatchObject({ already_done: true, exit: { ok: true, index_errors: 0 } });
  });
});

describe('stage D — archive staging', () => {
  it('refuses before C; archives decided proposals with identical rows', async () => {
    await seed();
    const idx = await IndexDatabase.openInMemory();
    try {
      const id = '01HX5K3J9P0E2VKQ8M2NWNZA1Z';
      const st = await stage({ dataRepoRoot: repo, index: idx, validator, identity: ID, args: { requestId: id, batchId: 'b1', proposedBy: { kind: 'agent', model: 'm', version: 'v', prompt_template_id: 'p' }, targetEntity: null, operation: 'create_evidence', payload: { note: 'x' } } });
      expect(st.ok).toBe(true);
      // A decision made before 26.9 kept the file: simulate one still on disk.
      const rel = `staging/b1/${id}.md`;
      const raw = await readFile(path.join(repo, rel), 'utf8');
      await writeFile(path.join(repo, rel), raw.replace('status: proposed', 'status: approved').replace('human_decision: null', 'human_decision: approve'));
      await git(repo, ['commit', '-qam', 'legacy decided']);
      await stage({ dataRepoRoot: repo, index: idx, validator, identity: ID, args: { requestId: '01HX5K3J9P0E2VKQ8M2NWNZA2Z', batchId: 'b1', proposedBy: { kind: 'agent', model: 'm', version: 'v', prompt_template_id: 'p' }, targetEntity: null, operation: 'create_evidence', payload: { note: 'y' } } });
    } finally {
      idx.close();
    }
    await expect(blobStageD(ctx())).rejects.toThrow(/stage C has not run/);
    await blobStageA(ctx());
    await blobStageB({ ...ctx(), validator });
    await blobStageC(ctx());
    const dry = await blobStageD(ctx({ dryRun: true }));
    expect(dry).toMatchObject({ archived: 1, kept_open: 1 });
    const r = await blobStageD(ctx());
    expect(r.exit).toMatchObject({ ok: true, rows_identical: true, staging_count: 1, open_rows: 1 });
  });
});

describe('fresh export check (before B and D)', () => {
  it('accepts a fresh export of HEAD (rehearsal passes); refuses an old one or one of another HEAD', async () => {
    await seed();
    const out = path.join(tmp, 'export');
    await exportArchive({ repoRoot: repo, outDir: out });
    const ok = await checkFreshExport(repo, out, 'B');
    expect(ok).toMatchObject({ head: await git(repo, ['rev-parse', 'HEAD']), rehearsal_ok: true });
    await expect(checkFreshExport(repo, out, 'B', { now: () => Date.now() + 25 * 3_600_000 })).rejects.toThrow(/h old/);
    await writeFile(path.join(repo, 'note.md'), 'x');
    await git(repo, ['add', 'note.md']);
    await git(repo, ['commit', '-qm', 'moved on']);
    await expect(checkFreshExport(repo, out, 'B')).rejects.toThrow(/HEAD moved/);
  });
});

describe('rehearsal regressions', () => {
  it('committablePaths keeps more than 100 deleted tracked paths (git ls-files has no --pathspec-from-file)', async () => {
    const { committablePaths } = await import('../git/commit.js');
    await mkdir(path.join(repo, 'attachments/img'), { recursive: true });
    const names = Array.from({ length: 150 }, (_, i) => `attachments/img/f${i}.jpg`);
    for (const n of names) await writeFile(path.join(repo, n), n);
    await git(repo, ['add', '-A']);
    await git(repo, ['commit', '-qm', 'many']);
    for (const n of names) await rm(path.join(repo, n));
    const untracked = Array.from({ length: 120 }, (_, i) => `attachments/img/never${i}.jpg`);
    expect((await committablePaths(repo, [...names, ...untracked])).sort()).toEqual([...names].sort());
  });

  it('a git that exits before reading its stdin is a git error, not a crash', async () => {
    const big = 'x\0'.repeat(200_000);
    await expect(git(repo, ['ls-files', '--pathspec-from-file=-'], { input: big })).rejects.toThrow(/git ls-files/);
  });

  it('stage C refuses a misplaced entity file', async () => {
    await seed();
    await blobStageA(ctx());
    await blobStageB({ ...ctx(), validator });
    const misplaced = path.join(repo, 'people', 'Z');
    await mkdir(misplaced, { recursive: true });
    await writeFile(path.join(misplaced, `${P(9)}.md`), (await readFile(path.join(repo, 'people', `${P(4)}.md`), 'utf8')).replace(P(4), P(9)));
    await git(repo, ['add', '-A']);
    await git(repo, ['commit', '-qm', 'misplaced']);
    await expect(blobStageC(ctx())).rejects.toThrow(/misplaced, duplicate or unbucketable/);
  });
});

describe('exit checks that a normal run never trips', () => {
  it('stage A refuses when the store did not keep an upload', async () => {
    await seed();
    // Forgets the records' uploads (the write probe still works).
    const realPut = store.put.bind(store);
    const forgetful: BlobStore = Object.assign(Object.create(Object.getPrototypeOf(store)), store, {
      put: async (ref: { sha256: string; size: number }, data: NodeJS.ReadableStream, o?: { contentType?: string }) =>
        ref.size === 64 ? realPut(ref, data as never, o) : ('stored' as const),
      stat: store.stat.bind(store),
      has: store.has.bind(store),
      delete: store.delete.bind(store),
      get: store.get.bind(store),
    });
    const err = await blobStageA({ dataRepoRoot: repo, store: forgetful, identity: ID }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MigrationRefusedError);
    expect((err as Error).message).toMatch(/4 record\(s\) have no blob in the store/);
  });

  it('stage C: anything but a pure rename or the marker is reported', () => {
    expect(nonRenameEntries('R100\0people/P-1.md\0people/1/P-1.md\0A\0.ancestry-layout.json\0')).toEqual([]);
    expect(nonRenameEntries('R097\0people/P-1.md\0people/1/P-1.md\0M\0sources/S-1.md\0A\0other.md\0')).toEqual(['R097 people/P-1.md', 'M sources/S-1.md', 'A other.md']);
  });

  it('stage D: rows must match, and only open proposals may stay in staging/', () => {
    const rows = [{ request_id: 'a', status: 'approved' }, { request_id: 'b', status: 'proposed' }];
    expect(stageDExit(rows, rows, 1)).toEqual({ ok: true, rows_identical: true, staging_count: 1, open_rows: 1 });
    expect(stageDExit(rows, [rows[1]], 1).ok).toBe(false);
    expect(stageDExit(rows, rows, 2).ok).toBe(false);
  });
});

describe('26.7 review fixes', () => {
  const commitAll = async (msg: string): Promise<void> => {
    await git(repo, ['add', '-A']);
    await git(repo, ['commit', '-qm', msg]);
  };

  it('B pre-flight: an entity file that already fails to index stops B before any change', async () => {
    await seed();
    await blobStageA(ctx());
    await writeFile(path.join(repo, 'people', `${P(7)}.md`), '---\nid: P-broken\n---\n');
    await commitAll('broken');
    const head = await git(repo, ['rev-parse', 'HEAD']);
    await expect(blobStageB({ ...ctx(), validator })).rejects.toThrow(/fail to index already/);
    expect(await git(repo, ['rev-parse', 'HEAD'])).toBe(head);
  });

  it('B keeps other record fields unchanged, and a re-run only re-checks', async () => {
    await seed();
    const before = await fm('attachment', AT(4));
    await blobStageA(ctx());
    await blobStageB({ ...ctx(), validator });
    const after = await fm('attachment', AT(4));
    const { schema_version: _a, storage: _b, local_path: _c, ...restBefore } = before;
    const { schema_version: _d, storage: _e, ...restAfter } = after;
    expect(restAfter).toEqual(restBefore);
    const again = await blobStageB({ ...ctx(), validator });
    expect(again).toMatchObject({ already_done: true, exit: { ok: true } });
  });

  it('v2 git records of a binary kind are uploaded in A and converted in B; empty legacy values are dropped; other-role links are counted', async () => {
    await seed();
    const extra = Buffer.from('git-stored image');
    await writeFile(path.join(repo, 'attachments/img/g.jpg'), extra);
    await writeAll([
      { type: 'attachment', fm: { ...base(AT(6), 'attachment', 2), storage: 'git', kind: 'img', mime: 'image/jpeg', local_path: 'attachments/img/g.jpg', sha256: sha(extra), size_bytes: extra.length, extraction_status: 'not_applicable' } },
      { type: 'source', fm: { ...base(S(3), 'source'), title: 'Other role', image_local_path: 'attachments/img/g.jpg', attachments: [{ attachment_id: AT(6), role: 'supporting_scan' }] } },
      { type: 'person', fm: { ...base(P(8), 'person'), display_name: 'Eight' } },
    ]);
    // An empty portrait value only comes from a hand edit (the schema forbids it).
    const p8 = path.join(repo, 'people', `${P(8)}.md`);
    await writeFile(p8, (await readFile(p8, 'utf8')).replace('display_name: Eight', "display_name: Eight\nportrait_attachment_id: ''"));
    await commitAll('extras');
    const a = await blobStageA(ctx());
    expect(a.records_to_check).toBe(5);
    const b = await blobStageB({ ...ctx(), validator });
    expect(b).toMatchObject({ records_to_blob: 5, sources_linked_other_role: 1, empty_legacy_dropped: 1, exit: { ok: true } });
    expect(await fm('attachment', AT(6))).toMatchObject({ storage: 'blob' });
    expect((await fm('person', P(8)))['portrait_attachment_id']).toBeUndefined();
  });

  it('A: a blob record whose blob is not in the store (still queued) gets a clear refusal', async () => {
    await seed();
    const b = Buffer.from('queued upload');
    await writeAll([{ type: 'attachment', fm: { ...base(AT(7), 'attachment', 2), storage: 'blob', kind: 'img', mime: 'image/jpeg', sha256: sha(b), size_bytes: b.length, extraction_status: 'not_applicable' } }]);
    await expect(blobStageA(ctx())).rejects.toThrow(/uploads still queued\?\); start the app/);
  });

  it('A: a store that cannot be written is refused by the probe', async () => {
    await seed();
    const readOnly: BlobStore = Object.assign(Object.create(Object.getPrototypeOf(store)), store, {
      put: async () => {
        throw new Error('AccessDenied');
      },
      stat: store.stat.bind(store),
    });
    await expect(blobStageA({ dataRepoRoot: repo, store: readOnly })).rejects.toThrow(/not reachable or not writable: AccessDenied/);
  });

  it('B: a non-list attachments value and an open proposal with a legacy path both stop B', async () => {
    await seed();
    await writeFile(path.join(repo, 'people', `${P(4)}.md`), (await readFile(path.join(repo, 'people', `${P(4)}.md`), 'utf8')).replace('attachments: []', 'attachments: oops\nportrait_attachment_id: b.jpg'));
    await commitAll('odd attachments');
    await blobStageA(ctx());
    await expect(blobStageB({ ...ctx(), validator })).rejects.toThrow(/can't be converted/);
  });

  it('B: an open proposal that carries a legacy file path stops B', async () => {
    await seed();
    const idx = await IndexDatabase.openInMemory();
    try {
      await stage({ dataRepoRoot: repo, index: idx, validator, identity: ID, args: { requestId: '01HX5K3J9P0E2VKQ8M2NWNZA3Z', batchId: 'b2', proposedBy: { kind: 'agent', model: 'm', version: 'v', prompt_template_id: 'p' }, targetEntity: null, operation: 'create_source', payload: { title: 't', image_local_path: 'attachments/img/a.jpg' } } });
    } finally {
      idx.close();
    }
    await blobStageA(ctx());
    await expect(blobStageB({ ...ctx(), validator })).rejects.toThrow(/open proposal\(s\) carry legacy file references/);
  });

  it('B: an existing destination for the unreferenced file stops B', async () => {
    await seed();
    await mkdir(path.join(repo, 'attachments/unreferenced/doc'), { recursive: true });
    await writeFile(path.join(repo, 'attachments/unreferenced/doc/orphan.pdf'), 'older');
    await commitAll('older orphan');
    await blobStageA(ctx());
    await expect(blobStageB({ ...ctx(), validator })).rejects.toThrow(/already exists/);
  });

  it('a detached HEAD and a moved HEAD (since the export) are refused', async () => {
    await seed();
    await git(repo, ['checkout', '-q', '--detach']);
    await expect(blobStageA(ctx())).rejects.toThrow(/HEAD is detached/);
    await git(repo, ['checkout', '-q', '-']);
    await expect(blobStageA({ ...ctx(), expectedHead: '0'.repeat(40) })).rejects.toThrow(/HEAD moved since the export/);
  });

  it('an interrupted stage is refused until undone; undo restores the tree, or leaves a landed commit alone', async () => {
    await seed();
    const head = await git(repo, ['rev-parse', 'HEAD']);
    // Simulate stage B cut off mid-way: marker written, files changed, no commit.
    await mkdir(path.join(repo, '.ancestry-manager-state', 'migration'), { recursive: true });
    await writeFile(path.join(repo, '.ancestry-manager-state', 'migration', 'in-progress.json'), JSON.stringify({ stage: 'B', head, started: NOW }));
    await rm(path.join(repo, 'attachments/img/a.jpg'));
    await writeFile(path.join(repo, 'people', `${P(4)}.md`), 'half-written');
    await mkdir(path.join(repo, 'attachments/unreferenced/doc'), { recursive: true });
    await writeFile(path.join(repo, 'attachments/unreferenced/doc/x.pdf'), 'moved');
    await expect(blobStageA(ctx())).rejects.toThrow(/interrupted/);
    expect(await undoInterruptedStage(repo)).toEqual({ stage: 'B', outcome: 'restored' });
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
    expect(existsSync(path.join(repo, 'attachments/img/a.jpg'))).toBe(true);
    // A marker from a stage whose commit landed: nothing is touched.
    await writeFile(path.join(repo, '.ancestry-manager-state', 'migration', 'in-progress.json'), JSON.stringify({ stage: 'C', head: '1'.repeat(40), started: NOW }));
    expect(await undoInterruptedStage(repo)).toEqual({ stage: 'C', outcome: 'committed' });
    expect(await undoInterruptedStage(repo)).toEqual({ stage: '', outcome: 'nothing_to_undo' });
  });

  it('C: a duplicate (same id in both layouts) and an unbucketable id stop C', async () => {
    await seed();
    await blobStageA(ctx());
    await blobStageB({ ...ctx(), validator });
    const raw = await readFile(path.join(repo, 'people', `${P(4)}.md`), 'utf8');
    await mkdir(path.join(repo, 'people', '4'), { recursive: true });
    await writeFile(path.join(repo, 'people', '4', `${P(4)}.md`), raw);
    await commitAll('duplicate');
    await expect(blobStageC(ctx())).rejects.toThrow(/misplaced, duplicate or unbucketable/);
  });

  it('D pre-flight: an odd file in staging/ stops D before any change', async () => {
    await seed();
    await blobStageA(ctx());
    await blobStageB({ ...ctx(), validator });
    await blobStageC(ctx());
    await mkdir(path.join(repo, 'staging'), { recursive: true });
    await writeFile(path.join(repo, 'staging', 'README.md'), 'notes');
    await commitAll('odd staging file');
    const head = await git(repo, ['rev-parse', 'HEAD']);
    await expect(blobStageD(ctx())).rejects.toThrow(/staging\/ holds/);
    expect(await git(repo, ['rev-parse', 'HEAD'])).toBe(head);
  });

  it('A refuses when a stored file has the right size but the wrong bytes', async () => {
    await seed();
    const lying: BlobStore = Object.assign(Object.create(Object.getPrototypeOf(store)), store, {
      put: store.put.bind(store),
      stat: store.stat.bind(store),
      has: store.has.bind(store),
      delete: store.delete.bind(store),
      get: async (sha256: string) => {
        const st = await store.stat(sha256);
        return Readable.from([Buffer.alloc(st?.size ?? 0)]);
      },
    });
    await expect(blobStageA({ dataRepoRoot: repo, store: lying })).rejects.toThrow(/3 stored file\(s\) don't match their sha256/);
  });

  it('D pre-flight: a non-proposal file in staging/ stops D', async () => {
    await seed();
    await blobStageA(ctx());
    await blobStageB({ ...ctx(), validator });
    await blobStageC(ctx());
    await mkdir(path.join(repo, 'staging'), { recursive: true });
    await writeFile(path.join(repo, 'staging', 'notes.txt'), 'notes');
    await commitAll('odd staging text file');
    await expect(blobStageD(ctx())).rejects.toThrow(/1 other file\(s\)/);
  });

  it('a failing restore rehearsal refuses the stage', async () => {
    await seed();
    const out = path.join(tmp, 'export-bad');
    await exportArchive({ repoRoot: repo, outDir: out });
    const bundle = (await import('node:fs/promises').then((fs) => fs.readdir(out))).find((f) => f.endsWith('.bundle'));
    if (bundle) await writeFile(path.join(out, bundle), 'corrupt');
    await expect(checkFreshExport(repo, out, 'B')).rejects.toThrow();
  });

  it('path keys are Unicode-normalised (and case-folded on macOS/Windows)', () => {
    const nfd = 'attachments/img/Mu\u0308ller.jpg';
    const nfc = 'attachments/img/M\u00fcller.jpg';
    expect(pathKey(nfd)).toBe(pathKey(nfc));
    if (process.platform === 'darwin' || process.platform === 'win32') expect(pathKey('attachments/img/A.JPG')).toBe(pathKey('attachments/img/a.jpg'));
  });

  it('the runbook rewrites exactly the binary folders the stages move to the store', async () => {
    const runbook = await readFile(path.join(__dirname, '..', '..', '..', '..', 'docs', 'operating', 'migration-26-7.md'), 'utf8');
    const listed = [...runbook.matchAll(/--path (attachments\/[a-z]+)/g)].map((m) => m[1]);
    expect([...new Set(listed)].sort()).toEqual([...REWRITE_PATHS].sort());
  });
});
