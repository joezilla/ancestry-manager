import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from './database.js';
import { rebuildIndex } from './rebuild.js';
import { backfillAttachmentNames } from './attachment-names.js';
import { serializeFrontmatter } from '../canonical-store/parse-frontmatter.js';
import type { EntityFile } from '../types/frontmatter.js';

/** Story 32.7 — attachments are named by their file name; older indexes are re-named once. */

const AT1 = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const AT2 = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Y';
const AT3 = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Z';
const att = (id: string, extra: Record<string, unknown>) => ({
  id,
  type: 'attachment',
  schema_version: 2,
  created: '2026-12-21T00:00:00.000Z',
  created_by: { kind: 'human' },
  updated: '2026-12-21T00:00:00.000Z',
  updated_by: { kind: 'human' },
  visibility: 'private',
  tags: [],
  kind: 'img',
  mime: 'image/png',
  sha256: 'a'.repeat(64),
  size_bytes: 10,
  extraction_status: 'not_applicable',
  ...extra,
});
const nameOf = (idx: IndexDatabase, id: string) => (idx.db.prepare('SELECT display_name FROM entities WHERE id = ?').get(id) as { display_name: string | null } | undefined)?.display_name;

describe('attachment names (Story 32.7)', () => {
  let repo: string;
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'am-attnames-'));
    await mkdir(path.join(repo, 'attachment-records'), { recursive: true });
    const write = (fm: Record<string, unknown>) => writeFile(path.join(repo, 'attachment-records', `${fm.id as string}.md`), serializeFrontmatter({ frontmatter: fm, body: '' } as unknown as EntityFile));
    await write(att(AT1, { original_filename: 'brief-1912.png' }));
    await write(att(AT2, { storage: 'git', local_path: 'attachments/img/2026/scan-7.png' }));
    await write(att(AT3, {}));
  });
  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('the index names an attachment by its original file name, else its file path, else nothing; full-text search finds it', async () => {
    const idx = await IndexDatabase.openInMemory();
    try {
      await rebuildIndex(idx, repo);
      expect(nameOf(idx, AT1)).toBe('brief-1912.png');
      expect(nameOf(idx, AT2)).toBe('scan-7.png');
      expect(nameOf(idx, AT3)).toBeNull();
      expect((idx.db.prepare("SELECT id FROM entity_fts WHERE entity_fts MATCH 'brief'").all() as Array<{ id: string }>).map((r) => r.id)).toEqual([AT1]);
    } finally {
      idx.close();
    }
  });

  it('an index built before names them once (marker in index_meta); a rebuild marks it done', async () => {
    const idx = await IndexDatabase.openInMemory();
    try {
      await rebuildIndex(idx, repo);
      expect(await backfillAttachmentNames(idx, repo)).toEqual({ ran: false, attachments: 0 });
      // simulate an older index: no names, no marker
      idx.db.exec("UPDATE entities SET display_name = NULL WHERE type = 'attachment'; DELETE FROM index_meta");
      expect(await backfillAttachmentNames(idx, repo)).toEqual({ ran: true, attachments: 3 });
      expect(nameOf(idx, AT1)).toBe('brief-1912.png');
      expect(await backfillAttachmentNames(idx, repo)).toEqual({ ran: false, attachments: 0 });
    } finally {
      idx.close();
    }
  });
});
