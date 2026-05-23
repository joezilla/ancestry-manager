import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Story 14.4 — probeFfprobeAvailability() tests.
 *
 * Mocks `node:child_process.execFile` to exercise the three result branches
 * without depending on the host having (or lacking) ffprobe.
 */

// vi.mock must be called BEFORE the module-under-test is imported, so
// declare the mock factory at module top-level then dynamic-import the
// utility inside each test.
type ExecFileCallback = (
  err: NodeJS.ErrnoException | null,
  stdout: string,
  stderr: string,
) => void;

let execFileMock: ((
  cmd: string,
  args: readonly string[],
  options: unknown,
  callback: ExecFileCallback,
) => void) | undefined;

vi.mock('node:child_process', () => ({
  execFile: (
    cmd: string,
    args: readonly string[],
    options: unknown,
    callback: ExecFileCallback,
  ) => {
    if (execFileMock) execFileMock(cmd, args, options, callback);
  },
}));

async function loadProbe(): Promise<typeof import('./ffprobe-availability.js')> {
  // Re-import per-test isn't necessary since the mock is stable, but we
  // import here so the module-level vi.mock registers before the import.
  return import('./ffprobe-availability.js');
}

describe('probeFfprobeAvailability (Story 14.4)', () => {
  beforeEach(() => {
    execFileMock = undefined;
  });
  afterEach(() => {
    execFileMock = undefined;
  });

  it('returns available: true with binary_path when which/where succeeds', async () => {
    execFileMock = (_cmd, _args, _opts, cb) => {
      // Defer to next microtask to model real async behavior.
      setImmediate(() => cb(null, '/usr/local/bin/ffprobe\n', ''));
    };
    const { probeFfprobeAvailability } = await loadProbe();
    const r = await probeFfprobeAvailability();
    expect(r).toEqual({ available: true, binary_path: '/usr/local/bin/ffprobe' });
  });

  it('returns not_in_path when which exits non-zero', async () => {
    execFileMock = (_cmd, _args, _opts, cb) => {
      const err = new Error('Command failed: which ffprobe') as NodeJS.ErrnoException;
      // Review patch P14 — Node sets err.code to the exit NUMBER (not
      // string) for non-zero child exits. Test now uses the realistic
      // shape; production code's `typeof exitCode === 'number'` branch
      // is exercised.
      (err as unknown as { code: number }).code = 1;
      setImmediate(() => cb(err, '', 'which: ffprobe: not found\n'));
    };
    const { probeFfprobeAvailability } = await loadProbe();
    const r = await probeFfprobeAvailability();
    expect(r).toEqual({ available: false, reason: 'not_in_path' });
  });

  it('returns probe_timeout when the spawn never settles in time', async () => {
    execFileMock = () => {
      // Never call back — the internal timeout should fire.
    };
    const { probeFfprobeAvailability } = await loadProbe();
    const r = await probeFfprobeAvailability({ timeoutMs: 50 });
    expect(r).toEqual({ available: false, reason: 'probe_timeout' });
  });

  it('takes the first non-empty line of stdout on Windows-style where output', async () => {
    // `where ffprobe` on Windows can return:
    //   C:\Tools\ffmpeg\bin\ffprobe.exe
    //   C:\Other\ffprobe.bat
    execFileMock = (_cmd, _args, _opts, cb) => {
      setImmediate(() =>
        cb(null, 'C:\\Tools\\ffmpeg\\bin\\ffprobe.exe\r\nC:\\Other\\ffprobe.bat\r\n', ''),
      );
    };
    const { probeFfprobeAvailability } = await loadProbe();
    const r = await probeFfprobeAvailability();
    expect(r).toEqual({
      available: true,
      binary_path: 'C:\\Tools\\ffmpeg\\bin\\ffprobe.exe',
    });
  });
});
