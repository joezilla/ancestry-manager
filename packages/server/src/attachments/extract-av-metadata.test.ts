import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFfprobeOutput, type FfprobeData } from './extract-av-metadata.js';

/**
 * Story 14.4 — extractAvMetadata() tests; Story 35.19 — ffprobe runs through
 * `execFile` (no fluent-ffmpeg).
 *
 * Mocks `node:child_process.execFile` so we control what ffprobe "prints".
 * Defensive-parsing tests use `parseFfprobeOutput` directly (no mock).
 */

type ExecCallback = (err: (Error & Record<string, unknown>) | null, stdout: string, stderr: string) => void;
interface ExecCall {
  file: string;
  args: string[];
  options: { timeout?: number; killSignal?: string; signal?: AbortSignal; maxBuffer?: number };
  cb: ExecCallback;
}
let execImpl: ((call: ExecCall) => void) | undefined;
let calls: ExecCall[] = [];

vi.mock('node:child_process', () => ({
  execFile: (file: string, args: string[], options: ExecCall['options'], cb: ExecCallback) => {
    const call = { file, args, options, cb };
    calls.push(call);
    if (execImpl) execImpl(call);
    return {};
  },
}));

async function loadExtract(): Promise<typeof import('./extract-av-metadata.js')> {
  return import('./extract-av-metadata.js');
}

function printJson(data: unknown): (call: ExecCall) => void {
  return (call) => setImmediate(() => call.cb(null, JSON.stringify(data), ''));
}

describe('extractAvMetadata (Story 14.4, Story 35.19)', () => {
  beforeEach(() => {
    execImpl = undefined;
    calls = [];
  });
  afterEach(() => {
    execImpl = undefined;
  });

  it('Story 26.5 review: a signed URL may only use https; a local file only `file`; both only real media demuxers', async () => {
    const { extractAvMetadata, FFPROBE_FORMAT_WHITELIST } = await loadExtract();
    execImpl = printJson({ streams: [], format: { duration: '1' } });
    const url = 'https://r2.example.test/blobs/aa/bb/x?X-Amz-Signature=s';
    await extractAvMetadata(url);
    expect(calls[0]!.args).toEqual([
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams',
      '-protocol_whitelist', 'https,tls,tcp', '-format_whitelist', FFPROBE_FORMAT_WHITELIST,
      '-i', url,
    ]);
    await extractAvMetadata('/tmp/file.mp4');
    expect(calls[1]!.args.slice(6)).toEqual(['-protocol_whitelist', 'file', '-format_whitelist', FFPROBE_FORMAT_WHITELIST, '-i', 'file:/tmp/file.mp4']);
    // A plain-http "link" is treated as a local name: it can never fetch over http.
    await extractAvMetadata('http://169.254.169.254/latest');
    expect(calls[2]!.args[7]).toBe('file');
    expect(calls[2]!.args.at(-1)).toBe('file:http://169.254.169.254/latest');
    expect(FFPROBE_FORMAT_WHITELIST.split(',')).not.toEqual(expect.arrayContaining(['hls', 'concat', 'image2']));
  });

  it('Story 35.19: runs the probed binary, not a PATH lookup; no shell; SIGKILL through its own abort, capped output', async () => {
    const { extractAvMetadata } = await loadExtract();
    execImpl = printJson({ streams: [], format: {} });
    await extractAvMetadata('/fake/a.mp3', { ffprobePath: '/opt/bin/ffprobe', timeoutMs: 1234 });
    expect(calls[0]!.file).toBe('/opt/bin/ffprobe');
    // Review: one deadline only (the wrapper's timer), so a timeout never reports as "killed".
    expect(calls[0]!.options.timeout).toBeUndefined();
    expect(calls[0]!.options.killSignal).toBe('SIGKILL');
    expect(calls[0]!.options.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0]!.options.maxBuffer).toBeGreaterThan(0);
    expect((calls[0]!.options as { shell?: unknown }).shell).toBe(false);
    await extractAvMetadata('/fake/a.mp3');
    expect(calls[1]!.file).toBe('ffprobe');
  });

  it('Story 35.19 review: an input starting with `-` or naming a protocol stays an input name behind `-i file:`', async () => {
    const { extractAvMetadata } = await loadExtract();
    execImpl = printJson({ streams: [], format: {} });
    await extractAvMetadata('-dump_attachment:t');
    await extractAvMetadata('subfile:,,start,0,end,0,,:/etc/passwd');
    expect(calls[0]!.args.slice(-2)).toEqual(['-i', 'file:-dump_attachment:t']);
    expect(calls[0]!.args.filter((a) => a.startsWith('-dump'))).toEqual([]);
    expect(calls[1]!.args.slice(-2)).toEqual(['-i', 'file:subfile:,,start,0,end,0,,:/etc/passwd']);
    expect(calls[1]!.args[7]).toBe('file');
  });

  it('Story 35.19 review: refuses an empty binary path and an empty or NUL input without spawning or echoing it', async () => {
    const { extractAvMetadata } = await loadExtract();
    await expect(extractAvMetadata('/fake/a.mp3', { ffprobePath: '' })).rejects.toThrow(/^ffprobe: invalid binary path$/);
    await expect(extractAvMetadata('')).rejects.toThrow(/^ffprobe: invalid input$/);
    const e = await extractAvMetadata('/secret/na\0me.mp3').catch((x: unknown) => x as Error);
    expect(e.message).toBe('ffprobe: invalid input');
    expect(calls).toHaveLength(0);
  });

  it('Story 35.19 review: output past maxBuffer reports as too large, not as a spawn failure', async () => {
    execImpl = (call) =>
      setImmediate(() =>
        call.cb(Object.assign(new Error('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }), '', ''),
      );
    const { extractAvMetadata } = await loadExtract();
    await expect(extractAvMetadata('/fake/huge.mkv')).rejects.toThrow(/^ffprobe: output too large \(over \d+ bytes\)$/);
  });

  it('Story 35.19 review: ffprobe stderr that names the input is redacted (signed URL and local path)', async () => {
    const url = 'https://r2.example.test/blobs/x?X-Amz-Signature=secret';
    execImpl = (call) =>
      setImmediate(() => call.cb(Object.assign(new Error('Command failed'), { code: 1 }), '', `${call.args.at(-1)}: Invalid data found when processing input`));
    const { extractAvMetadata } = await loadExtract();
    const e1 = await extractAvMetadata(url).catch((x: unknown) => x as Error);
    expect(e1.message).toBe('ffprobe exited with code 1: <input>: Invalid data found when processing input');
    const e2 = await extractAvMetadata('/data/Reppot family/tape.m4a').catch((x: unknown) => x as Error);
    expect(e2.message).toBe('ffprobe exited with code 1: <input>: Invalid data found when processing input');
    expect(e2.message).not.toContain('Reppot');
  });

  it('Story 35.19 review: a synchronous execFile throw never carries its own message (which may quote argv)', async () => {
    execImpl = () => {
      throw Object.assign(new TypeError("The argument 'args[11]' is invalid. Received 'file:/secret/x'"), { code: 'ERR_INVALID_ARG_VALUE' });
    };
    const { extractAvMetadata } = await loadExtract();
    await expect(extractAvMetadata('/secret/x')).rejects.toThrow(/^ffprobe: failed \(ERR_INVALID_ARG_VALUE\)$/);
  });

  it('parses audio metadata (duration, bitrate, codec; no dimensions)', async () => {
    execImpl = printJson({
      format: { duration: '180.5', bit_rate: '192000' },
      streams: [{ codec_type: 'audio', codec_name: 'mp3' }],
    });
    const { extractAvMetadata } = await loadExtract();
    const r = await extractAvMetadata('/fake/song.mp3');
    expect(r).toEqual({ duration_seconds: 180.5, bitrate: 192000, codec: 'mp3' });
    expect(r.width_px).toBeUndefined();
    expect(r.height_px).toBeUndefined();
  });

  it('parses video metadata from ffprobe JSON (audio stream first, video stream preferred)', async () => {
    execImpl = printJson({
      format: { duration: '300.000000', bit_rate: '4500000' },
      streams: [
        { index: 0, codec_type: 'audio', codec_name: 'aac' },
        { index: 1, codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080 },
      ],
    });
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

  it('returns {} when ffprobe prints no or non-JSON output', async () => {
    const { extractAvMetadata } = await loadExtract();
    execImpl = (call) => setImmediate(() => call.cb(null, '', ''));
    await expect(extractAvMetadata('/fake/empty.mp4')).resolves.toEqual({});
    execImpl = (call) => setImmediate(() => call.cb(null, '[STREAM]\ncodec_name=h264', ''));
    await expect(extractAvMetadata('/fake/ini.mp4')).resolves.toEqual({});
    execImpl = (call) => setImmediate(() => call.cb(null, 'null', ''));
    await expect(extractAvMetadata('/fake/null.mp4')).resolves.toEqual({});
  });

  it('throws Error("ffprobe: timeout after Nms") when ffprobe never returns, and aborts the child', async () => {
    execImpl = () => {
      /* never call back */
    };
    const { extractAvMetadata } = await loadExtract();
    await expect(extractAvMetadata('/fake/hang.mp4', { timeoutMs: 50 })).rejects.toThrow(
      /timeout after 50ms/,
    );
    expect(calls[0]!.options.signal?.aborted).toBe(true);
  });

  it('rejects on the caller\'s abort signal and aborts the child; refuses an already-aborted signal', async () => {
    execImpl = () => {
      /* never call back */
    };
    const { extractAvMetadata } = await loadExtract();
    const ac = new AbortController();
    const p = extractAvMetadata('/fake/hang.mp4', { signal: ac.signal, timeoutMs: 5_000 });
    ac.abort();
    await expect(p).rejects.toThrow(/aborted by signal/);
    expect(calls[0]!.options.signal?.aborted).toBe(true);
    await expect(extractAvMetadata('/fake/x.mp4', { signal: ac.signal })).rejects.toThrow(/aborted before start/);
    expect(calls).toHaveLength(1);
  });

  it('a non-zero exit throws with ffprobe\'s stderr but never the command line (no path, no signed URL)', async () => {
    const url = 'https://r2.example.test/blobs/x?X-Amz-Signature=secret';
    execImpl = (call) =>
      setImmediate(() => {
        const err = Object.assign(new Error(`Command failed: ffprobe ${call.args.join(' ')}`), { code: 1 });
        call.cb(err, '', 'Invalid data found when processing input');
      });
    const { extractAvMetadata } = await loadExtract();
    const e = await extractAvMetadata(url).catch((x: unknown) => x as Error);
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe('ffprobe exited with code 1: Invalid data found when processing input');
    expect(e.message).not.toContain('Signature');
    expect(e.message).not.toContain('Command failed');
  });

  it('propagates spawn errors (binary missing, EACCES) without argv', async () => {
    execImpl = (call) =>
      setImmediate(() => call.cb(Object.assign(new Error('spawn /opt/ffprobe ENOENT'), { code: 'ENOENT' }), '', ''));
    const { extractAvMetadata } = await loadExtract();
    await expect(extractAvMetadata('/fake/missing.mp4')).rejects.toThrow(/^ffprobe: spawn failed \(ENOENT\)$/);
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
