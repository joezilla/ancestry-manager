import { describe, expect, it } from 'vitest';
import { fuseFolders, mountFor, parseMountInfo } from './mount-check.js';

/** Story 28.7 — detecting /state or /data on Unraid's FUSE user share. */
const MOUNTINFO = [
  '612 540 0:200 / / rw,relatime master:300 - overlay overlay rw,lowerdir=/x',
  '640 612 0:52 /appdata/ancestry-manager/config /config rw,relatime - btrfs /dev/nvme0n1p1 rw',
  '641 612 0:47 /appdata/ancestry-manager/state /state rw,relatime - fuse.shfs shfs rw,user_id=0',
  '642 612 0:47 /media/ancestry\\040data /data rw,relatime - fuse.shfs shfs rw,user_id=0',
  '643 612 0:60 / /blobs rw,relatime - xfs /dev/md1 rw',
].join('\n');

describe('mount check', () => {
  const entries = parseMountInfo(MOUNTINFO);
  it('parses mount points and file-system types', () => {
    expect(entries).toContainEqual({ mountPoint: '/state', fsType: 'fuse.shfs' });
    expect(mountFor(entries, '/data/x')?.fsType).toBe('fuse.shfs');
    expect(mountFor(entries, '/app')?.fsType).toBe('overlay');
    expect(mountFor(entries, '/stateful')?.mountPoint).toBe('/'); // a prefix of the name is not inside
  });
  it('flags only folders on a FUSE share', () => {
    expect(fuseFolders(entries, { state: '/state', data: '/data', config: '/config', blobs: '/blobs' }).map((f) => f.label)).toEqual(['state', 'data']);
    expect(fuseFolders(parseMountInfo(''), { state: '/state' })).toEqual([]);
  });
});
