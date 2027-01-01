/**
 * Story 14.4 — `extractAvMetadata`: pure async audio/video metadata read
 * by running `ffprobe` with JSON output.
 *
 * Story 35.19 — runs the probed binary directly with `execFile` (no shell;
 * the deprecated `fluent-ffmpeg` wrapper is gone). The input goes behind `-i`
 * (a local name as `file:<path>`), so it can never read as an option or pick
 * a protocol. Output is capped (`maxBuffer`), and the child is killed
 * (SIGKILL) on timeout or abort, which closes the old "KNOWN LEAK" where a
 * timed-out ffprobe kept running.
 *
 * Defensive parsing — every output field is optional; malformed, empty or
 * non-JSON ffprobe output produces a `{}` AVMetadata (no throw). Throws only
 * on spawn-level catastrophe (binary missing despite the earlier
 * availability probe, EACCES, non-zero exit, timeout, abort). Callers catch
 * and log warn.
 *
 * Privacy floor: the function returns the extracted values; logging is the
 * caller's responsibility and MUST avoid emitting the values (only field
 * names populated — see `create_attachment.apply()` for the pattern). Thrown
 * messages never include the command line (so never the path or signed URL
 * argument), and the input is cut out of ffprobe's stderr; the caller still
 * sanitises every message before logging it.
 */

import { execFile } from 'node:child_process';

/** The subset of ffprobe's `-print_format json -show_format -show_streams` output we read. */
export interface FfprobeData {
  format?: { duration?: string | number; bit_rate?: string | number; [key: string]: unknown };
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    [key: string]: unknown;
  }>;
}

export interface AVMetadata {
  /** ffprobe format.duration (seconds). */
  duration_seconds?: number;
  /** ffprobe streams[0].codec_name (e.g., 'mp3', 'h264'). */
  codec?: string;
  /** ffprobe format.bit_rate in BITS PER SECOND (not kbps). */
  bitrate?: number;
  /** ffprobe streams[0].width — video only. Filtered out for audio-only files. */
  width_px?: number;
  /** ffprobe streams[0].height — video only. */
  height_px?: number;
}

export interface ExtractAvMetadataOptions {
  /** Defaults to 30 seconds. */
  timeoutMs?: number;
  /** Optional abort signal — caller-initiated cancellation. */
  signal?: AbortSignal;
  /**
   * The ffprobe binary to run: the path the startup probe found
   * (`ctx.ffprobeStatus.binary_path`), so the binary run is the one probed and
   * PATH is never searched again at run time. Defaults to `ffprobe`; an empty
   * string is refused (no silent PATH lookup).
   */
  ffprobePath?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;
/** ffprobe's JSON for one media file is a few KB; cap it well above that. */
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
/** Keep at most this much of ffprobe's stderr in a thrown message. */
const MAX_STDERR_CHARS = 500;

/** Demuxers ffprobe may use: the formats KIND_RULES accepts for audio and video. */
export const FFPROBE_FORMAT_WHITELIST = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,ogg,flac,aac';

/** Story 26.5 review — the safety options for one ffprobe input. */
export function ffprobeOptions(input: string): string[] {
  return ['-protocol_whitelist', isRemote(input) ? 'https,tls,tcp' : 'file', '-format_whitelist', FFPROBE_FORMAT_WHITELIST];
}

/** https URLs go to ffprobe as they are; anything else is a local file. */
function isRemote(input: string): boolean {
  return /^https:\/\//i.test(input);
}

/**
 * Story 35.19 review — the input exactly as ffprobe receives it. A local name
 * gets an explicit `file:` protocol, so a name starting with `-` can't read as
 * an option and a name with a `:` (`subfile:…`, `data:…`) can't pick another
 * protocol. A signed https URL is passed unchanged.
 */
export function ffprobeInput(input: string): string {
  return isRemote(input) ? input : `file:${input}`;
}

/**
 * Story 35.19 — the full ffprobe argument list for one input. The input comes
 * last, behind `-i`, so ffprobe always takes it as the input name, never as an
 * option.
 */
export function ffprobeArgs(input: string): string[] {
  return [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams',
    ...ffprobeOptions(input),
    '-i', ffprobeInput(input),
  ];
}

export async function extractAvMetadata(
  /** A local file path, or (Story 26.5) an http(s) URL — a signed URL is a bearer link: never log it. */
  absPath: string,
  opts: ExtractAvMetadataOptions = {},
): Promise<AVMetadata> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // Story 35.19 review — fail closed: an empty binary path never falls back to
  // a PATH lookup, and a bad input never reaches execFile (whose own argument
  // errors would quote the value, i.e. the path or signed URL).
  const binary = opts.ffprobePath ?? 'ffprobe';
  if (binary.trim() === '' || binary.includes('\0')) throw new Error('ffprobe: invalid binary path');
  if (typeof absPath !== 'string' || absPath.length === 0 || absPath.includes('\0')) {
    throw new Error('ffprobe: invalid input');
  }

  if (opts.signal?.aborted) throw new Error('ffprobe: aborted before start');

  const redact = (text: string): string => redactInput(text, absPath);

  const stdout = await new Promise<string>((resolve, reject) => {
    let settled = false;
    // Review patch P5 (M2) — detach the abort listener on completion (avoids
    // leaking when the caller reuses an AbortController).
    let abortListener: (() => void) | undefined;
    const controller = new AbortController();
    const finish = (err: Error | null, value?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      if (abortListener && opts.signal) opts.signal.removeEventListener('abort', abortListener);
      if (err) {
        // Kill the child (SIGKILL; a no-op when it already exited).
        controller.abort();
        reject(err);
      } else {
        resolve(value ?? '');
      }
    };
    // Review patch P18 — the message gives ms (tests assert on it) and seconds.
    // Declared after `finish`, which only runs once this timer exists.
    // Story 35.19 review — this timer is the only deadline (execFile gets no
    // `timeout` of its own), so a timeout always reports as one.
    const timeoutId = setTimeout(
      () => finish(new Error(`ffprobe: timeout after ${timeoutMs}ms (${timeoutMs / 1000}s)`)),
      timeoutMs,
    );
    if (opts.signal) {
      abortListener = () => finish(new Error('ffprobe: aborted by signal'));
      opts.signal.addEventListener('abort', abortListener, { once: true });
    }
    try {
      // Story 26.5 (+ review) — never let a crafted "media" file make ffprobe
      // reach anything else: a signed URL may only use https (tls, tcp); a
      // local file only `file`; and only real media demuxers (no playlists,
      // concat lists or image sequences that could name other sources).
      // No shell: execFile passes each argument as it is.
      execFile(
        binary,
        ffprobeArgs(absPath),
        {
          encoding: 'utf8',
          killSignal: 'SIGKILL',
          maxBuffer: MAX_OUTPUT_BYTES,
          windowsHide: true,
          shell: false,
          signal: controller.signal,
        },
        (err, out, errOut) => {
          if (err) finish(ffprobeError(err, redact(String(errOut ?? ''))));
          else finish(null, String(out ?? ''));
        },
      );
    } catch (err) {
      // A synchronous throw (bad argument): never its message, which may quote argv.
      finish(ffprobeError(err instanceof Error ? err : new Error(String(err)), ''));
    }
  });

  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return {};
  }
  return parseFfprobeOutput(data as FfprobeData);
}

/**
 * Story 35.19 review — ffprobe's stderr usually starts with the input name
 * (`<input>: Invalid data found…`). Replace the input (as given and as passed
 * to ffprobe) and any URL, so a thrown message carries neither the path nor a
 * signed URL. The caller still sanitises it before logging.
 */
function redactInput(text: string, input: string): string {
  let out = text;
  for (const needle of [ffprobeInput(input), input]) {
    if (needle.length > 0) out = out.split(needle).join('<input>');
  }
  return out.replace(/\b(?:https?|file):\S+/gi, '<input>');
}

/**
 * A thrown error without the command line: Node's `Command failed: <argv>`
 * message would carry the input path or signed URL.
 */
function ffprobeError(err: Error, stderr: string): Error {
  const e = err as NodeJS.ErrnoException & { code?: unknown; killed?: boolean; signal?: unknown };
  const detail = stderr.trim().slice(0, MAX_STDERR_CHARS);
  let head: string;
  if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') head = `ffprobe: output too large (over ${MAX_OUTPUT_BYTES} bytes)`;
  else if (e.code === 'ABORT_ERR' || e.name === 'AbortError') head = 'ffprobe: aborted';
  else if (typeof e.code === 'string' && e.code.startsWith('ERR_')) head = `ffprobe: failed (${e.code})`;
  else if (typeof e.code === 'string') head = `ffprobe: spawn failed (${e.code})`;
  else if (typeof e.code === 'number') head = `ffprobe exited with code ${e.code}`;
  else if (e.killed || typeof e.signal === 'string') head = `ffprobe: killed${typeof e.signal === 'string' ? ` (${e.signal})` : ''}`;
  else head = 'ffprobe: failed';
  return new Error(detail.length > 0 ? `${head}: ${detail}` : head);
}

/**
 * Defensive parsing: every input field can be missing, malformed, or in an
 * unexpected type. We return only fields that pass validation.
 *
 * Exported for direct unit testing without spawning ffprobe.
 */
export function parseFfprobeOutput(data: FfprobeData | null | undefined): AVMetadata {
  const out: AVMetadata = {};
  if (!data || typeof data !== 'object') return out;

  // format.duration — string in ffprobe output ('180.5'); also tolerate
  // number (some versions emit it as such).
  const rawDuration: unknown = data.format?.duration;
  const duration =
    typeof rawDuration === 'string' ? parseFloat(rawDuration) :
    typeof rawDuration === 'number' ? rawDuration : NaN;
  // Review patch P13 — strict >0 (zero-second duration is garbage).
  if (Number.isFinite(duration) && duration > 0) {
    out.duration_seconds = duration;
  }

  // format.bit_rate — string; review patch P16 uses parseFloat to handle
  // scientific-notation values (`'1e10'`) that parseInt silently truncates
  // to 1. Then Math.trunc to integer.
  const rawBitrate: unknown = data.format?.bit_rate;
  const bitrate =
    typeof rawBitrate === 'string' ? parseFloat(rawBitrate) :
    typeof rawBitrate === 'number' ? rawBitrate : NaN;
  // Review patch P6 — strict >0 (zero bps is meaningless; rendering "0 kbps"
  // is worse than rendering nothing).
  if (Number.isFinite(bitrate) && bitrate > 0) {
    out.bitrate = Math.trunc(bitrate);
  }

  // Review patch P9 (M8) — prefer the FIRST video stream when present.
  // Re-muxed video files can have `[audio, video]` stream order; taking
  // streams[0] blindly would give the audio codec_name as the video
  // entity's `codec`. Falls back to streams[0] for audio-only files.
  const streams = Array.isArray(data.streams) ? data.streams : [];
  const videoStream = streams.find(
    (s) =>
      s &&
      typeof s === 'object' &&
      (s as { codec_type?: unknown }).codec_type === 'video',
  );
  const primaryStream = videoStream ?? streams[0];
  if (primaryStream && typeof primaryStream === 'object') {
    const codec = (primaryStream as { codec_name?: unknown }).codec_name;
    if (typeof codec === 'string' && codec.length > 0) {
      out.codec = codec;
    }
    // Review patch P8 (M7) — Math.trunc-then-check, not check-then-trunc,
    // so a fractional value in (0,1) trunc'd to 0 doesn't sneak through.
    const width = (primaryStream as { width?: unknown }).width;
    if (typeof width === 'number' && Number.isFinite(width)) {
      const truncated = Math.trunc(width);
      if (truncated >= 1) out.width_px = truncated;
    }
    const height = (primaryStream as { height?: unknown }).height;
    if (typeof height === 'number' && Number.isFinite(height)) {
      const truncated = Math.trunc(height);
      if (truncated >= 1) out.height_px = truncated;
    }
  }

  return out;
}
