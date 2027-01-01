import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { IndexDatabase } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { git } from './exec.js';
import { writeIndexHead } from './sync.js';

/**
 * Story 29.4 — test helper (tests only): a throwaway data repo on main with
 * invented people, an index and a recorded index-head. Real git, never mocked.
 */
export const TEST_GIT = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
export const testPlaceId = (n: number) => `P-01AAAAAAAAAAAAAAAAAAAAAA${String(n).padStart(2, '0')}`;

export function testPlaceFile(id: string, name: string): string {
  return `---\nid: ${id}\ntype: person\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\ndisplay_name: ${name}\n---\n\nbody\n`;
}

/** Write and commit a place in `root` (a checkout or a worktree). */
export async function commitTestPlace(root: string, id: string, name: string): Promise<string> {
  await mkdir(path.join(root, 'people'), { recursive: true });
  await writeFile(path.join(root, 'people', `${id}.md`), testPlaceFile(id, name));
  await git(root, ['add', '-A', 'people']);
  await git(root, [...TEST_GIT, 'commit', '-q', '-m', `place ${name}`]);
  return (await git(root, ['rev-parse', 'HEAD'])).trim();
}

export interface TestRepo {
  root: string;
  index: IndexDatabase;
  head: () => Promise<string>;
  /** Commit a place on main and index it, as the app does (index-head not moved). */
  write: (id: string, name: string) => Promise<string>;
  cleanup: () => Promise<void>;
}

export async function makeTestRepo(): Promise<TestRepo> {
  const root = await mkdtemp(path.join(tmpdir(), 'ancestry-test-repo-'));
  await git(root, ['init', '-q', '-b', 'main']);
  await commitTestPlace(root, testPlaceId(1), 'Testburg');
  const index = await IndexDatabase.openInMemory();
  await rebuildIndex(index, root);
  const head = async () => (await git(root, ['rev-parse', 'HEAD'])).trim();
  await writeIndexHead(root, await head());
  return {
    root,
    index,
    head,
    write: async (id, name) => {
      const sha = await commitTestPlace(root, id, name);
      await rebuildIndex(index, root);
      return sha;
    },
    cleanup: async () => {
      try {
        index.close();
      } catch {
        /* already closed */
      }
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** The place's name in an index, or null. */
export function indexedName(index: IndexDatabase, id: string): string | null {
  const row = index.db.prepare('SELECT display_name AS n FROM entities WHERE id = ?').get(id) as { n: string | null } | undefined;
  return row ? row.n : null;
}
