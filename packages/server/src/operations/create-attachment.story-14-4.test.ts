/**
 * Story 14.4 — create_attachment.apply()'s ffprobe-gated audio/video metadata
 * branch tests.
 *
 * Kept in a SEPARATE file from create-attachment.test.ts so the
 * `vi.mock('../attachments/extract-av-metadata.js', ...)` is scoped to its
 * own Vitest worker. Co-locating in create-attachment.test.ts leaked the
 * mocked module into every other server route/operation test that
 * transitively imports anything from `../attachments/`.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

const VALID_AT_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA5T';

vi.mock('../attachments/extract-av-metadata.js', async () => {
  const actual = await vi.importActual<typeof import('../attachments/extract-av-metadata.js')>(
    '../attachments/extract-av-metadata.js',
  );
  return {
    ...actual,
    extractAvMetadata: vi.fn(),
  };
});

import { extractAvMetadata } from '../attachments/extract-av-metadata.js';

describe('create_attachment.apply — Story 14.4 ffprobe-gated metadata', () => {
  let dataRoot: string;
  let ctx: ServerContext;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-create-attachment-14-4-'));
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
    vi.mocked(extractAvMetadata).mockReset();
  });

  afterEach(async () => {
    ctx.index.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  function fakeTx(captured: Array<{ frontmatter: Record<string, unknown>; body: string }>) {
    return {
      writeEntity: (_t: string, f: { frontmatter: Record<string, unknown>; body: string }) => {
        captured.push(f);
      },
      deleteEntity: () => {},
      writeFile: () => {},
      upsertStagedWrite: () => {},
      deleteStagedWrite: () => {},
      upsertAttachmentText: () => {},
      deleteAttachmentText: () => {},
    };
  }

  it('audio kind + ffprobe-available → entity has codec/bitrate/duration populated', async () => {
    const body = Buffer.from('synthetic audio bytes');
    const relPath = 'attachments/audio/01HX2YZ3AB04-song.mp3';
    const abs = path.join(dataRoot, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, body);
    const sha = createHash('sha256').update(body).digest('hex');

    ctx.ffprobeStatus = { available: true, binary_path: '/fake/ffprobe' };
    // Review patch P7/P19 — simulate the cover-art-pollution case: MP3 with
    // embedded JPEG cover art exposes a video stream with real dimensions.
    // The audio-kind filter in create_attachment.apply() should drop them.
    vi.mocked(extractAvMetadata).mockResolvedValueOnce({
      duration_seconds: 180.5,
      codec: 'mp3',
      bitrate: 192000,
      width_px: 600,
      height_px: 600,
    });

    const captured: Array<{ frontmatter: Record<string, unknown>; body: string }> = [];
    const payload = {
      attachment_id: VALID_AT_ID,
      kind: 'audio' as const,
      mime: 'audio/mpeg',
      local_path: relPath,
      sha256: sha,
      size_bytes: body.length,
      created_by: { kind: 'agent' as const, model: 'm', version: '1', prompt_template_id: 't' },
      created_at: '2026-05-22T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await createAttachmentOperation.apply(fakeTx(captured) as any, payload, ctx);

    expect(vi.mocked(extractAvMetadata)).toHaveBeenCalledTimes(1);
    // Story 35.19: the binary the startup probe found is the one run.
    expect(vi.mocked(extractAvMetadata).mock.calls[0]![1]).toMatchObject({ ffprobePath: '/fake/ffprobe' });
    expect(captured).toHaveLength(1);
    const fm = captured[0]!.frontmatter;
    expect(fm['duration_seconds']).toBe(180.5);
    expect(fm['codec']).toBe('mp3');
    expect(fm['bitrate']).toBe(192000);
    // Review patch P7 (M4) — cover-art protection. Even though ffprobe
    // returned width/height (cover-art is a video stream), the audio-kind
    // filter dropped them.
    expect('width_px' in fm).toBe(false);
    expect('height_px' in fm).toBe(false);
    expect(ctx.validator.validate('attachment', fm).ok).toBe(true);
  });

  it('audio kind + ffprobe-absent → entity has NO av-metadata fields; ffprobe never invoked', async () => {
    const body = Buffer.from('synthetic audio bytes');
    const relPath = 'attachments/audio/01HX2YZ3AB04-song.mp3';
    const abs = path.join(dataRoot, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, body);
    const sha = createHash('sha256').update(body).digest('hex');

    ctx.ffprobeStatus = { available: false, reason: 'not_in_path' };

    const captured: Array<{ frontmatter: Record<string, unknown>; body: string }> = [];
    const payload = {
      attachment_id: VALID_AT_ID,
      kind: 'audio' as const,
      mime: 'audio/mpeg',
      local_path: relPath,
      sha256: sha,
      size_bytes: body.length,
      created_by: { kind: 'agent' as const, model: 'm', version: '1', prompt_template_id: 't' },
      created_at: '2026-05-22T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await createAttachmentOperation.apply(fakeTx(captured) as any, payload, ctx);

    expect(vi.mocked(extractAvMetadata)).not.toHaveBeenCalled();
    expect(captured).toHaveLength(1);
    const fm = captured[0]!.frontmatter;
    expect('duration_seconds' in fm).toBe(false);
    expect('codec' in fm).toBe(false);
    expect('bitrate' in fm).toBe(false);
    expect('width_px' in fm).toBe(false);
    expect('height_px' in fm).toBe(false);
    expect(ctx.validator.validate('attachment', fm).ok).toBe(true);
  });

  it('video kind + ffprobe-available + ffprobe throws → entity has no av fields; upload still succeeds', async () => {
    const body = Buffer.from('synthetic video bytes');
    const relPath = 'attachments/video/01HX2YZ3AB04-clip.mp4';
    const abs = path.join(dataRoot, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, body);
    const sha = createHash('sha256').update(body).digest('hex');

    ctx.ffprobeStatus = { available: true, binary_path: '/fake/ffprobe' };
    vi.mocked(extractAvMetadata).mockRejectedValueOnce(new Error('ffprobe: unreadable file'));

    const captured: Array<{ frontmatter: Record<string, unknown>; body: string }> = [];
    const payload = {
      attachment_id: VALID_AT_ID,
      kind: 'video' as const,
      mime: 'video/mp4',
      local_path: relPath,
      sha256: sha,
      size_bytes: body.length,
      created_by: { kind: 'agent' as const, model: 'm', version: '1', prompt_template_id: 't' },
      created_at: '2026-05-22T12:00:00.000Z',
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await createAttachmentOperation.apply(fakeTx(captured) as any, payload, ctx);

    expect(vi.mocked(extractAvMetadata)).toHaveBeenCalledTimes(1);
    expect(captured).toHaveLength(1);
    const fm = captured[0]!.frontmatter;
    expect('codec' in fm).toBe(false);
    expect('bitrate' in fm).toBe(false);
    expect('duration_seconds' in fm).toBe(false);
    expect(ctx.validator.validate('attachment', fm).ok).toBe(true);
  });
});
