/**
 * Story 13.4 — tests for `createAttachmentOperation`.
 *
 * Three layers:
 *   1. parseArgs unit tests — every rejection branch + happy path.
 *   2. validateAsync integration — real ephemeral data repo, real binary
 *      on disk, real SHA. Covers file-existence + size-match + hash-match.
 *   3. apply — exercise via a fake TransactionContext that captures the
 *      writeEntity call; then re-validate the resulting frontmatter against
 *      Ajv via ctx.validator.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
} from '@ancestry-manager/core';
import { createAttachmentOperation } from './create-attachment.js';
import type { ServerContext } from '../context.js';
import { buildDefaultRegistry } from './index.js';

const REQ_ID = '01HXTEST00000000000000000000';
// Crockford base32: no I, L, O, U. The trailing `5T` keeps this within the alphabet.
const VALID_AT_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA5T';

// Valid happy-path args used by multiple tests.
const validArgs = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  attachment_id: VALID_AT_ID,
  kind: 'img',
  mime: 'image/png',
  local_path: 'attachments/img/01HX2YZ3AB04-parish.png',
  sha256: 'a'.repeat(64),
  size_bytes: 100,
  ...overrides,
});

function parseArgs(args: unknown) {
  return createAttachmentOperation.parseArgs(args, REQ_ID);
}

function isProblem(r: unknown): r is { status: number; detail: string; title?: string } {
  return typeof r === 'object' && r !== null && 'status' in r && 'detail' in r;
}

describe('create_attachment.parseArgs — required fields', () => {
  it('accepts a minimal valid arg set', () => {
    const r = parseArgs(validArgs());
    expect(isProblem(r)).toBe(false);
  });

  it('rejects non-object input', () => {
    expect(isProblem(parseArgs(null))).toBe(true);
    expect(isProblem(parseArgs('string'))).toBe(true);
    expect(isProblem(parseArgs([]))).toBe(true);
  });

  it('rejects missing attachment_id', () => {
    const { attachment_id: _drop, ...rest } = validArgs() as Record<string, unknown>;
    void _drop;
    const r = parseArgs(rest);
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('attachment_id');
  });

  it('rejects malformed attachment_id (wrong prefix)', () => {
    const r = parseArgs(validArgs({ attachment_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA5U' }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('AT-');
  });

  it('rejects malformed attachment_id (short ULID body)', () => {
    const r = parseArgs(validArgs({ attachment_id: 'AT-01HX5K3J' }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects missing kind', () => {
    const { kind: _drop, ...rest } = validArgs() as Record<string, unknown>;
    void _drop;
    const r = parseArgs(rest);
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('kind');
  });

  it('rejects invalid kind', () => {
    const r = parseArgs(validArgs({ kind: 'spreadsheet' }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects mime not in kind allowlist (e.g., application/pdf for kind=img)', () => {
    const r = parseArgs(validArgs({ mime: 'application/pdf' }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('allowlist');
  });

  it('rejects local_path that does not match the schema regex', () => {
    const r = parseArgs(validArgs({ local_path: 'attachments/foo/bar.png' }));
    expect(isProblem(r)).toBe(true);
  });

  it("rejects local_path whose directory segment doesn't match declared kind", () => {
    const r = parseArgs(
      validArgs({
        kind: 'doc',
        mime: 'application/pdf',
        local_path: 'attachments/img/01HX2YZ3AB04-doc.pdf', // doc declared but in img dir
      }),
    );
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('directory');
  });

  it('rejects extension that is not in the kind allowlist (non-bin)', () => {
    // local_path matches the regex BUT the extension `.exe` isn't in img's exts.
    const r = parseArgs(
      validArgs({
        local_path: 'attachments/img/01HX2YZ3AB04-evil.exe',
      }),
    );
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('extension');
  });

  it('accepts kind=bin with any extension', () => {
    const r = parseArgs(
      validArgs({
        kind: 'bin',
        mime: 'application/octet-stream',
        local_path: 'attachments/bin/01HX2YZ3AB04-unknown.xyz',
      }),
    );
    expect(isProblem(r)).toBe(false);
  });

  it('rejects malformed sha256 (wrong length)', () => {
    const r = parseArgs(validArgs({ sha256: 'abc' }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects malformed sha256 (uppercase)', () => {
    const r = parseArgs(validArgs({ sha256: 'A'.repeat(64) }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects size_bytes = 0', () => {
    const r = parseArgs(validArgs({ size_bytes: 0 }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects size_bytes negative', () => {
    const r = parseArgs(validArgs({ size_bytes: -1 }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects size_bytes non-integer', () => {
    const r = parseArgs(validArgs({ size_bytes: 1.5 }));
    expect(isProblem(r)).toBe(true);
  });
});

describe('create_attachment.parseArgs — optional fields', () => {
  it('accepts original_filename within limits', () => {
    const r = parseArgs(validArgs({ original_filename: 'My File (2024).png' }));
    expect(isProblem(r)).toBe(false);
  });

  it('rejects original_filename with NUL byte', () => {
    const r = parseArgs(validArgs({ original_filename: 'evil\x00.png' }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('control');
  });

  it('rejects original_filename with control chars (newline)', () => {
    const r = parseArgs(validArgs({ original_filename: 'a\nb.png' }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects original_filename longer than 255 chars', () => {
    const r = parseArgs(validArgs({ original_filename: 'a'.repeat(300) }));
    expect(isProblem(r)).toBe(true);
  });

  it('accepts width_px + height_px on kind=img', () => {
    const r = parseArgs(
      validArgs({
        width_px: 1920,
        height_px: 1080,
        extracted_text_sha256: 'b'.repeat(64),
      }),
    );
    expect(isProblem(r)).toBe(false);
  });

  it('accepts page_count on kind=doc', () => {
    const r = parseArgs(
      validArgs({
        kind: 'doc',
        mime: 'application/pdf',
        local_path: 'attachments/doc/01HX2YZ3AB04-deed.pdf',
        page_count: 5,
      }),
    );
    expect(isProblem(r)).toBe(false);
  });

  it('accepts duration_seconds on kind=video', () => {
    const r = parseArgs(
      validArgs({
        kind: 'video',
        mime: 'video/mp4',
        local_path: 'attachments/video/01HX2YZ3AB04-clip.mp4',
        duration_seconds: 12.5,
      }),
    );
    expect(isProblem(r)).toBe(false);
  });

  it('rejects page_count = 0', () => {
    const r = parseArgs(validArgs({ kind: 'doc', mime: 'application/pdf', local_path: 'attachments/doc/01HX2YZ3AB04-x.pdf', page_count: 0 }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects negative duration_seconds', () => {
    const r = parseArgs(validArgs({ kind: 'audio', mime: 'audio/mpeg', local_path: 'attachments/audio/01HX2YZ3AB04-x.mp3', duration_seconds: -1 }));
    expect(isProblem(r)).toBe(true);
  });
});

describe('create_attachment.parseArgs — Story 13.4 review patches', () => {
  // Story 13.4 review P2 — per-kind hard cap.
  it('rejects size_bytes above the per-kind hard cap (P2)', () => {
    const overImgCap = 51 * 1024 * 1024; // img.hard_max = 50 MB
    const r = parseArgs(validArgs({ size_bytes: overImgCap }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('hard cap');
  });

  // Story 13.4 review P5 — optional-field kind correlation.
  it('rejects page_count on kind=img (P5)', () => {
    const r = parseArgs(validArgs({ page_count: 5 }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain("only valid for kind 'doc'");
  });

  it('rejects duration_seconds on kind=img (P5)', () => {
    const r = parseArgs(validArgs({ duration_seconds: 10 }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('audio');
  });

  it('rejects width_px on kind=audio (P5)', () => {
    const r = parseArgs(
      validArgs({
        kind: 'audio',
        mime: 'audio/mpeg',
        local_path: 'attachments/audio/01HX2YZ3AB04-x.mp3',
        width_px: 1920,
      }),
    );
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('img');
  });

  // Story 13.4 review P6 — mime canonicalization.
  it('canonicalizes mime by stripping RFC 6838 parameters and lowercasing (P6)', () => {
    const r = parseArgs(validArgs({ mime: 'Image/PNG; charset=binary' }));
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) expect(r.mime).toBe('image/png');
  });

  // Story 13.4 review P7 — Unicode format/control char rejection.
  it('rejects original_filename containing U+202E RTL override (P7)', () => {
    const r = parseArgs(validArgs({ original_filename: 'evil‮gnp.exe' }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('Unicode');
  });

  it('rejects original_filename containing U+200D ZWJ (P7)', () => {
    const r = parseArgs(validArgs({ original_filename: 'a‍b.png' }));
    expect(isProblem(r)).toBe(true);
  });

  // Story 13.4 review P10 — stable language in scope-contraction errors.
  it("error messages do NOT leak internal Story numbers (P10)", () => {
    const t1 = parseArgs(validArgs({ target_entity: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X' }));
    const t2 = parseArgs(validArgs({ role: 'portrait' }));
    expect(isProblem(t1)).toBe(true);
    expect(isProblem(t2)).toBe(true);
    if (isProblem(t1)) {
      expect(t1.detail).not.toContain('13.5');
      expect(t1.detail).not.toContain('13.6');
      expect(t1.detail).not.toContain('Story');
    }
    if (isProblem(t2)) {
      expect(t2.detail).not.toContain('13.5');
      expect(t2.detail).not.toContain('13.6');
      expect(t2.detail).not.toContain('Story');
    }
  });

  // Story 13.4 review P11 — hidden-dotfile basename rejection.
  it('rejects hidden-dotfile basenames (P11)', () => {
    const r = parseArgs(
      validArgs({ local_path: 'attachments/img/.hidden.png' }),
    );
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('hidden');
  });

  it('rejects basenames starting with .. (P11)', () => {
    const r = parseArgs(
      validArgs({ local_path: 'attachments/img/..oops.png' }),
    );
    expect(isProblem(r)).toBe(true);
  });
});

describe('create_attachment.parseArgs — scope contraction (AC #11)', () => {
  // Story 13.4 review P10: error strings use stable language with no
  // Story-number leakage into the API surface.
  it('rejects target_entity', () => {
    const r = parseArgs(validArgs({ target_entity: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X' }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) {
      expect(r.detail).toContain('target_entity');
      expect(r.detail).toContain('attach_to_entity');
    }
  });

  it('rejects role', () => {
    const r = parseArgs(validArgs({ role: 'portrait' }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) {
      expect(r.detail).toContain('role');
      expect(r.detail).toContain('attach_to_entity');
    }
  });
});

describe('create_attachment — registry + MCP surface', () => {
  it('is registered in the default registry', () => {
    const r = buildDefaultRegistry();
    const op = r.get('create_attachment');
    expect(op).toBeDefined();
    expect(op?.name).toBe('create_attachment');
  });

  it('has a validateAsync hook (Story 13.4 AC #15)', () => {
    expect(typeof createAttachmentOperation.validateAsync).toBe('function');
  });
});

describe('create_attachment.validateAsync — file integrity', () => {
  let dataRoot: string;
  let ctx: ServerContext;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-create-attachment-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
    const index = await IndexDatabase.open(dbPath);
    const validator = new SchemaValidator();
    await validator.init();
    ctx = {
      dataRepoRoot: dataRoot,
      index,
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      identity: { name: 'Test', email: 'test@example.com' },
      port: 0,
      logger: pino({ level: 'silent' }, process.stderr),
      now: () => '2026-05-19T12:00:00.000Z',
    };
  });

  afterEach(async () => {
    ctx.index.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  function ectxFor(args: Record<string, unknown>) {
    return {
      ctx,
      requestId: REQ_ID,
      provenance: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      batchId: '01HX2YZ3AB04BATCH00000000000',
      args,
    };
  }

  async function writeBinary(relPath: string, body: Buffer): Promise<{ sha: string }> {
    const abs = path.join(dataRoot, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, body);
    return { sha: createHash('sha256').update(body).digest('hex') };
  }

  it('returns null when file exists with matching size + sha256', async () => {
    const body = Buffer.from('hello, png world');
    const relPath = 'attachments/img/01HX2YZ3AB04-test.png';
    const { sha } = await writeBinary(relPath, body);
    const args = parseArgs(
      validArgs({ local_path: relPath, sha256: sha, size_bytes: body.length }),
    );
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const result = await createAttachmentOperation.validateAsync!(args, ectxFor({}));
    expect(result).toBeNull();
  });

  it("returns 400 with title 'Attachment binary not found' when file is absent", async () => {
    const args = parseArgs(
      validArgs({ local_path: 'attachments/img/01HX2YZ3AB04-missing.png', size_bytes: 5 }),
    );
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const result = await createAttachmentOperation.validateAsync!(args, ectxFor({}));
    expect(result).not.toBeNull();
    expect(result?.status).toBe(400);
    expect(result?.title).toBe('Attachment binary not found');
  });

  it("returns 400 with title 'size_bytes mismatch' when declared size differs from disk", async () => {
    const body = Buffer.from('actual content here');
    const relPath = 'attachments/img/01HX2YZ3AB04-sizecheck.png';
    const { sha } = await writeBinary(relPath, body);
    // Declare a wrong size.
    const args = parseArgs(
      validArgs({ local_path: relPath, sha256: sha, size_bytes: body.length + 100 }),
    );
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const result = await createAttachmentOperation.validateAsync!(args, ectxFor({}));
    expect(result).not.toBeNull();
    expect(result?.title).toBe('size_bytes mismatch');
    expect(result?.detail).toContain(String(body.length));
  });

  it("returns 400 with title 'SHA-256 mismatch' when declared sha differs from actual", async () => {
    const body = Buffer.from('something');
    const relPath = 'attachments/img/01HX2YZ3AB04-shacheck.png';
    await writeBinary(relPath, body);
    const wrongSha = 'f'.repeat(64);
    const args = parseArgs(
      validArgs({ local_path: relPath, sha256: wrongSha, size_bytes: body.length }),
    );
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const result = await createAttachmentOperation.validateAsync!(args, ectxFor({}));
    expect(result).not.toBeNull();
    expect(result?.title).toBe('SHA-256 mismatch');
    expect(result?.detail).toContain(wrongSha);
  });

  // Story 13.4 review P1 — symlink rejection.
  it('Story 13.4 review P1: rejects when local_path is a symlink', async () => {
    const fsp = await import('node:fs/promises');
    // Write a real file OUTSIDE the data repo as the symlink target.
    const externalTarget = await fsp.mkdtemp(path.join(tmpdir(), 'ancestry-symlink-target-'));
    const targetFile = path.join(externalTarget, 'target.png');
    await fsp.writeFile(targetFile, Buffer.from('outside content'));
    try {
      // Create attachments/img/ then symlink a file in it to the external target.
      const imgDir = path.join(dataRoot, 'attachments', 'img');
      await fsp.mkdir(imgDir, { recursive: true });
      const linkPath = path.join(imgDir, '01HX2YZ3AB04-evil.png');
      await fsp.symlink(targetFile, linkPath);
      // Compute the sha of the TARGET (what the symlink would resolve to).
      const sha = createHash('sha256').update('outside content').digest('hex');
      const args = parseArgs(
        validArgs({
          local_path: 'attachments/img/01HX2YZ3AB04-evil.png',
          sha256: sha,
          size_bytes: 'outside content'.length,
        }),
      );
      if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
      const result = await createAttachmentOperation.validateAsync!(args, ectxFor({}));
      expect(result).not.toBeNull();
      expect(result?.detail).toContain('symbolic link');
    } finally {
      await fsp.rm(externalTarget, { recursive: true, force: true });
    }
  });

  // Story 13.4 review P4 — AT-ULID collision rejection.
  it('Story 13.4 review P4: rejects when attachment_id already names an existing entity', async () => {
    // Seed the index DIRECTLY via upsertEntity so getEntityRow finds the AT-ULID.
    const { upsertEntity } = await import('@ancestry-manager/core');
    upsertEntity(ctx.index, {
      type: 'attachment',
      filePath: `attachment-records/${VALID_AT_ID}.md`,
      file: {
        frontmatter: {
          id: VALID_AT_ID,
          type: 'attachment',
          schema_version: 1,
          created: '2026-05-19T00:00:00.000Z',
          created_by: { kind: 'human' },
          updated: '2026-05-19T00:00:00.000Z',
          updated_by: { kind: 'human' },
          visibility: 'private',
          tags: [],
          // Attachment-specific fields (loosely typed in the index)
          kind: 'img',
          mime: 'image/png',
          local_path: 'attachments/img/existing.png',
          sha256: 'a'.repeat(64),
          size_bytes: 10,
        } as Parameters<typeof upsertEntity>[1]['file']['frontmatter'],
        body: '',
      },
    });

    // Now attempt a create_attachment with the same AT-ULID.
    const body = Buffer.from('new content');
    const relPath = 'attachments/img/01HX2YZ3AB04-newupload.png';
    const { sha } = await writeBinary(relPath, body);
    const args = parseArgs(
      validArgs({
        attachment_id: VALID_AT_ID,
        local_path: relPath,
        sha256: sha,
        size_bytes: body.length,
      }),
    );
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const result = await createAttachmentOperation.validateAsync!(args, ectxFor({}));
    expect(result).not.toBeNull();
    expect(result?.status).toBe(409);
    expect(result?.title).toBe('Attachment ID already in use');
  });
});

describe('create_attachment.apply — Story 13.4 review P13 TOCTOU re-verify', () => {
  let dataRoot: string;
  let ctx: ServerContext;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-create-attachment-toctou-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
    const index = await IndexDatabase.open(dbPath);
    const validator = new SchemaValidator();
    await validator.init();
    ctx = {
      dataRepoRoot: dataRoot,
      index,
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      identity: { name: 'Test', email: 'test@example.com' },
      port: 0,
      logger: pino({ level: 'silent' }, process.stderr),
      now: () => '2026-05-19T12:00:00.000Z',
    };
  });

  afterEach(async () => {
    ctx.index.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('apply() throws when the on-disk file changes between propose and approve', async () => {
    const initialBody = Buffer.from('original content propose time');
    const relPath = 'attachments/img/01HX2YZ3AB04-toctou.png';
    const abs = path.join(dataRoot, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, initialBody);
    const proposeTimeSha = createHash('sha256').update(initialBody).digest('hex');

    // SIMULATE THE TOCTOU: file gets replaced between propose and approve.
    const tamperedBody = Buffer.from('attacker swapped content at approve time');
    await writeFile(abs, tamperedBody);

    const fakeTx = {
      writeEntity: () => {
        throw new Error('writeEntity should NOT be reached when SHA mismatches at apply time');
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
    };
    const payload = {
      attachment_id: VALID_AT_ID,
      kind: 'img' as const,
      mime: 'image/png',
      local_path: relPath,
      sha256: proposeTimeSha, // declared at propose time
      size_bytes: initialBody.length,
      created_by: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      created_at: '2026-05-19T12:00:00.000Z',
    };

    await expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      createAttachmentOperation.apply(fakeTx as any, payload, ctx),
    ).rejects.toThrow(/SHA-256 mismatch/i);
  });

  it('apply() throws when the file became a symlink between propose and approve', async () => {
    const body = Buffer.from('legitimate content');
    const relPath = 'attachments/img/01HX2YZ3AB04-symlink-attack.png';
    const abs = path.join(dataRoot, relPath);
    const sha = createHash('sha256').update(body).digest('hex');
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, body);

    // SIMULATE THE TOCTOU: real file gets replaced with a symlink to an external file.
    const fsp = await import('node:fs/promises');
    const externalTarget = await fsp.mkdtemp(path.join(tmpdir(), 'ancestry-symlink-target-'));
    const externalFile = path.join(externalTarget, 'evil.png');
    await fsp.writeFile(externalFile, body); // same content, same sha — symlink attack
    try {
      await fsp.rm(abs);
      await fsp.symlink(externalFile, abs);

      const fakeTx = {
        writeEntity: () => {
          throw new Error('writeEntity should NOT be reached when symlink detected at apply');
        },
        deleteEntity: () => {},
        writeFile: () => {},
        upsertStagedWrite: () => {},
        deleteStagedWrite: () => {},
      };
      const payload = {
        attachment_id: VALID_AT_ID,
        kind: 'img' as const,
        mime: 'image/png',
        local_path: relPath,
        sha256: sha,
        size_bytes: body.length,
        created_by: {
          kind: 'agent' as const,
          model: 'test-model',
          version: '1.0',
          prompt_template_id: 'tpl-1',
        },
        created_at: '2026-05-19T12:00:00.000Z',
      };

      await expect(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        createAttachmentOperation.apply(fakeTx as any, payload, ctx),
      ).rejects.toThrow(/symlink/i);
    } finally {
      await fsp.rm(externalTarget, { recursive: true, force: true });
    }
  });
});

describe('create_attachment.apply — frontmatter shape + schema validity', () => {
  let dataRoot: string;
  let ctx: ServerContext;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-create-attachment-apply-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
    const index = await IndexDatabase.open(dbPath);
    const validator = new SchemaValidator();
    await validator.init();
    ctx = {
      dataRepoRoot: dataRoot,
      index,
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      identity: { name: 'Test', email: 'test@example.com' },
      port: 0,
      logger: pino({ level: 'silent' }, process.stderr),
      now: () => '2026-05-19T12:00:00.000Z',
    };
  });

  afterEach(async () => {
    ctx.index.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  async function writeBinaryForApply(
    relPath: string,
    body: Buffer,
  ): Promise<string /* sha */> {
    const abs = path.join(dataRoot, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, body);
    return createHash('sha256').update(body).digest('hex');
  }

  it('writes a schema-valid Attachment entity frontmatter (kind=img)', async () => {
    // Story 13.4 review P13: apply() now re-verifies SHA against the on-disk
    // file. Tests must seed a real binary with a matching hash.
    const body = Buffer.from('synthetic PNG body for apply test');
    const relPath = 'attachments/img/01HX2YZ3AB04-parish.png';
    const sha = await writeBinaryForApply(relPath, body);

    const captured: Array<{ frontmatter: Record<string, unknown>; body: string }> = [];
    const fakeTx = {
      writeEntity: (_type: string, file: { frontmatter: Record<string, unknown>; body: string }) => {
        captured.push(file);
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
    };
    const payload = {
      attachment_id: VALID_AT_ID,
      kind: 'img' as const,
      mime: 'image/png',
      local_path: relPath,
      sha256: sha,
      size_bytes: body.length,
      original_filename: 'parish.png',
      width_px: 800,
      height_px: 600,
      created_by: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      created_at: '2026-05-19T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await createAttachmentOperation.apply(fakeTx as any, payload, ctx);
    expect(captured.length).toBe(1);
    const fm = captured[0]!.frontmatter;
    expect(fm['id']).toBe(VALID_AT_ID);
    expect(fm['type']).toBe('attachment');
    expect(fm['schema_version']).toBe(1);
    expect(fm['kind']).toBe('img');
    expect(fm['mime']).toBe('image/png');
    expect(fm['local_path']).toBe(relPath);
    expect(fm['sha256']).toBe(sha);
    expect(fm['size_bytes']).toBe(body.length);
    expect(fm['original_filename']).toBe('parish.png');
    expect(fm['width_px']).toBe(800);
    expect(fm['height_px']).toBe(600);
    expect(fm['visibility']).toBe('private');
    expect(fm['tags']).toEqual([]);
    expect(captured[0]!.body).toBe('');

    // Validate against the published Attachment schema via the real Ajv validator.
    const validation = ctx.validator.validate('attachment', fm);
    if (!validation.ok) {
      console.error('Schema validation errors:', validation.errors);
    }
    expect(validation.ok).toBe(true);
  });

  it('omits optional fields when not provided', async () => {
    const body = Buffer.from('synthetic PDF body for apply test (omit-optional case)');
    const relPath = 'attachments/doc/01HX2YZ3AB04-deed.pdf';
    const sha = await writeBinaryForApply(relPath, body);

    const captured: Array<{ frontmatter: Record<string, unknown>; body: string }> = [];
    const fakeTx = {
      writeEntity: (_type: string, file: { frontmatter: Record<string, unknown>; body: string }) => {
        captured.push(file);
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
    };
    const payload = {
      attachment_id: VALID_AT_ID,
      kind: 'doc' as const,
      mime: 'application/pdf',
      local_path: relPath,
      sha256: sha,
      size_bytes: body.length,
      created_by: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      created_at: '2026-05-19T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await createAttachmentOperation.apply(fakeTx as any, payload, ctx);
    const fm = captured[0]!.frontmatter;
    expect('original_filename' in fm).toBe(false);
    expect('page_count' in fm).toBe(false);
    expect('width_px' in fm).toBe(false);
    expect('extracted_text_sha256' in fm).toBe(false);
    // Required + populated fields still present.
    expect(fm['kind']).toBe('doc');
    expect(fm['mime']).toBe('application/pdf');
    // Schema valid even without optionals.
    expect(ctx.validator.validate('attachment', fm).ok).toBe(true);
  });
});

// Story 14.3 — apply()'s `kind === 'doc'` extraction branch.
describe('create_attachment.apply — Story 14.3 PDF text extraction', () => {
  let dataRoot: string;
  let ctx: ServerContext;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-create-attachment-14-3-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
    const index = await IndexDatabase.open(dbPath);
    const validator = new SchemaValidator();
    await validator.init();
    ctx = {
      dataRepoRoot: dataRoot,
      index,
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      identity: { name: 'Test', email: 'test@example.com' },
      port: 0,
      logger: pino({ level: 'silent' }, process.stderr),
      now: () => '2026-05-22T12:00:00.000Z',
    };
  });

  afterEach(async () => {
    ctx.index.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  /**
   * Inline minimal-PDF builder (subset of extract-pdf-text.test.ts's helper —
   * keeps this test file self-contained without cross-test imports).
   */
  function buildMinimalPdf(perPageText: string[]): Buffer {
    const pageCount = perPageText.length;
    const fontObj = 3 + pageCount;
    const firstContentObj = fontObj + 1;
    const offsets: number[] = [];
    const pageObjNums: number[] = [];
    const contentObjNums: number[] = [];
    let body = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    function pushObject(num: number, body_obj: string): void {
      offsets[num] = body.length;
      body += `${num} 0 obj\n${body_obj}\nendobj\n`;
    }
    pushObject(1, '<< /Type /Catalog /Pages 2 0 R >>');
    for (let i = 0; i < pageCount; i++) pageObjNums.push(3 + i);
    for (let i = 0; i < pageCount; i++) contentObjNums.push(firstContentObj + i);
    pushObject(
      2,
      `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageCount} >>`,
    );
    for (let i = 0; i < pageCount; i++) {
      pushObject(
        pageObjNums[i]!,
        `<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 ${fontObj} 0 R >> >> /MediaBox [0 0 612 792] /Contents ${contentObjNums[i]} 0 R >>`,
      );
    }
    pushObject(fontObj, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    for (let i = 0; i < pageCount; i++) {
      const text = perPageText[i] ?? '';
      const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
      const stream = `BT /F1 24 Tf 72 720 Td (${escaped}) Tj ET`;
      pushObject(
        contentObjNums[i]!,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      );
    }
    const xrefOffset = body.length;
    const objCount = firstContentObj + pageCount;
    body += `xref\n0 ${objCount + 1}\n`;
    body += '0000000000 65535 f \n';
    for (let i = 1; i <= objCount; i++) {
      body += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
    }
    body += `trailer\n<< /Size ${objCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    return Buffer.from(body, 'binary');
  }

  it('small PDF → extraction_status=succeeded + FTS rows + page_count populated', async () => {
    const pdfBuf = buildMinimalPdf(['Hello first page', 'Hello second page']);
    const relPath = 'attachments/doc/01HX2YZ3AB04-small.pdf';
    const abs = path.join(dataRoot, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, pdfBuf);
    const sha = createHash('sha256').update(pdfBuf).digest('hex');

    const capturedEntities: Array<{ frontmatter: Record<string, unknown>; body: string }> = [];
    const capturedFts: Array<{ attachment_id: string; page_number: number; content: string; sha256_of_content: string }> = [];
    const fakeTx = {
      writeEntity: (_t: string, f: { frontmatter: Record<string, unknown>; body: string }) => {
        capturedEntities.push(f);
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
      upsertAttachmentText: (row: { attachment_id: string; page_number: number; content: string; sha256_of_content: string }) => {
        capturedFts.push(row);
      },
      deleteAttachmentText: () => {},
    };
    const payload = {
      attachment_id: VALID_AT_ID,
      kind: 'doc' as const,
      mime: 'application/pdf',
      local_path: relPath,
      sha256: sha,
      size_bytes: pdfBuf.length,
      created_by: { kind: 'agent' as const, model: 'm', version: '1', prompt_template_id: 't' },
      created_at: '2026-05-22T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await createAttachmentOperation.apply(fakeTx as any, payload, ctx);

    expect(capturedEntities).toHaveLength(1);
    const fm = capturedEntities[0]!.frontmatter;
    expect(fm['extraction_status']).toBe('succeeded');
    expect(fm['page_count']).toBe(2);
    expect(typeof fm['extracted_text_sha256']).toBe('string');
    expect(fm['extracted_text_sha256']).toMatch(/^[0-9a-f]{64}$/);
    expect('extraction_error' in fm).toBe(false);

    expect(capturedFts.length).toBe(2);
    expect(capturedFts[0]?.page_number).toBe(1);
    expect(capturedFts[0]?.content).toContain('first');
    expect(capturedFts[1]?.page_number).toBe(2);
    expect(capturedFts[1]?.content).toContain('second');
    // Schema valid with the new fields populated.
    expect(ctx.validator.validate('attachment', fm).ok).toBe(true);
  });

  it('large PDF (size_bytes > 10MiB) → extraction_status=pending + queue enqueued + NO FTS rows', async () => {
    // Build a small valid PDF; declare size_bytes inflated to trigger the
    // large-path gate. We then patch the on-disk file size by padding the
    // PDF tail with whitespace BEFORE the apply runs so the SHA + size match.
    const basePdf = buildMinimalPdf(['Large doc']);
    // Pad with whitespace to push size past 10 MiB. PDF parsers tolerate
    // trailing whitespace after %%EOF.
    const padding = Buffer.alloc(10 * 1024 * 1024 + 1024, 0x20);
    const padded = Buffer.concat([basePdf, padding]);
    const relPath = 'attachments/doc/01HX2YZ3AB04-large.pdf';
    const abs = path.join(dataRoot, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, padded);
    const sha = createHash('sha256').update(padded).digest('hex');

    const capturedEntities: Array<{ frontmatter: Record<string, unknown>; body: string }> = [];
    const capturedFts: unknown[] = [];
    const enqueuedIds: string[] = [];
    const fakeTx = {
      writeEntity: (_t: string, f: { frontmatter: Record<string, unknown>; body: string }) => {
        capturedEntities.push(f);
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
      upsertAttachmentText: (row: unknown) => {
        capturedFts.push(row);
      },
      deleteAttachmentText: () => {},
    };
    const fakeQueue = {
      enqueue: (id: string) => enqueuedIds.push(id),
      drain: async () => {},
      status: () => ({ pending: 0, in_flight: false, succeeded: 0, failed: 0 }),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ctx.extractionQueue = fakeQueue as any;

    const payload = {
      attachment_id: VALID_AT_ID,
      kind: 'doc' as const,
      mime: 'application/pdf',
      local_path: relPath,
      sha256: sha,
      size_bytes: padded.length,
      created_by: { kind: 'agent' as const, model: 'm', version: '1', prompt_template_id: 't' },
      created_at: '2026-05-22T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await createAttachmentOperation.apply(fakeTx as any, payload, ctx);

    expect(capturedEntities).toHaveLength(1);
    const fm = capturedEntities[0]!.frontmatter;
    expect(fm['extraction_status']).toBe('pending');
    expect('extracted_text_sha256' in fm).toBe(false);
    expect('extraction_error' in fm).toBe(false);
    // No FTS rows yet (deferred to background queue).
    expect(capturedFts).toHaveLength(0);
    // Queue was notified.
    expect(enqueuedIds).toEqual([VALID_AT_ID]);
    expect(ctx.validator.validate('attachment', fm).ok).toBe(true);
  });

  it('corrupt PDF → extraction_status=failed + extraction_error set', async () => {
    const fakeBytes = Buffer.from('definitely not a real PDF', 'utf8');
    const relPath = 'attachments/doc/01HX2YZ3AB04-corrupt.pdf';
    const abs = path.join(dataRoot, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, fakeBytes);
    const sha = createHash('sha256').update(fakeBytes).digest('hex');

    const capturedEntities: Array<{ frontmatter: Record<string, unknown>; body: string }> = [];
    const capturedFts: unknown[] = [];
    const fakeTx = {
      writeEntity: (_t: string, f: { frontmatter: Record<string, unknown>; body: string }) => {
        capturedEntities.push(f);
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
      upsertAttachmentText: (row: unknown) => {
        capturedFts.push(row);
      },
      deleteAttachmentText: () => {},
    };
    const payload = {
      attachment_id: VALID_AT_ID,
      kind: 'doc' as const,
      mime: 'application/pdf',
      local_path: relPath,
      sha256: sha,
      size_bytes: fakeBytes.length,
      created_by: { kind: 'agent' as const, model: 'm', version: '1', prompt_template_id: 't' },
      created_at: '2026-05-22T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await createAttachmentOperation.apply(fakeTx as any, payload, ctx);

    expect(capturedEntities).toHaveLength(1);
    const fm = capturedEntities[0]!.frontmatter;
    expect(fm['extraction_status']).toBe('failed');
    expect(typeof fm['extraction_error']).toBe('string');
    expect((fm['extraction_error'] as string).length).toBeGreaterThan(0);
    // The error code is one of the known codes.
    expect(fm['extraction_error']).toMatch(/CORRUPT_PDF|UNKNOWN|NO_TEXT_LAYER/);
    expect('extracted_text_sha256' in fm).toBe(false);
    expect(capturedFts).toHaveLength(0);
    expect(ctx.validator.validate('attachment', fm).ok).toBe(true);
  });

  it('non-doc kind → extraction_status=not_applicable (no extraction attempted)', async () => {
    const body = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]); // JPEG header bytes
    const relPath = 'attachments/img/01HX2YZ3AB04-photo.jpg';
    const abs = path.join(dataRoot, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, body);
    const sha = createHash('sha256').update(body).digest('hex');

    const capturedEntities: Array<{ frontmatter: Record<string, unknown>; body: string }> = [];
    const capturedFts: unknown[] = [];
    const fakeTx = {
      writeEntity: (_t: string, f: { frontmatter: Record<string, unknown>; body: string }) => {
        capturedEntities.push(f);
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
      upsertAttachmentText: (row: unknown) => {
        capturedFts.push(row);
      },
      deleteAttachmentText: () => {},
    };
    const payload = {
      attachment_id: VALID_AT_ID,
      kind: 'img' as const,
      mime: 'image/jpeg',
      local_path: relPath,
      sha256: sha,
      size_bytes: body.length,
      created_by: { kind: 'agent' as const, model: 'm', version: '1', prompt_template_id: 't' },
      created_at: '2026-05-22T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await createAttachmentOperation.apply(fakeTx as any, payload, ctx);

    expect(capturedEntities).toHaveLength(1);
    const fm = capturedEntities[0]!.frontmatter;
    expect(fm['extraction_status']).toBe('not_applicable');
    expect('extracted_text_sha256' in fm).toBe(false);
    expect('extraction_error' in fm).toBe(false);
    expect(capturedFts).toHaveLength(0);
    expect(ctx.validator.validate('attachment', fm).ok).toBe(true);
  });
});
