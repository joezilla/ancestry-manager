import { describe, expect, it } from 'vitest';
import { walkDataTransferItems } from './folder-walk';

/**
 * Story 6.1 — folder-walk helper tests. Uses hand-rolled mocks of the
 * webkitGetAsEntry API rather than relying on jsdom (which doesn't
 * implement it).
 */

interface MockEntry {
  name: string;
  isFile?: boolean;
  isDirectory?: boolean;
  contents?: MockEntry[]; // for directories
  fileBytes?: Uint8Array;
}

function makeFileEntry(e: MockEntry) {
  return {
    isFile: true,
    isDirectory: false,
    name: e.name,
    file: (cb: (f: File) => void) => {
      const blob = new Blob([(e.fileBytes ?? new Uint8Array([0]))]);
      cb(new File([blob], e.name, { type: 'image/png' }));
    },
  };
}

function makeDirectoryEntry(e: MockEntry, batchSize: number = Infinity) {
  // Chromium's readEntries returns ~100 children at a time. To exercise the
  // loop-until-empty branch in folder-walk.ts, pass a finite `batchSize`
  // (e.g. 2) and supply more than that many children. We slice the contents
  // and yield empty after exhausting.
  const all = (e.contents ?? []).map((c) =>
    c.isFile ? makeFileEntry(c) : makeDirectoryEntry(c, batchSize),
  );
  let pos = 0;
  return {
    isFile: false,
    isDirectory: true,
    name: e.name,
    createReader: () => ({
      readEntries: (cb: (entries: unknown[]) => void) => {
        const slice = all.slice(pos, pos + batchSize);
        pos += slice.length;
        cb(slice);
      },
    }),
  };
}

function makeDataTransferItem(entry: MockEntry, batchSize?: number): DataTransferItem {
  const root = entry.isFile
    ? makeFileEntry(entry)
    : makeDirectoryEntry(entry, batchSize);
  return {
    kind: 'file',
    type: '',
    getAsFile: () => null,
    getAsString: () => {},
    webkitGetAsEntry: () => root,
  } as unknown as DataTransferItem;
}

function makeList(items: DataTransferItem[]): DataTransferItemList {
  // Minimal mock — implements indexed access + length without using a
  // real Array (whose `length` is non-configurable in strict mode).
  const list: Record<string | number, unknown> = { length: items.length };
  for (let i = 0; i < items.length; i += 1) list[i] = items[i];
  return list as unknown as DataTransferItemList;
}

describe('walkDataTransferItems (Story 6.1)', () => {
  it('returns the single file when a flat file is dropped', async () => {
    const items = makeList([
      makeDataTransferItem({ name: 'photo.png', isFile: true }),
    ]);
    const files = await walkDataTransferItems(items);
    expect(files.length).toBe(1);
    expect(files[0]?.name).toBe('photo.png');
  });

  it('recurses into a folder and returns every leaf file', async () => {
    const items = makeList([
      makeDataTransferItem({
        name: 'trip-2026',
        isDirectory: true,
        contents: [
          { name: 'a.png', isFile: true },
          {
            name: 'cologne',
            isDirectory: true,
            contents: [
              { name: 'b.png', isFile: true },
              { name: 'c.png', isFile: true },
            ],
          },
        ],
      }),
    ]);
    const files = await walkDataTransferItems(items);
    expect(files.map((f) => f.name).sort()).toEqual(['a.png', 'b.png', 'c.png']);
  });

  it('skips hidden files and noisy folder names', async () => {
    const items = makeList([
      makeDataTransferItem({
        name: 'trip-2026',
        isDirectory: true,
        contents: [
          { name: 'a.png', isFile: true },
          { name: '.DS_Store', isFile: true },
          { name: '.git', isDirectory: true, contents: [{ name: 'HEAD', isFile: true }] },
          {
            name: '__MACOSX',
            isDirectory: true,
            contents: [{ name: '._a.png', isFile: true }],
          },
        ],
      }),
    ]);
    const files = await walkDataTransferItems(items);
    expect(files.map((f) => f.name)).toEqual(['a.png']);
  });

  it('P14 review patch: handles multi-batch readEntries (loop-until-empty)', async () => {
    // Simulate Chromium's batched API: directory has 5 files, reader
    // yields 2 per readEntries() call. The walk must loop 3 times (2 + 2 +
    // 1 then empty) to collect all 5.
    const items = makeList([
      makeDataTransferItem(
        {
          name: 'big-folder',
          isDirectory: true,
          contents: [
            { name: 'a.png', isFile: true },
            { name: 'b.png', isFile: true },
            { name: 'c.png', isFile: true },
            { name: 'd.png', isFile: true },
            { name: 'e.png', isFile: true },
          ],
        },
        /* batchSize */ 2,
      ),
    ]);
    const files = await walkDataTransferItems(items);
    expect(files.map((f) => f.name).sort()).toEqual(['a.png', 'b.png', 'c.png', 'd.png', 'e.png']);
  });

  it('falls back to getAsFile when webkitGetAsEntry is unavailable', async () => {
    const fallbackFile = new File([new Blob([new Uint8Array([1])])], 'fallback.png', {
      type: 'image/png',
    });
    const item = {
      kind: 'file',
      type: 'image/png',
      getAsFile: () => fallbackFile,
      getAsString: () => {},
      // no webkitGetAsEntry
    } as unknown as DataTransferItem;
    const items = makeList([item]);
    const files = await walkDataTransferItems(items);
    expect(files.length).toBe(1);
    expect(files[0]?.name).toBe('fallback.png');
  });
});
