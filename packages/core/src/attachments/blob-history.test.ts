import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from '../git/exec.js';
import { TEST_GIT } from '../git/test-repo.js';
import { describeBlobsFromHistory } from './blob-history.js';

/**
 * Story 35.5 review — "last used by" finds an artifact parent with either id
 * prefix (AR-, or the older A-). Real git, invented records.
 */
const head = (id: string, type: string) =>
  `---\nid: ${id}\ntype: ${type}\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\n`;

let root: string;
async function put(rel: string, text: string) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
}
async function commit(msg: string) {
  await git(root, ['add', '-A']);
  await git(root, [...TEST_GIT, 'commit', '-q', '-m', msg]);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'ancestry-blob-history-'));
  await git(root, ['init', '-q', '-b', 'main']);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('describeBlobsFromHistory — artifact parents', () => {
  for (const prefix of ['AR', 'A']) {
    it(`names the ${prefix}- artifact a removed attachment belonged to`, async () => {
      const artifactId = `${prefix}-01AAAAAAAAAAAAAAAAAAAAAA01`;
      const attachmentId = 'AT-01AAAAAAAAAAAAAAAAAAAAAA02';
      const sha = 'a'.repeat(64);
      const artifactFile = (withAttachment: boolean) =>
        `${head(artifactId, 'artifact')}display_name: Reppot pocket watch\n${withAttachment ? `attachments:\n  - attachment_id: ${attachmentId}\n    role: primary\n` : ''}---\n\nA watch.\n`;
      await put(`artifacts/${artifactId}.md`, artifactFile(true));
      await put(`attachment-records/${attachmentId}.md`, `${head(attachmentId, 'attachment')}sha256: ${sha}\nkind: img\nmime: image/jpeg\noriginal_filename: watch.jpg\n---\n`);
      await commit('add');
      await unlink(path.join(root, 'attachment-records', `${attachmentId}.md`));
      await put(`artifacts/${artifactId}.md`, artifactFile(false));
      await commit('remove');

      const info = (await describeBlobsFromHistory(root, [sha])).get(sha);
      expect(info?.attachment_id).toBe(attachmentId);
      expect(info?.last_used_by).toEqual({ id: artifactId, type: 'artifact', display_name: 'Reppot pocket watch', deleted: false });
    });
  }
});
