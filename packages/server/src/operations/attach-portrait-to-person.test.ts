import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  newPersonId,
} from '@ancestry-manager/core';
import { attachPortraitToPersonOperation } from './attach-portrait-to-person.js';
import type { ServerContext } from '../context.js';

/**
 * Story 12.4 Task 8 — boundary-validation tests on parseArgs.
 * Apply-time file/MIME/size checks live in the integration test.
 */

const REQ_ID = '01HXTEST00000000000000000000';
const VALID_PERSON_ID = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';

function parseArgs(args: unknown) {
  return attachPortraitToPersonOperation.parseArgs(args, REQ_ID);
}

function isProblem(r: unknown): r is { status: number; detail: string } {
  return typeof r === 'object' && r !== null && 'status' in r && 'detail' in r;
}

describe('attach_portrait_to_person.parseArgs', () => {
  it('accepts a valid attachment_id', () => {
    const r = parseArgs({
      person_id: VALID_PERSON_ID,
      attachment_id: '01HX2YZ3AB04-otto-portrait.jpg',
    });
    expect(isProblem(r)).toBe(false);
  });

  it('rejects missing person_id', () => {
    const r = parseArgs({ attachment_id: 'x.jpg' });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects person_id with wrong prefix', () => {
    const r = parseArgs({
      person_id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      attachment_id: 'x.jpg',
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects missing attachment_id', () => {
    const r = parseArgs({ person_id: VALID_PERSON_ID });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects attachment_id with path traversal (..)', () => {
    const r = parseArgs({
      person_id: VALID_PERSON_ID,
      attachment_id: '../../../etc/passwd',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('path components');
  });

  it('rejects attachment_id with forward slash', () => {
    const r = parseArgs({
      person_id: VALID_PERSON_ID,
      attachment_id: 'subdir/img.jpg',
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects attachment_id with backslash', () => {
    const r = parseArgs({
      person_id: VALID_PERSON_ID,
      attachment_id: 'win\\path.jpg',
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects attachment_id with NUL byte', () => {
    const r = parseArgs({
      person_id: VALID_PERSON_ID,
      attachment_id: 'evil\x00.jpg',
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects attachment_id longer than 256 chars', () => {
    const r = parseArgs({
      person_id: VALID_PERSON_ID,
      attachment_id: 'a'.repeat(257) + '.jpg',
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects extra top-level properties', () => {
    const r = parseArgs({
      person_id: VALID_PERSON_ID,
      attachment_id: 'x.jpg',
      sneaky: true,
    });
    expect(isProblem(r)).toBe(true);
  });
});

// Review patch (H12) — apply-time symlink rejection.
describe('attach_portrait_to_person.apply — symlink rejection (H12)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const c of cleanups.splice(0)) {
      try {
        await c();
      } catch {
        // best-effort cleanup
      }
    }
  });

  async function makeCtxAndPerson(): Promise<{
    ctx: ServerContext;
    personId: string;
    dataRoot: string;
  }> {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-attach-symlink-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
    const index = await IndexDatabase.open(dbPath);
    const validator = new SchemaValidator();
    await validator.init();
    const personId = newPersonId();
    // Seed person file by writing it directly.
    const peopleDir = path.join(dataRoot, 'people');
    await mkdir(peopleDir, { recursive: true });
    const md = `---
id: ${personId}
type: person
schema_version: 1
display_name: Test Person
visibility: private
created: 2026-05-16T00:00:00.000Z
updated: 2026-05-16T00:00:00.000Z
created_by:
  kind: human
updated_by:
  kind: human
---

`;
    await writeFile(path.join(peopleDir, `${personId}.md`), md, 'utf8');
    const { rebuildIndex } = await import('@ancestry-manager/core');
    await rebuildIndex(index, dataRoot);
    const ctx: ServerContext = {
      dataRepoRoot: dataRoot,
      index,
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      identity: { name: 'Test', email: 'test@example.com' },
      port: 0,
      logger: pino({ level: 'silent' }, process.stderr),
      now: () => '2026-05-16T12:00:00.000Z',
    };
    cleanups.push(async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    });
    return { ctx, personId, dataRoot };
  }

  it('rejects when the attachment is a symbolic link (file-disclosure defense)', async () => {
    const { ctx, personId, dataRoot } = await makeCtxAndPerson();
    const imgDir = path.join(dataRoot, 'attachments', 'img');
    await mkdir(imgDir, { recursive: true });
    // Create a real target file outside the img dir.
    const realFile = path.join(dataRoot, 'real-target.jpg');
    await writeFile(realFile, Buffer.alloc(100), { encoding: null });
    // Now point a symlink under attachments/img/ at the real target.
    const symlinkName = 'evil.jpg';
    await symlink(realFile, path.join(imgDir, symlinkName));

    // Fake tx (the apply throws before tx.writeEntity).
    const fakeTx = {
      writeEntity: () => {
        throw new Error('writeEntity should not be reached on symlink reject');
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
    };
    const payload = {
      person_id: personId,
      portrait_attachment_id: symlinkName,
      proposed_by: {
        kind: 'agent' as const,
        model: 't',
        version: '1',
        prompt_template_id: 't',
      },
      proposed_at: '2026-05-16T12:00:00.000Z',
    };
    await expect(
      attachPortraitToPersonOperation.apply(fakeTx as unknown as Parameters<typeof attachPortraitToPersonOperation.apply>[0], payload, ctx),
    ).rejects.toThrow(/symbolic link|symlink/i);
  });
});
