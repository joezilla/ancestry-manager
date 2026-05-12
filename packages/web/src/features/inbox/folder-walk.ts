/**
 * Story 6.1 — Walk a `DataTransferItem` (file or folder) and return every
 * regular file underneath as a `File`.
 *
 * Folder drops are read via the WebKit-prefixed `webkitGetAsEntry` API
 * (standard across Chromium/WebKit; supported by Firefox 50+). Single-file
 * drops short-circuit to the synchronous `getAsFile()` accessor.
 *
 * Defensive skips:
 *   - Hidden files (basename starts with `.`).
 *   - Conventionally noisy folders: `__MACOSX`, `.git`, `node_modules`,
 *     `.DS_Store`.
 *
 * `readEntries` returns a batch of ~100 children at a time on Chromium; we
 * loop until the batch is empty.
 *
 * Unsupported in older Firefox (<50) and headless test environments without
 * a `DataTransferItem` polyfill — the caller should feature-detect and fall
 * back to plain file-list reading.
 */

const SKIP_BASENAMES = new Set(['__MACOSX', '.git', 'node_modules', '.DS_Store']);

interface FileSystemEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}
interface FileSystemFileEntry extends FileSystemEntry {
  isFile: true;
  file(success: (f: File) => void, error?: (e: unknown) => void): void;
}
interface FileSystemDirectoryEntry extends FileSystemEntry {
  isDirectory: true;
  createReader(): FileSystemDirectoryReader;
}
interface FileSystemDirectoryReader {
  readEntries(success: (entries: FileSystemEntry[]) => void, error?: (e: unknown) => void): void;
}

function entryToFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

function readBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    reader.readEntries(resolve, reject);
  });
}

async function walkEntry(entry: FileSystemEntry, into: File[]): Promise<void> {
  if (SKIP_BASENAMES.has(entry.name) || entry.name.startsWith('.')) return;

  if (entry.isFile) {
    // P5 review patch: a single unreadable file (moved/deleted mid-walk,
    // permission denied) must not abort the entire walk. Swallow per-file
    // and keep going.
    try {
      const f = await entryToFile(entry as FileSystemFileEntry);
      into.push(f);
    } catch {
      // skip — leaf file unreadable
    }
    return;
  }

  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // readEntries returns a batch of children at a time. Loop until empty.
    // P5 review patch: a single subfolder's read failure (e.g. permission
    // denied) must not lose the rest of the tree. Catch the batch error and
    // treat the subfolder as empty.
    for (;;) {
      let batch: FileSystemEntry[];
      try {
        batch = await readBatch(reader);
      } catch {
        break;
      }
      if (batch.length === 0) break;
      for (const child of batch) {
        await walkEntry(child, into);
      }
    }
  }
}

type DataTransferItemWithWebkit = DataTransferItem & {
  webkitGetAsEntry?: () => FileSystemEntry | null;
};

/**
 * Convert a `DataTransferItemList` (from a `drop` event) into a flat list of
 * `File` objects, recursing into any dropped folders. Feature-detects
 * `webkitGetAsEntry`; falls back to `getAsFile()` per item when absent.
 */
export async function walkDataTransferItems(items: DataTransferItemList): Promise<File[]> {
  const out: File[] = [];
  // Capture refs first — DataTransferItemList is sometimes neutered after the
  // synchronous `drop` handler returns, so we walk all entries up front.
  const entries: Array<FileSystemEntry | null> = [];
  const fallbackFiles: File[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i] as DataTransferItemWithWebkit | undefined;
    if (!item || item.kind !== 'file') continue;
    if (typeof item.webkitGetAsEntry === 'function') {
      entries.push(item.webkitGetAsEntry());
    } else {
      const f = item.getAsFile();
      if (f) fallbackFiles.push(f);
    }
  }

  for (const entry of entries) {
    if (entry) await walkEntry(entry, out);
  }
  out.push(...fallbackFiles);
  return out;
}
