import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Story 28.7 — warn when the state or the data folder sits on Unraid's user
 * share (FUSE, `shfs`). SQLite on `/mnt/user` is reported to corrupt
 * databases, and the mover and backups make it worse; a pool path
 * (`/mnt/cache/appdata/...`) is the safe choice (ADR-P5 decision 11).
 *
 * `/proc/self/mountinfo` lines: `id parent major:minor root mount-point options … - fstype source super-options`.
 */

export interface MountEntry {
  mountPoint: string;
  fsType: string;
}

const unescape = (s: string): string => s.replace(/\\([0-7]{3})/g, (_m, oct: string) => String.fromCharCode(Number.parseInt(oct, 8)));

export function parseMountInfo(text: string): MountEntry[] {
  const out: MountEntry[] = [];
  for (const line of text.split('\n')) {
    const sep = line.indexOf(' - ');
    if (sep < 0) continue;
    const left = line.slice(0, sep).split(' ');
    const right = line.slice(sep + 3).split(' ');
    const mountPoint = left[4];
    const fsType = right[0];
    if (mountPoint && fsType) out.push({ mountPoint: unescape(mountPoint), fsType });
  }
  return out;
}

/** The mount that holds `p` (longest mount-point prefix). */
export function mountFor(entries: readonly MountEntry[], p: string): MountEntry | null {
  const abs = path.resolve(p);
  let best: MountEntry | null = null;
  for (const e of entries) {
    const mp = e.mountPoint;
    const inside = abs === mp || abs.startsWith(mp.endsWith('/') ? mp : `${mp}/`) || mp === '/';
    // `>=`: a later mount over the same point wins (mountinfo lists them in order).
    if (inside && (!best || mp.length >= best.mountPoint.length)) best = e;
  }
  return best;
}

/** Folders (by label) that live on a FUSE user share (`fuse.shfs`, or any `fuse*` file system). */
export function fuseFolders(entries: readonly MountEntry[], folders: Record<string, string>): Array<{ label: string; path: string; fsType: string }> {
  const out: Array<{ label: string; path: string; fsType: string }> = [];
  for (const [label, p] of Object.entries(folders)) {
    const m = mountFor(entries, p);
    if (m && /^fuse/.test(m.fsType)) out.push({ label, path: p, fsType: m.fsType });
  }
  return out;
}

/** Read this process's mounts (Linux); empty elsewhere. */
export async function readMounts(): Promise<MountEntry[]> {
  try {
    return parseMountInfo(await readFile('/proc/self/mountinfo', 'utf8'));
  } catch {
    return [];
  }
}
