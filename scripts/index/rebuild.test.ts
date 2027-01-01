import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IndexDatabase, gitInit, indexDatabasePath, initializeDataRepo, replaceAttachmentTextRows, saveAttachmentTextToCache } from '@ancestry-manager/core';
import { main } from './rebuild.js';

/** Story 35.8 — `index:rebuild` reports the PDF text counts (counts only). Invented records. */
const AT1 = 'AT-01HX5K3J9P0E2VKQ8M2NWNZC1A';
const AT2 = 'AT-01HX5K3J9P0E2VKQ8M2NWNZC1B';
const record = (id: string, textSha: string) =>
  [
    '---',
    `id: ${id}`,
    'type: attachment',
    'schema_version: 2',
    'visibility: private',
    "created: '2026-12-21T00:00:00.000Z'",
    "updated: '2026-12-21T00:00:00.000Z'",
    'created_by:',
    '  kind: human',
    'updated_by:',
    '  kind: human',
    'kind: doc',
    'mime: application/pdf',
    'storage: blob',
    `sha256: ${'a'.repeat(64)}`,
    'size_bytes: 10',
    'original_filename: reppot-letter.pdf',
    'extraction_status: succeeded',
    `extracted_text_sha256: ${textSha}`,
    '---',
    '',
  ].join('\n');

describe('index:rebuild CLI — PDF text (Story 35.8)', () => {
  let repo: string;
  const out: string[] = [];
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-index-rebuild-cli-'));
    await initializeDataRepo(repo);
    await gitInit(repo);
    await mkdir(path.join(repo, 'attachment-records'), { recursive: true });
    await writeFile(path.join(repo, 'attachment-records', `${AT1}.md`), record(AT1, 'c1'.repeat(32)));
    await writeFile(path.join(repo, 'attachment-records', `${AT2}.md`), record(AT2, 'c2'.repeat(32)));
    out.length = 0;
    vi.spyOn(process.stdout, 'write').mockImplementation((s) => (out.push(String(s)), true));
    vi.spyOn(process.stderr, 'write').mockImplementation((s) => (out.push(String(s)), true));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    await rm(repo, { recursive: true, force: true });
  });

  it('restores cached text into a new index and counts the PDFs still missing; prints no ids or names', async () => {
    // A cached text for AT1 (as the server saves it); the index itself is then deleted.
    const idx = await IndexDatabase.open(indexDatabasePath(repo));
    replaceAttachmentTextRows(idx, AT1, 'c1'.repeat(32), [{ page_number: 1, content: 'a letter from Wittenhagen' }]);
    idx.db.prepare("INSERT INTO entities (id, type, schema_version, visibility, created, updated, created_by_kind, updated_by_kind, file_path) VALUES (?, 'attachment', 2, 'private', 'x', 'x', 'human', 'human', 'x')").run(AT1);
    await saveAttachmentTextToCache(idx, [AT1]);
    idx.close();
    for (const f of ['index.db', 'index.db-wal', 'index.db-shm']) await rm(path.join(path.dirname(indexDatabasePath(repo)), f), { force: true });

    await main(['--repo', repo]);
    const all = out.join('');
    const json = JSON.parse(all.slice(all.indexOf('{'), all.lastIndexOf('}') + 1)) as { pdf_text: unknown; entities: number };
    expect(json.entities).toBe(2);
    expect(json.pdf_text).toEqual({ kept: 0, restored: 1, pruned: 0, missing: 1, cache_failed: 0 });
    expect(all).not.toContain('could not be saved to the text cache');
    expect(all).toContain('1 PDFs still need their text read; the server reads them at its next start');
    expect(all).not.toContain('01HX5K3J9P0E2VKQ8M2NWNZC1');
    expect(all).not.toContain('Reppot');
    expect(all).not.toContain('reppot');
    expect(all).not.toContain('Wittenhagen');
  });
});
