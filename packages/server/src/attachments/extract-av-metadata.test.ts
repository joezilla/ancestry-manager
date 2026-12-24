import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FfprobeData } from 'fluent-ffmpeg';
import { parseFfprobeOutput } from './extract-av-metadata.js';

/**
 * Story 14.4 — extractAvMetadata() tests.
 *
 * Mocks `fluent-ffmpeg` so we control what `ffprobe()` callbacks emit.
 * Defensive-parsing tests use `parseFfprobeOutput` directly (no mock).
 */

type FfprobeCallback = (err: Error | null, data: FfprobeData | null) => void;
let ffprobeMock: ((file: string, cb: FfprobeCallback) => void) | undefined;
let lastOptions: string[] | undefined;

vi.mock('fluent-ffmpeg', () => ({
  default: {
    ffprobe: (file: string, optionsOrCb: string[] | FfprobeCallback, maybeCb?: FfprobeCallback) => {
      lastOptions = Array.isArray(optionsOrCb) ? optionsOrCb : undefined;
      const cb = (Array.isArray(optionsOrCb) ? maybeCb : optionsOrCb)!;
      if (ffprobeMock) ffprobeMock(file, cb);
    },
  },
}));

async function loadExtract(): Promise<typeof import('./extract-av-metadata.js')> {
  return import('./extract-av-metadata.js');
}

describe('extractAvMetadata (Story 14.4)', () => {
  beforeEach(() => {
    ffprobeMock = undefined;
  });
  afterEach(() => {
    ffprobeMock = undefined;
  });

  it('Story 26.5 review: a signed URL may only use https; a local file only `file`; both only real media demuxers', async () => {
    const { extractAvMetadata, FFPROBE_FORMAT_WHITELIST } = await loadExtract();
    ffprobeMock = (_f, cb) => cb(null, { streams: [], format: { duration: 1 } } as unknown as FfprobeData);
    await extractAvMetadata('https://r2.example.test/blobs/aa/bb/x?X-Amz-Signature=s');
    expect(lastOptions).toEqual(['-protocol_whitelist', 'https,tls,tcp', '-format_whitelist', FFPROBE_FORMAT_WHITELIST]);
    await extractAvMetadata('/tmp/file.mp4');
    expect(lastOptions).toEqual(['-protocol_whitelist', 'file', '-format_whitelist', FFPROBE_FORMAT_WHITELIST]);
    // A plain-http "link" is treated as a local name: it can never fetch over http.
    await extractAvMetadata('http://169.254.169.254/latest');
    expect(lastOptions?.[1]).toBe('file');
    expect(FFPROBE_FORMAT_WHITELIST.split(',')).not.toEqual(expect.arrayContaining(['hls', 'concat', 'image2']));
  });

  it('parses audio metadata (duration, bitrate, codec; no dimensions)', async () => {
    ffprobeMock = (_file, cb) => {
      setImmediate(() =>
        cb(null, {
          format: { duration: '180.5', bit_rate: '192000' },
          streams: [{ codec_name: 'mp3', width: 0, height: 0 }],
        } as unknown as FfprobeData),
      );
    };
    const { extractAvMetadata } = await loadExtract();
    const r = await extractAvMetadata('/fake/song.mp3');
    expect(r).toEqual({ duration_seconds: 180.5, bitrate: 192000, codec: 'mp3' });
    expect(r.width_px).toBeUndefined();
    expect(r.height_px).toBeUndefined();
  });

  it('parses video metadata (duration, bitrate, codec, dimensions)', async () => {
    ffprobeMock = (_file, cb) => {
      setImmediate(() =>
        cb(null, {
          format: { duration: '300.0', bit_rate: '4500000' },
          streams: [{ codec_name: 'h264', width: 1920, height: 1080 }],
        } as unknown as FfprobeData),
      );
    };
    const { extractAvMetadata } = await loadExtract();
    const r = await extractAvMetadata('/fake/clip.mp4');
    expect(r).toEqual({
      duration_seconds: 300,
      bitrate: 4500000,
      codec: 'h264',
      width_px: 1920,
      height_px: 1080,
    });
  });

  it('throws Error("ffprobe: timeout after Nms") when ffprobe never calls back', async () => {
    ffprobeMock = () => {
      /* never call back */
    };
    const { extractAvMetadata } = await loadExtract();
    await expect(extractAvMetadata('/fake/hang.mp4', { timeoutMs: 50 })).rejects.toThrow(
      /timeout after 50ms/,
    );
  });

  it('propagates ffprobe spawn errors (file unreadable, binary missing, etc.)', async () => {
    ffprobeMock = (_file, cb) => {
      setImmediate(() => cb(new Error('ffprobe: Cannot find file'), null));
    };
    const { extractAvMetadata } = await loadExtract();
    await expect(extractAvMetadata('/fake/missing.mp4')).rejects.toThrow(/Cannot find file/);
  });

  it('returns {} on malformed ffprobe output (no throw)', () => {
    const r1 = parseFfprobeOutput(null);
    expect(r1).toEqual({});

    const r2 = parseFfprobeOutput({
      format: { duration: 'NaN', bit_rate: '' },
      streams: [],
    } as unknown as FfprobeData);
    expect(r2).toEqual({});

    // Half-populated: only duration valid; bitrate is junk; no streams.
    const r3 = parseFfprobeOutput({
      format: { duration: '42', bit_rate: 'invalid' },
    } as unknown as FfprobeData);
    expect(r3).toEqual({ duration_seconds: 42 });

    // Width 0 / height 0 (audio file with degenerate stream) → no dims.
    const r4 = parseFfprobeOutput({
      format: { duration: '10' },
      streams: [{ codec_name: 'mp3', width: 0, height: 0 }],
    } as unknown as FfprobeData);
    expect(r4).toEqual({ duration_seconds: 10, codec: 'mp3' });
  });
});
