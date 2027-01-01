import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractAvMetadata } from './extract-av-metadata.js';

/**
 * Story 35.19 review — `extractAvMetadata` against real child processes (no
 * `node:child_process` mock): a stand-in `ffprobe` shell script checks what
 * really reaches the binary, that the child is killed on timeout and abort,
 * and that output is capped. A last test runs the real ffprobe on a generated
 * clip when ffmpeg and ffprobe are installed (skipped otherwise).
 */

const posix = process.platform !== 'win32';
let dir = '';

function script(name: string, body: string): string {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntilGone(pid: number): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    if (!alive(pid)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !alive(pid);
}

function readPid(file: string): number {
  return Number(readFileSync(file, 'utf8').trim());
}

async function waitForFile(file: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      if (readFileSync(file, 'utf8').trim().length > 0) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe.skipIf(!posix)('extractAvMetadata with a real child process (Story 35.19 review)', () => {
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'am-ffprobe-'));
  });
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('passes every argument unchanged (no shell) with the input behind `-i file:`, and parses the JSON', async () => {
    const argsFile = path.join(dir, 'args.txt');
    const bin = script(
      'ffprobe-echo',
      `for a in "$@"; do printf '%s\\n' "$a"; done > '${argsFile}'
printf '%s' '{"format":{"duration":"2.5","bit_rate":"128000"},"streams":[{"codec_type":"audio","codec_name":"pcm_s16le"}]}'`,
    );
    const odd = '-odd $(touch pwned) name;.wav';
    const r = await extractAvMetadata(odd, { ffprobePath: bin, timeoutMs: 10_000 });
    expect(r).toEqual({ duration_seconds: 2.5, bitrate: 128000, codec: 'pcm_s16le' });
    const args = readFileSync(argsFile, 'utf8').split('\n').filter((l) => l.length > 0);
    expect(args.slice(-2)).toEqual(['-i', `file:${odd}`]);
    expect(args.slice(0, 6)).toEqual(['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams']);
    expect(spawnSync('test', ['-e', path.join(dir, 'pwned')]).status).not.toBe(0);
  });

  it('kills the child on timeout', async () => {
    const pidFile = path.join(dir, 'timeout.pid');
    const bin = script('ffprobe-hang', `echo $$ > '${pidFile}'\nexec sleep 30`);
    const p = extractAvMetadata('/fake/hang.mp4', { ffprobePath: bin, timeoutMs: 300 });
    await expect(p).rejects.toThrow(/^ffprobe: timeout after 300ms/);
    await waitForFile(pidFile);
    expect(await waitUntilGone(readPid(pidFile))).toBe(true);
  });

  it('kills the child on the caller\'s abort', async () => {
    const pidFile = path.join(dir, 'abort.pid');
    const bin = script('ffprobe-hang2', `echo $$ > '${pidFile}'\nexec sleep 30`);
    const ac = new AbortController();
    const p = extractAvMetadata('/fake/hang.mp4', { ffprobePath: bin, timeoutMs: 20_000, signal: ac.signal });
    await waitForFile(pidFile);
    ac.abort();
    await expect(p).rejects.toThrow(/^ffprobe: aborted by signal$/);
    expect(await waitUntilGone(readPid(pidFile))).toBe(true);
  });

  it('a failing probe names neither the path nor the signed URL, even when its stderr echoes the input', async () => {
    const bin = script('ffprobe-fail', `for a; do last=$a; done\necho "$last: Invalid data found when processing input" >&2\nexit 1`);
    const e1 = await extractAvMetadata('/data/Reppot/tape.m4a', { ffprobePath: bin }).catch((x: unknown) => x as Error);
    expect(e1.message).toBe('ffprobe exited with code 1: <input>: Invalid data found when processing input');
    const url = 'https://r2.example.test/b/x?X-Amz-Signature=secret';
    const e2 = await extractAvMetadata(url, { ffprobePath: bin }).catch((x: unknown) => x as Error);
    expect(e2.message).not.toContain('Signature');
    expect(e2.message).not.toContain('r2.example.test');
  });

  it('caps the output: more than 8 MiB is an error, not a memory spike', async () => {
    const bin = script('ffprobe-flood', `head -c 9000000 /dev/zero | tr '\\000' 'a'`);
    await expect(extractAvMetadata('/fake/flood.mkv', { ffprobePath: bin, timeoutMs: 20_000 })).rejects.toThrow(
      /^ffprobe: output too large/,
    );
  });

  const hasFfmpeg =
    spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status === 0 &&
    spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

  it.skipIf(!hasFfmpeg)('reads duration and codec from a real clip with the real ffprobe', async () => {
    const clip = path.join(dir, '-clip.wav');
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-y', `file:${clip}`]);
    expect(made.status).toBe(0);
    const which = spawnSync('which', ['ffprobe'], { encoding: 'utf8' }).stdout.trim();
    const r = await extractAvMetadata(clip, { ffprobePath: which || 'ffprobe', timeoutMs: 20_000 });
    expect(r.codec).toBe('pcm_s16le');
    expect(r.duration_seconds).toBeGreaterThan(0.9);
    expect(r.duration_seconds).toBeLessThan(1.1);
    expect(r.bitrate).toBeGreaterThan(0);
  }, 30_000);
});
