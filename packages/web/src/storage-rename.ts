/**
 * Browser preferences saved before the rename to Otlet carry over once: each
 * old key's value moves to its new key (when the new key is not set yet) and
 * the old key is removed. Imported by main.tsx before any module that reads
 * a preference, so dark mode never flashes light on the first load.
 */
export const RENAMED_STORAGE_KEYS: ReadonlyArray<readonly [from: string, to: string]> = [
  ['rootline.colorMode', 'otlet.colorMode'],
  ['rootline.albums.panelHidden', 'otlet.albums.panelHidden'],
  ['rootline.sources.panelHidden', 'otlet.sources.panelHidden'],
  ['rootline.history.panelHidden', 'otlet.history.panelHidden'],
  ['rootline.tree.savedViewsHidden', 'otlet.tree.savedViewsHidden'],
  ['ancestry-manager:lineage-anchor', 'otlet:lineage-anchor'],
];

/** Move every old key's value to its new key; storage errors (private mode, quota) are ignored. */
export function carryOverRenamedKeys(storage: Storage | undefined): void {
  if (!storage) return;
  for (const [from, to] of RENAMED_STORAGE_KEYS) {
    try {
      const old = storage.getItem(from);
      if (old === null) continue;
      if (storage.getItem(to) === null) storage.setItem(to, old);
      storage.removeItem(from);
    } catch {
      // Storage unavailable: the default applies, as on a first visit.
    }
  }
}

carryOverRenamedKeys(typeof window === 'undefined' ? undefined : safeLocalStorage());

function safeLocalStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}
