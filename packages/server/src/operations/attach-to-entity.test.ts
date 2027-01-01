/**
 * Story 13.5 — tests for the refined `attach_to_entity` operation.
 *
 * Three layers:
 *   1. parseArgs unit tests — every rejection branch + happy path.
 *   2. validateAsync integration — real ephemeral data repo with a seeded
 *      Attachment entity in the index for the existence check.
 *   3. apply — integration test that real-writes the target entity's
 *      `attachments[]` frontmatter array via a capturing fake tx.
 */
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
  upsertEntity,
} from '@ancestry-manager/core';
import { attachToEntityOperation } from './attach-to-entity.js';
import type { ServerContext } from '../context.js';

const REQ_ID = '01HXTEST00000000000000000000';
const VALID_AT_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA5T';
const VALID_PERSON_ID = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const VALID_SOURCE_ID = 'S-01HX5K3J9P0E2VKQ8M2NWNZA1A';
const VALID_ARTIFACT_ID = 'AR-01HX5K3J9P0E2VKQ8M2NWNZA2A';
const VALID_EVENT_ID = 'E-01HX5K3J9P0E2VKQ8M2NWNZA3A';
const VALID_PLACE_ID = 'PL-01HX5K3J9P0E2VKQ8M2NWNZA4A';

const validArgs = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  target_entity: VALID_PERSON_ID,
  attachment_id: VALID_AT_ID,
  ...overrides,
});

function parseArgs(args: unknown) {
  return attachToEntityOperation.parseArgs(args, REQ_ID);
}

function isProblem(r: unknown): r is { status: number; detail: string; title?: string } {
  return typeof r === 'object' && r !== null && 'status' in r && 'detail' in r;
}

describe('attach_to_entity.parseArgs — happy path + required fields', () => {
  it('accepts target_entity + attachment_id (minimal)', () => {
    const r = parseArgs(validArgs());
    expect(isProblem(r)).toBe(false);
  });

  it('accepts an AR- (Story 13.2 migrated Artifact) target', () => {
    const r = parseArgs(validArgs({ target_entity: VALID_ARTIFACT_ID }));
    expect(isProblem(r)).toBe(false);
  });

  it('rejects non-object input', () => {
    expect(isProblem(parseArgs(null))).toBe(true);
    expect(isProblem(parseArgs('string'))).toBe(true);
    expect(isProblem(parseArgs([]))).toBe(true);
  });

  it('rejects missing target_entity', () => {
    const r = parseArgs({ attachment_id: VALID_AT_ID });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('target_entity');
  });

  it('rejects missing attachment_id', () => {
    const r = parseArgs({ target_entity: VALID_PERSON_ID });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('attachment_id');
  });

  it('Story 35.5: accepts the legacy A- Artifact ID (artifacts created before 35.5 keep it)', () => {
    const r = parseArgs(validArgs({ target_entity: 'A-01HX5K3J9P0E2VKQ8M2NWNZA2A' }));
    expect(isProblem(r)).toBe(false);
  });

  it('rejects unknown ID prefix', () => {
    const r = parseArgs(validArgs({ target_entity: 'X-01HX5K3J9P0E2VKQ8M2NWNZA0X' }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects attachment_id without AT- prefix', () => {
    const r = parseArgs(validArgs({ attachment_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA5T' }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('AT-');
  });
});

describe('attach_to_entity.parseArgs — Story 13.5 AC #2: v0.1 arg rejection', () => {
  it("rejects legacy 'target_id' with a redirect to target_entity", () => {
    const r = parseArgs({ target_id: VALID_PERSON_ID, attachment_id: VALID_AT_ID });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) {
      expect(r.detail).toContain('target_id');
      expect(r.detail).toContain('target_entity');
    }
  });

  it("rejects legacy 'attachment_kind' with a redirect to role", () => {
    const r = parseArgs(validArgs({ attachment_kind: 'portrait' }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) {
      expect(r.detail).toContain('attachment_kind');
      expect(r.detail).toContain('role');
    }
  });

  it("rejects v0.1 inline-binary 'attachment' arg with two-step pattern message", () => {
    const r = parseArgs({
      target_entity: VALID_PERSON_ID,
      attachment_id: VALID_AT_ID,
      attachment: { filename: 'x.png', bytes_base64: 'aGVsbG8=' },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) {
      expect(r.detail).toContain('inline-binary');
      expect(r.detail).toContain('upload_attachment');
      expect(r.detail).toContain('create_attachment');
    }
  });
});

describe('attach_to_entity.parseArgs — role + caption', () => {
  it('accepts role=portrait on Person', () => {
    const r = parseArgs(validArgs({ role: 'portrait' }));
    expect(isProblem(r)).toBe(false);
  });

  it('accepts role=transcript on Source', () => {
    const r = parseArgs(validArgs({ target_entity: VALID_SOURCE_ID, role: 'transcript' }));
    expect(isProblem(r)).toBe(false);
  });

  it('rejects role=portrait on Source (only valid on Person)', () => {
    const r = parseArgs(validArgs({ target_entity: VALID_SOURCE_ID, role: 'portrait' }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) {
      expect(r.detail).toContain("role 'portrait'");
      expect(r.detail).toContain('source');
    }
  });

  it('rejects role=transcript on Artifact (only valid on Source)', () => {
    const r = parseArgs(validArgs({ target_entity: VALID_ARTIFACT_ID, role: 'transcript' }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects role=audio_clip on Event', () => {
    const r = parseArgs(validArgs({ target_entity: VALID_EVENT_ID, role: 'audio_clip' }));
    expect(isProblem(r)).toBe(true);
  });

  it('accepts role=other on Place', () => {
    const r = parseArgs(validArgs({ target_entity: VALID_PLACE_ID, role: 'other' }));
    expect(isProblem(r)).toBe(false);
  });

  it('rejects role outside the AttachmentRole enum', () => {
    const r = parseArgs(validArgs({ role: 'metadata' }));
    expect(isProblem(r)).toBe(true);
  });

  it('accepts caption within length cap', () => {
    const r = parseArgs(validArgs({ caption: 'A short caption explaining the photo.' }));
    expect(isProblem(r)).toBe(false);
  });

  it('rejects empty caption', () => {
    const r = parseArgs(validArgs({ caption: '' }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects caption exceeding 500 chars', () => {
    const r = parseArgs(validArgs({ caption: 'x'.repeat(501) }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects caption containing NUL byte', () => {
    const r = parseArgs(validArgs({ caption: 'evil\x00caption' }));
    expect(isProblem(r)).toBe(true);
  });

  it('rejects caption containing Unicode RTL override (U+202E)', () => {
    const r = parseArgs(validArgs({ caption: 'evil‮fdp.exe' }));
    expect(isProblem(r)).toBe(true);
  });

  // Story 13.5 review P5 — whitespace-only caption rejection.
  it('rejects whitespace-only caption (P5)', () => {
    const r = parseArgs(validArgs({ caption: '   ' }));
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('non-whitespace');
  });

  it('rejects tabs-only caption (P5)', () => {
    // Tabs are ASCII 0x09 → in the control-char range AND would be caught
    // by the Unicode-format-char regex. Either rejection is fine; verify
    // at least one fires.
    const r = parseArgs(validArgs({ caption: '\t\t\t' }));
    expect(isProblem(r)).toBe(true);
  });

  // Story 13.5 review P6 — NFC normalization on storage.
  it('normalizes caption to Unicode NFC before storage (P6)', () => {
    // 'é' as NFD: U+0065 U+0301 (e + combining acute). NFC: U+00E9.
    const nfd = 'café';
    const nfc = 'café';
    const r = parseArgs(validArgs({ caption: nfd }));
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) expect(r.caption).toBe(nfc);
  });
});

describe('attach_to_entity.parseArgs — additionalProperties rejected', () => {
  it('rejects unknown top-level args (additionalProperties: false at runtime)', () => {
    // additionalProperties: false is enforced by the MCP layer's Ajv path;
    // parseArgs itself doesn't enforce it (the registry's tool dispatch does).
    // However, our handcrafted v0.1 rejection above DOES catch the known
    // legacy names. Unknown args of OTHER names pass parseArgs but get
    // filtered at the MCP boundary. Document the contract.
    const r = parseArgs(validArgs({ sneaky_field: 'value' }));
    expect(isProblem(r)).toBe(false); // parseArgs is lenient by design
  });
});

describe('attach_to_entity.validateAsync — Story 13.5 AC #5 existence check', () => {
  let dataRoot: string;
  let ctx: ServerContext;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-attach-to-entity-'));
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

  function ectxFor() {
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
    };
  }

  function seedAttachment(id = VALID_AT_ID): void {
    upsertEntity(ctx.index, {
      type: 'attachment',
      filePath: `attachment-records/${id}.md`,
      file: {
        frontmatter: {
          id,
          type: 'attachment',
          schema_version: 1,
          created: '2026-05-19T00:00:00.000Z',
          created_by: { kind: 'human' },
          updated: '2026-05-19T00:00:00.000Z',
          updated_by: { kind: 'human' },
          visibility: 'private',
          tags: [],
          kind: 'img',
          mime: 'image/png',
          local_path: 'attachments/img/x.png',
          sha256: 'a'.repeat(64),
          size_bytes: 10,
        } as Parameters<typeof upsertEntity>[1]['file']['frontmatter'],
        body: '',
      },
    });
  }

  it('returns null when the Attachment exists in the index', async () => {
    seedAttachment();
    const args = parseArgs(validArgs());
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const result = await attachToEntityOperation.validateAsync!(args, ectxFor());
    expect(result).toBeNull();
  });

  it('returns 404 with title "Attachment not found" when absent', async () => {
    // Don't seed.
    const args = parseArgs(validArgs());
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const result = await attachToEntityOperation.validateAsync!(args, ectxFor());
    expect(result).not.toBeNull();
    expect(result?.status).toBe(404);
    expect(result?.title).toBe('Attachment not found');
    expect(result?.detail).toContain(VALID_AT_ID);
  });

  // Story 13.6 AC #3 — same-batch staged Attachment detection.
  it('Story 13.6: returns null when a sibling create_attachment is staged in the same batch (proposed)', async () => {
    // Don't seed the Attachment in the index.
    // Instead, stage a create_attachment proposal at the staging file path.
    const batchId = '01HXBATCH00000000000000000Q';
    const stagedReqId = '01HXSTAGED000000000000000QA';
    const stagedDir = path.join(dataRoot, 'staging', batchId);
    await mkdir(stagedDir, { recursive: true });
    const stagedMd = `---
request_id: ${stagedReqId}
batch_id: ${batchId}
status: proposed
operation: create_attachment
proposed_by_agent: test-model@1/tpl-1
proposed_at: 2026-05-19T00:00:00.000Z
target_entity: null
payload:
  attachment_id: ${VALID_AT_ID}
  kind: img
  mime: image/png
  local_path: attachments/img/seed.png
  sha256: ${'a'.repeat(64)}
  size_bytes: 10
---

`;
    await writeFile(path.join(stagedDir, `${stagedReqId}.md`), stagedMd, 'utf8');
    // Insert the matching staged_writes row into the SQLite index.
    ctx.index.db.prepare(
      `INSERT INTO staged_writes (request_id, batch_id, status, proposed_by_agent, proposed_at, target_entity, operation, file_path, surety)
       VALUES (?, ?, 'proposed', 'test-model@1/tpl-1', '2026-05-19T00:00:00.000Z', NULL, 'create_attachment', ?, NULL)`,
    ).run(stagedReqId, batchId, `staging/${batchId}/${stagedReqId}.md`);

    const args = parseArgs(validArgs());
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const ectx = {
      ctx,
      requestId: REQ_ID,
      provenance: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      batchId, // same as the staged sibling
    };
    const result = await attachToEntityOperation.validateAsync!(args, ectx);
    expect(result).toBeNull();
  });

  it('Story 13.6: returns 404 when the sibling create_attachment is in a DIFFERENT batch', async () => {
    const stagedBatch = '01HXBATCH00000000000000000Q';
    const requestBatch = '01HXBATCH00000000000000000R'; // different
    const stagedReqId = '01HXSTAGED000000000000000QB';
    const stagedDir = path.join(dataRoot, 'staging', stagedBatch);
    await mkdir(stagedDir, { recursive: true });
    const stagedMd = `---
request_id: ${stagedReqId}
batch_id: ${stagedBatch}
status: proposed
operation: create_attachment
proposed_by_agent: t@1/t
proposed_at: 2026-05-19T00:00:00.000Z
target_entity: null
payload:
  attachment_id: ${VALID_AT_ID}
---

`;
    await writeFile(path.join(stagedDir, `${stagedReqId}.md`), stagedMd, 'utf8');
    ctx.index.db.prepare(
      `INSERT INTO staged_writes (request_id, batch_id, status, proposed_by_agent, proposed_at, target_entity, operation, file_path, surety)
       VALUES (?, ?, 'proposed', 't@1/t', '2026-05-19T00:00:00.000Z', NULL, 'create_attachment', ?, NULL)`,
    ).run(stagedReqId, stagedBatch, `staging/${stagedBatch}/${stagedReqId}.md`);

    const args = parseArgs(validArgs());
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const ectx = {
      ctx,
      requestId: REQ_ID,
      provenance: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      batchId: requestBatch,
    };
    const result = await attachToEntityOperation.validateAsync!(args, ectx);
    expect(result).not.toBeNull();
    expect(result?.status).toBe(404);
  });

  it('Story 13.6: rejected sibling does NOT satisfy the same-batch check (AC #6)', async () => {
    const batchId = '01HXBATCH00000000000000000S';
    const stagedReqId = '01HXSTAGED000000000000000QC';
    const stagedDir = path.join(dataRoot, 'staging', batchId);
    await mkdir(stagedDir, { recursive: true });
    const stagedMd = `---
request_id: ${stagedReqId}
batch_id: ${batchId}
status: rejected
operation: create_attachment
proposed_by_agent: t@1/t
proposed_at: 2026-05-19T00:00:00.000Z
target_entity: null
payload:
  attachment_id: ${VALID_AT_ID}
---

`;
    await writeFile(path.join(stagedDir, `${stagedReqId}.md`), stagedMd, 'utf8');
    ctx.index.db.prepare(
      `INSERT INTO staged_writes (request_id, batch_id, status, proposed_by_agent, proposed_at, target_entity, operation, file_path, surety)
       VALUES (?, ?, 'rejected', 't@1/t', '2026-05-19T00:00:00.000Z', NULL, 'create_attachment', ?, NULL)`,
    ).run(stagedReqId, batchId, `staging/${batchId}/${stagedReqId}.md`);

    const args = parseArgs(validArgs());
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const ectx = {
      ctx,
      requestId: REQ_ID,
      provenance: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      batchId,
    };
    const result = await attachToEntityOperation.validateAsync!(args, ectx);
    expect(result).not.toBeNull();
    expect(result?.status).toBe(404);
  });

  it('Story 13.6: sibling with DIFFERENT attachment_id does NOT satisfy (AC #7)', async () => {
    const batchId = '01HXBATCH00000000000000000T';
    const stagedReqId = '01HXSTAGED000000000000000QD';
    const differentAtId = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA9X';
    const stagedDir = path.join(dataRoot, 'staging', batchId);
    await mkdir(stagedDir, { recursive: true });
    const stagedMd = `---
request_id: ${stagedReqId}
batch_id: ${batchId}
status: proposed
operation: create_attachment
proposed_by_agent: t@1/t
proposed_at: 2026-05-19T00:00:00.000Z
target_entity: null
payload:
  attachment_id: ${differentAtId}
---

`;
    await writeFile(path.join(stagedDir, `${stagedReqId}.md`), stagedMd, 'utf8');
    ctx.index.db.prepare(
      `INSERT INTO staged_writes (request_id, batch_id, status, proposed_by_agent, proposed_at, target_entity, operation, file_path, surety)
       VALUES (?, ?, 'proposed', 't@1/t', '2026-05-19T00:00:00.000Z', NULL, 'create_attachment', ?, NULL)`,
    ).run(stagedReqId, batchId, `staging/${batchId}/${stagedReqId}.md`);

    const args = parseArgs(validArgs()); // requests VALID_AT_ID, not differentAtId
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const ectx = {
      ctx,
      requestId: REQ_ID,
      provenance: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      batchId,
    };
    const result = await attachToEntityOperation.validateAsync!(args, ectx);
    expect(result).not.toBeNull();
    expect(result?.status).toBe(404);
  });

  // Story 13.5 review P3 — row exists but is not an Attachment.
  it('returns 400 "Not an Attachment" when the index row has a non-attachment type (P3)', async () => {
    // Seed a Person row at the AT-ULID (deliberately corrupted state).
    upsertEntity(ctx.index, {
      type: 'person',
      filePath: `people/${VALID_AT_ID}.md`,
      file: {
        frontmatter: {
          id: VALID_AT_ID,
          type: 'person',
          schema_version: 1,
          created: '2026-05-19T00:00:00.000Z',
          created_by: { kind: 'human' },
          updated: '2026-05-19T00:00:00.000Z',
          updated_by: { kind: 'human' },
          visibility: 'private',
          tags: [],
          display_name: 'Corrupted',
        } as Parameters<typeof upsertEntity>[1]['file']['frontmatter'],
        body: '',
      },
    });
    const args = parseArgs(validArgs());
    if (isProblem(args)) throw new Error('parseArgs unexpectedly failed');
    const result = await attachToEntityOperation.validateAsync!(args, ectxFor());
    expect(result).not.toBeNull();
    expect(result?.status).toBe(400);
    expect(result?.title).toBe('Not an Attachment');
  });
});

/**
 * Story 13.5 review P1: apply() re-verifies Attachment existence via
 * getEntityRow before tx.writeEntity. All apply-suite tests must seed the
 * Attachment in the SQLite index BEFORE calling apply, or the re-check
 * throws.
 */
function seedAttachmentInIndex(ctx: ServerContext, id: string): void {
  upsertEntity(ctx.index, {
    type: 'attachment',
    filePath: `attachment-records/${id}.md`,
    file: {
      frontmatter: {
        id,
        type: 'attachment',
        schema_version: 1,
        created: '2026-05-19T00:00:00.000Z',
        created_by: { kind: 'human' },
        updated: '2026-05-19T00:00:00.000Z',
        updated_by: { kind: 'human' },
        visibility: 'private',
        tags: [],
        kind: 'img',
        mime: 'image/png',
        local_path: 'attachments/img/seed.png',
        sha256: 'a'.repeat(64),
        size_bytes: 10,
      } as Parameters<typeof upsertEntity>[1]['file']['frontmatter'],
      body: '',
    },
  });
}

describe('attach_to_entity.apply — Story 13.5 AC #8 frontmatter[] mutation', () => {
  let dataRoot: string;
  let ctx: ServerContext;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-attach-apply-'));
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

  async function seedPersonOnDisk(
    id: string,
    existingAttachments?: Array<Record<string, unknown>>,
    extra: Record<string, string> = {},
  ): Promise<void> {
    const peopleDir = path.join(dataRoot, 'people');
    await mkdir(peopleDir, { recursive: true });
    const attachmentsLine =
      existingAttachments !== undefined
        ? `attachments:\n${existingAttachments
            .map((a) => `  - attachment_id: ${a['attachment_id']}${a['role'] ? `\n    role: ${a['role']}` : ''}`)
            .join('\n')}\n`
        : '';
    const md = `---
id: ${id}
type: person
schema_version: 1
display_name: Test Person
visibility: private
created: 2026-05-19T00:00:00.000Z
updated: 2026-05-19T00:00:00.000Z
created_by:
  kind: human
updated_by:
  kind: human
tags: []
${Object.entries(extra).map(([k, v]) => `${k}: ${v}\n`).join('')}${attachmentsLine}---

`;
    await writeFile(path.join(peopleDir, `${id}.md`), md, 'utf8');
  }

  it('appends a new attachment ref to a Person with no existing attachments[]', async () => {
    await seedPersonOnDisk(VALID_PERSON_ID);
    seedAttachmentInIndex(ctx, VALID_AT_ID);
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
      target_entity: VALID_PERSON_ID,
      attachment_id: VALID_AT_ID,
      role: 'portrait' as const,
      created_by: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      created_at: '2026-05-19T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await attachToEntityOperation.apply(fakeTx as any, payload, ctx);
    expect(captured.length).toBe(1);
    const fm = captured[0]!.frontmatter as Record<string, unknown>;
    const attachments = fm['attachments'] as Array<Record<string, unknown>>;
    expect(attachments.length).toBe(1);
    expect(attachments[0]).toEqual({
      attachment_id: VALID_AT_ID,
      role: 'portrait',
    });
    expect(fm['updated_by']).toEqual({ kind: 'human' });
    // Body unchanged.
    expect(captured[0]!.body).toBe('\n');
  });

  it('Story 35.5: attaches a file to an artifact whose id has the legacy A- prefix', async () => {
    const legacyId = 'A-01HX5K3J9P0E2VKQ8M2NWNZA2A';
    await mkdir(path.join(dataRoot, 'artifacts'), { recursive: true });
    await writeFile(
      path.join(dataRoot, 'artifacts', `${legacyId}.md`),
      `---\nid: ${legacyId}\ntype: artifact\nschema_version: 1\ndisplay_name: Reppot pocket watch\nvisibility: private\ncreated: 2026-05-19T00:00:00.000Z\nupdated: 2026-05-19T00:00:00.000Z\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\ntags: []\n---\n\n`,
      'utf8',
    );
    seedAttachmentInIndex(ctx, VALID_AT_ID);
    const captured: Array<{ type: string; frontmatter: Record<string, unknown> }> = [];
    const fakeTx = {
      writeEntity: (type: string, file: { frontmatter: Record<string, unknown>; body: string }) => {
        captured.push({ type, frontmatter: file.frontmatter });
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
    };
    const payload = {
      target_entity: legacyId,
      attachment_id: VALID_AT_ID,
      role: 'supporting_scan' as const,
      created_by: { kind: 'human' as const },
      created_at: '2026-05-19T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await attachToEntityOperation.apply(fakeTx as any, payload, ctx);
    expect(captured).toHaveLength(1);
    expect(captured[0]!.type).toBe('artifact');
    expect(captured[0]!.frontmatter['id']).toBe(legacyId);
    expect(captured[0]!.frontmatter['attachments']).toEqual([{ attachment_id: VALID_AT_ID, role: 'supporting_scan' }]);
  });

  it('appends to a Person that already has attachments[]', async () => {
    const existingAtId = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA9Q';
    await seedPersonOnDisk(VALID_PERSON_ID, [
      { attachment_id: existingAtId, role: 'supporting_scan' },
    ]);
    seedAttachmentInIndex(ctx, VALID_AT_ID);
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
      target_entity: VALID_PERSON_ID,
      attachment_id: VALID_AT_ID,
      role: 'portrait' as const,
      caption: 'Cropped headshot',
      created_by: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      created_at: '2026-05-19T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await attachToEntityOperation.apply(fakeTx as any, payload, ctx);
    const fm = captured[0]!.frontmatter as Record<string, unknown>;
    const attachments = fm['attachments'] as Array<Record<string, unknown>>;
    expect(attachments.length).toBe(2);
    expect(attachments[0]).toEqual({ attachment_id: existingAtId, role: 'supporting_scan' });
    expect(attachments[1]).toEqual({
      attachment_id: VALID_AT_ID,
      role: 'portrait',
      caption: 'Cropped headshot',
    });
  });

  it('omits role + caption when not provided in payload', async () => {
    await seedPersonOnDisk(VALID_PERSON_ID);
    seedAttachmentInIndex(ctx, VALID_AT_ID);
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
      target_entity: VALID_PERSON_ID,
      attachment_id: VALID_AT_ID,
      created_by: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      created_at: '2026-05-19T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await attachToEntityOperation.apply(fakeTx as any, payload, ctx);
    const attachments = (captured[0]!.frontmatter as Record<string, unknown>)['attachments'] as Array<
      Record<string, unknown>
    >;
    expect(attachments[0]).toEqual({ attachment_id: VALID_AT_ID });
    expect('role' in attachments[0]!).toBe(false);
    expect('caption' in attachments[0]!).toBe(false);
  });

  // Story 13.5 review P8 (AC #12 explicit) — same (attachment_id, role) tuple appends as duplicate.
  it('Story 13.5 review P8: a second attach with the same (attachment_id, role) tuple appends a duplicate entry', async () => {
    await seedPersonOnDisk(VALID_PERSON_ID, [
      { attachment_id: VALID_AT_ID, role: 'supporting_scan' },
    ]);
    seedAttachmentInIndex(ctx, VALID_AT_ID);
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
      target_entity: VALID_PERSON_ID,
      attachment_id: VALID_AT_ID,
      role: 'supporting_scan' as const,
      created_by: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      created_at: '2026-05-19T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await attachToEntityOperation.apply(fakeTx as any, payload, ctx);
    const fm = captured[0]!.frontmatter as Record<string, unknown>;
    const attachments = fm['attachments'] as Array<Record<string, unknown>>;
    // Both entries present — duplicate-tolerant per AC #9.
    expect(attachments.length).toBe(2);
    expect(attachments[0]).toEqual({ attachment_id: VALID_AT_ID, role: 'supporting_scan' });
    expect(attachments[1]).toEqual({ attachment_id: VALID_AT_ID, role: 'supporting_scan' });
  });

  it('Story 26.4b review: attaching a person\'s portrait demotes the old portrait entry and clears the legacy filename portrait', async () => {
    await seedPersonOnDisk(VALID_PERSON_ID, [
      { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Q', role: 'portrait' },
    ], { portrait_attachment_id: '01HX2YZ3AB04-otto.jpg' });
    seedAttachmentInIndex(ctx, VALID_AT_ID);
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
      target_entity: VALID_PERSON_ID,
      attachment_id: VALID_AT_ID,
      role: 'portrait' as const,
      created_by: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      created_at: '2026-05-19T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await attachToEntityOperation.apply(fakeTx as any, payload, ctx);
    const fm = captured[0]!.frontmatter as Record<string, unknown>;
    const attachments = fm['attachments'] as Array<Record<string, unknown>>;
    expect(attachments).toEqual([
      { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Q', role: 'other' },
      { attachment_id: VALID_AT_ID, role: 'portrait' },
    ]);
    expect(fm).not.toHaveProperty('portrait_attachment_id');
  });

  // Story 13.5 review P1 — TOCTOU: Attachment deleted between propose and approve.
  it('Story 13.5 review P1: apply() throws when the Attachment no longer exists in the index', async () => {
    await seedPersonOnDisk(VALID_PERSON_ID);
    // INTENTIONALLY NOT seeding the Attachment — simulates deletion between propose and approve.
    const fakeTx = {
      writeEntity: () => {
        throw new Error('writeEntity should NOT be reached when Attachment is missing');
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
    };
    const payload = {
      target_entity: VALID_PERSON_ID,
      attachment_id: VALID_AT_ID,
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
      attachToEntityOperation.apply(fakeTx as any, payload, ctx),
    ).rejects.toThrow(/no longer exists/i);
  });

  // Story 13.5 review P2 — malformed attachments field on parent.
  it('Story 13.5 review P2: apply() throws when the parent has a non-array attachments field', async () => {
    const peopleDir = path.join(dataRoot, 'people');
    await mkdir(peopleDir, { recursive: true });
    const md = `---
id: ${VALID_PERSON_ID}
type: person
schema_version: 1
display_name: Test Person
visibility: private
created: 2026-05-19T00:00:00.000Z
updated: 2026-05-19T00:00:00.000Z
created_by:
  kind: human
updated_by:
  kind: human
tags: []
attachments: "this should be an array, not a string"
---

`;
    await writeFile(path.join(peopleDir, `${VALID_PERSON_ID}.md`), md, 'utf8');
    seedAttachmentInIndex(ctx, VALID_AT_ID);
    const fakeTx = {
      writeEntity: () => {
        throw new Error('writeEntity should NOT be reached for malformed attachments field');
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
    };
    const payload = {
      target_entity: VALID_PERSON_ID,
      attachment_id: VALID_AT_ID,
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
      attachToEntityOperation.apply(fakeTx as any, payload, ctx),
    ).rejects.toThrow(/non-array.*attachments/i);
  });

  it('preserves the target entity body (does NOT append [[<type>:<id>]])', async () => {
    seedAttachmentInIndex(ctx, VALID_AT_ID);
    const peopleDir = path.join(dataRoot, 'people');
    await mkdir(peopleDir, { recursive: true });
    const md = `---
id: ${VALID_PERSON_ID}
type: person
schema_version: 1
display_name: Test Person
visibility: private
created: 2026-05-19T00:00:00.000Z
updated: 2026-05-19T00:00:00.000Z
created_by:
  kind: human
updated_by:
  kind: human
tags: []
---

# Test Person

Some narrative body content that must NOT be modified by attach_to_entity.
`;
    await writeFile(path.join(peopleDir, `${VALID_PERSON_ID}.md`), md, 'utf8');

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
      target_entity: VALID_PERSON_ID,
      attachment_id: VALID_AT_ID,
      created_by: {
        kind: 'agent' as const,
        model: 'test-model',
        version: '1.0',
        prompt_template_id: 'tpl-1',
      },
      created_at: '2026-05-19T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await attachToEntityOperation.apply(fakeTx as any, payload, ctx);
    const body = captured[0]!.body;
    // No legacy [[attachment:AT-...]] appended.
    expect(body).not.toContain('[[attachment:');
    expect(body).not.toContain(`[[person:${VALID_AT_ID}]]`);
    // Body preserved verbatim (narrative content stays intact).
    expect(body).toContain('Some narrative body content');
  });
});
