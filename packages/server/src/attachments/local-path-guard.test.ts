import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Story 26.4 AC 7 — binaries are reached only through the core content
 * accessor (`core/src/attachments/content.ts`). This guard fails when a
 * non-test source file in core or server mentions `local_path` /
 * `image_local_path` without being on the allowlist below, so a new reader
 * can't quietly build a path into `attachments/` again (a blob record has
 * no such path). Adding a file here needs a one-line reason.
 */
const ALLOWED: Record<string, string> = {
  'core/src/attachments/content.ts': 'the accessor itself',
  'core/src/attachments/rules.ts': 'doc comment only',
  'core/src/types/attachment.ts': 'record type',
  'core/src/migrations/2026-05-18-attachments-as-entities.ts': 'historical migration (git era)',
  'core/src/migrations/blob-migration.ts': 'Story 26.7: hashes v1 records\' files (through the accessor\'s containment check) and drops local_path / image_local_path',
  'core/src/schema-validation/dual-write-check.ts': 'legacy Source image_local_path check (frontmatter only), dropped in 26.7',
  'server/src/routes/upload-attachment.ts': 'writer: git uploads (text, or no store) still get a local_path',
  'server/src/mcp-tools/upload-attachment-tool.ts': 'describes the upload result fields',
  'server/src/routes/create-attachment.ts': 'route docs/args for create_attachment',
  'server/src/operations/create-attachment.ts': 'git uploads: validates and hashes the file at local_path; blob uploads use the accessor',
  'server/src/operations/bulk-reject.ts': 'git uploads only: unlinks the rejected file (blob uploads are never unlinked)',
  'server/src/attachments/extraction-queue.ts': 'git records: containment-checked path; blob records use the accessor',
  'server/src/routes/serve-attachment.ts': 'git records: delegates to the path-based serve; blob records use the accessor',
  'server/src/routes/attachment-thumbnail.ts': 'git records: delegates to the path-based serve; blob records use the accessor',
  'server/src/operations/approve.ts': 'legacy Source image_local_path passthrough (no file access), dropped in 26.7',
  'server/src/operations/create-source.ts': 'legacy Source image_local_path string (no file access), dropped in 26.7',
  'server/src/quality/compute.ts': 'counts legacy image_local_path (no file access)',
  'server/src/photos/read.ts': 'display only: passes local_path to the web for git records',
  'server/src/routes/person-gallery.ts': 'display only: passes local_path to the web for git records',
  'server/src/routes/tree-neighborhood.ts': 'display only: portrait path for git records',
  'core/src/index-db/upsert.ts': 'Story 32.7 display only: names a git attachment by the file name in local_path (no file access)',
};

const packagesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await sourceFiles(p)));
    else if (/\.ts$/.test(e.name) && !/\.test\.ts$|\.conformance\.ts$/.test(e.name) && !/test-harness|test-pdf-fixture/.test(e.name)) out.push(p);
  }
  return out;
}

describe('local_path guard (Story 26.4)', () => {
  it('only allowlisted files mention local_path / image_local_path', async () => {
    const offenders: string[] = [];
    for (const pkg of ['core/src', 'server/src']) {
      for (const file of await sourceFiles(path.join(packagesDir, pkg))) {
        const rel = path.relative(packagesDir, file).split(path.sep).join('/');
        if (/local_path/.test(await readFile(file, 'utf8')) && !(rel in ALLOWED)) offenders.push(rel);
      }
    }
    expect(offenders, 'read binaries through core attachments/content.ts (openAttachment & co.), or allowlist with a reason').toEqual([]);
  });

  it('the allowlist has no stale entries', async () => {
    const stale: string[] = [];
    for (const rel of Object.keys(ALLOWED)) {
      const text = await readFile(path.join(packagesDir, rel), 'utf8').catch(() => '');
      if (!/local_path/.test(text)) stale.push(rel);
    }
    expect(stale).toEqual([]);
  });
});
