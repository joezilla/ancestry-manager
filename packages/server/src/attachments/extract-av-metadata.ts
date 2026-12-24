/**
 * Story 14.4 — `extractAvMetadata`: pure async audio/video metadata read
 * via `fluent-ffmpeg.ffprobe()`.
 *
 * Wraps the callback-style `ffprobe(absPath, cb)` API in a Promise +
 * 30s timeout race. Defensive parsing — every output field is optional;
 * malformed or empty ffprobe output produces a `{}` AVMetadata (no throw).
 * Throws only on spawn-level catastrophe (binary missing despite the
 * earlier availability probe, EACCES, etc.). Callers catch + log warn.
 *
 * KNOWN LEAK on timeout (review patches P3/P4 — H2/H3): when the timeout
 * race wins, the spawned `ffprobe` child keeps running. fluent-ffmpeg at
 * v2.1.3 has no public way to kill the spawn without using the
 * FfmpegCommand wrapper. Same class as Story 14.3's unpdf leak. AbortSignal
 * also only rejects the Promise — the child runs to completion.
 *
 * Privacy floor: the function returns the extracted values; logging is the
 * caller's responsibility and MUST avoid emitting the values (only field
 * names populated — see `create_attachment.apply()` for the pattern). The
 * caller is also responsible for sanitizing any thrown error's `.message`
 * which can include the absPath via ffprobe's stderr.
 */

import type { FfprobeData } from 'fluent-ffmpeg';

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
}

const DEFAULT_TIMEOUT_MS = 30_000;

/** Demuxers ffprobe may use: the formats KIND_RULES accepts for audio and video. */
export const FFPROBE_FORMAT_WHITELIST = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,ogg,flac,aac';

/** Story 26.5 review — the safety options for one ffprobe input. */
export function ffprobeOptions(input: string): string[] {
  const remote = /^https:\/\//i.test(input);
  return ['-protocol_whitelist', remote ? 'https,tls,tcp' : 'file', '-format_whitelist', FFPROBE_FORMAT_WHITELIST];
}

export async function extractAvMetadata(
  /** A local file path, or (Story 26.5) an http(s) URL — a signed URL is a bearer link: never log it. */
  absPath: string,
  opts: ExtractAvMetadataOptions = {},
): Promise<AVMetadata> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Review patch P17 — lazy-import fluent-ffmpeg so the pdfjs-style
  // spawn-helper init cost is deferred until the first audio/video upload.
  // Node ESM caches the resolved module, so this is a one-time cost
  // (subsequent calls are sub-microsecond microtask hops).
  const ffmpegModule = await import('fluent-ffmpeg');
  // fluent-ffmpeg's default export is the factory; the `ffprobe` static is
  // accessed via the default export (it's a function with attached props).
  const ffprobe = (ffmpegModule.default as unknown as {
    ffprobe: (
      file: string,
      optionsOrCb: string[] | ((err: Error | null, data: FfprobeData) => void),
      cb?: (err: Error | null, data: FfprobeData) => void,
    ) => void;
  }).ffprobe;

  let timeoutId: NodeJS.Timeout | undefined;
  // Review patch P5 (M2) — track the abort listener so we can detach on
  // normal completion (avoids leaking when caller reuses an AbortController).
  // `{once: true}` auto-detaches if the abort fires, but on success the
  // listener stays attached for the signal's lifetime.
  let abortListener: (() => void) | undefined;
  const data = await new Promise<FfprobeData>((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      if (timeoutId) clearTimeout(timeoutId);
      if (abortListener && opts.signal) {
        opts.signal.removeEventListener('abort', abortListener);
      }
    };
    const settleReject = (err: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const settleResolve = (value: FfprobeData): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    timeoutId = setTimeout(
      // Review patch P18 — spec wording was "30s"; we emit ms for the
      // numeric value (tests assert on ms). Phrase the message so both
      // are obvious.
      () => settleReject(new Error(`ffprobe: timeout after ${timeoutMs}ms (${timeoutMs / 1000}s)`)),
      timeoutMs,
    );
    if (opts.signal) {
      if (opts.signal.aborted) {
        settleReject(new Error('ffprobe: aborted before start'));
        return;
      }
      abortListener = () => settleReject(new Error('ffprobe: aborted by signal'));
      opts.signal.addEventListener('abort', abortListener, { once: true });
    }
    try {
      const done = (err: Error | null, result: FfprobeData): void => {
        if (err) settleReject(err);
        else settleResolve(result);
      };
      // Story 26.5 (+ review) — never let a crafted "media" file make ffprobe
      // reach anything else: a signed URL may only use https (tls, tcp); a
      // local file only `file`; and only real media demuxers (no playlists,
      // concat lists or image sequences that could name other sources).
      ffprobe(absPath, ffprobeOptions(absPath), done);
    } catch (err) {
      settleReject(err instanceof Error ? err : new Error(String(err)));
    }
  });

  return parseFfprobeOutput(data);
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
