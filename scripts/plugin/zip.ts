/**
 * A small ZIP writer on Node built-ins (zlib), so packaging needs no
 * dependency and no system `zip` (Windows has none).
 *
 * - Names always use `/` (claude.ai refuses archives with backslash paths).
 * - Every entry gets the same timestamp (1980-01-01, the format's earliest),
 *   so the same files give the same bytes on the same Node version (its zlib
 *   does the deflating).
 * - Files are deflated; directories are stored as empty `name/` entries.
 *   An executable file keeps its executable bit.
 * - No ZIP64: more than 65,535 entries or 4 GiB is refused with an error
 *   (the upload limits are far lower; skill-zips.ts checks those).
 */
import { crc32, deflateRawSync } from 'node:zlib';

export interface ZipEntry {
  /** Path inside the archive, with `/` separators; a directory ends in `/`. */
  path: string;
  /** File contents; omitted for a directory. */
  data?: Buffer;
  /** True for a file with an executable bit on disk; stored as 0755. */
  executable?: boolean;
}

export class ZipLimitError extends Error {}

const ZIP32_MAX_ENTRIES = 0xffff;
const ZIP32_MAX_BYTES = 0xffffffff;

const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
const UTF8_NAMES = 0x0800;
const MADE_BY_UNIX = (3 << 8) | 20;
const FILE_MODE = 0o100644;
const EXEC_MODE = 0o100755;
const DIR_MODE = 0o040755;

function checkPath(p: string, isDir: boolean): void {
  if (p === '' || p.startsWith('/') || p.includes('\\') || p.split('/').some((s, i, all) => s === '..' || s === '.' || (s === '' && !(isDir && i === all.length - 1)))) {
    throw new Error(`bad path in archive: ${JSON.stringify(p)}`);
  }
  if (isDir !== p.endsWith('/')) throw new Error(`a directory entry ends in /, a file entry doesn't: ${JSON.stringify(p)}`);
}

/** Build a ZIP archive from the entries, in the order given. */
export function createZip(entries: readonly ZipEntry[]): Buffer {
  if (entries.length > ZIP32_MAX_ENTRIES) throw new ZipLimitError(`${entries.length} entries: more than ${ZIP32_MAX_ENTRIES} needs ZIP64, which this writer doesn't support`);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  const seen = new Set<string>();
  let offset = 0;
  for (const entry of entries) {
    const isDir = entry.data === undefined;
    checkPath(entry.path, isDir);
    if (seen.has(entry.path)) throw new Error(`duplicate path in archive: ${entry.path}`);
    seen.add(entry.path);
    const name = Buffer.from(entry.path, 'utf8');
    const raw = entry.data ?? Buffer.alloc(0);
    const method = isDir ? 0 : 8;
    const body = isDir ? raw : deflateRawSync(raw, { level: 9 });
    const crc = isDir ? 0 : crc32(raw);
    if (raw.length > ZIP32_MAX_BYTES || offset + 30 + name.length + body.length > ZIP32_MAX_BYTES) {
      throw new ZipLimitError(`${entry.path}: past 4 GiB needs ZIP64, which this writer doesn't support`);
    }

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_NAMES, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(MADE_BY_UNIX, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_NAMES, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comment
    central.writeUInt16LE(0, 34); // disk
    central.writeUInt16LE(0, 36); // internal attributes
    central.writeUInt32LE((((isDir ? DIR_MODE : entry.executable ? EXEC_MODE : FILE_MODE) << 16) | (isDir ? 0x10 : 0)) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + body.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(seen.size, 8);
  end.writeUInt16LE(seen.size, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}
