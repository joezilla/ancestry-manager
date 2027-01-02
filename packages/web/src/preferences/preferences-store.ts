import { create } from 'zustand';
import { getPreferences, patchPreferences, type PreferencesPatch } from '../api/preferences';
import { useSession } from '../auth/session-store';
import { cachedColorMode, onColorModeChosen, useColorMode, type ColorModeSetting } from '../theme/color-mode';
import { useToastStore } from '../features/smart-groups/use-toast-store';

/**
 * The person's display preferences, kept on the server (`/api/me/preferences`)
 * so they follow them to every device: "Show branch markers" (on by default)
 * and dark mode (theme/color-mode.ts). Read once when the session is known
 * (again when the person changes); a change shows at once and is saved in the
 * background, and rolls back with a message when the server refuses it. This
 * browser keeps a copy of each for the first paint; on the first load the
 * browser's own dark-mode choice is sent once when the server has none yet.
 * Not URL state (ui-rules §2.2: a preference, not a place).
 */
export const SHOW_MARKERS_KEY = 'otlet.showBranchMarkers';
export const SAVE_FAILED = 'Couldn’t save your preference. Try again.';

function cachedShowMarkers(): boolean {
  try {
    const v = localStorage.getItem(SHOW_MARKERS_KEY);
    return v === null ? true : v !== '0';
  } catch {
    return true;
  }
}

function cacheShowMarkers(v: boolean): void {
  try {
    localStorage.setItem(SHOW_MARKERS_KEY, v ? '1' : '0');
  } catch {
    // private browsing: the setting still applies for this visit
  }
}

interface PreferencesState {
  /** The server's preferences are in (false before, and while signed out). */
  loaded: boolean;
  /** Who they were read for (`local`, or the user id). */
  owner: string | null;
  showBranchMarkers: boolean;
  setShowBranchMarkers: (v: boolean) => void;
  /** Read the person's preferences (once per person). */
  load: (owner: string) => Promise<void>;
  reset: () => void;
}

/** Save a change; on failure undo it and say so. Later changes win over earlier answers. */
let saveSeq = 0;
async function save(patch: PreferencesPatch, undo: () => void): Promise<void> {
  const seq = ++saveSeq;
  try {
    await patchPreferences(patch);
  } catch {
    if (seq === saveSeq) undo();
    useToastStore.getState().push(SAVE_FAILED);
  }
}

export const usePreferences = create<PreferencesState>((set, get) => ({
  loaded: false,
  owner: null,
  showBranchMarkers: cachedShowMarkers(),
  setShowBranchMarkers: (v) => {
    const previous = get().showBranchMarkers;
    if (previous === v) return;
    cacheShowMarkers(v);
    set({ showBranchMarkers: v });
    void save({ show_branch_markers: v }, () => {
      cacheShowMarkers(previous);
      set({ showBranchMarkers: previous });
    });
  },
  load: async (owner) => {
    if (get().owner === owner) return;
    set({ owner, loaded: false });
    let prefs;
    try {
      prefs = (await getPreferences()).data.preferences;
    } catch {
      // Unreachable or refused: the browser's copies stay in use.
      if (get().owner === owner) set({ owner: null });
      return;
    }
    if (get().owner !== owner) return;
    const show = typeof prefs.show_branch_markers === 'boolean' ? prefs.show_branch_markers : true;
    cacheShowMarkers(show);
    set({ showBranchMarkers: show, loaded: true });
    if (prefs.color_mode) {
      useColorMode.getState().adopt(prefs.color_mode);
    } else {
      // First load on the server: the browser's own choice moves there, once.
      const local = cachedColorMode();
      if (local) void patchPreferences({ color_mode: local }).catch(() => undefined);
    }
  },
  reset: () => set({ loaded: false, owner: null }),
}));

/** Is "Show branch markers" on (in React)? */
export const useShowBranchMarkers = (): boolean => usePreferences((s) => s.showBranchMarkers);

/** Who the preferences belong to now: `local`, the signed-in user's id, or null (nobody yet). */
function ownerOf(s: ReturnType<typeof useSession.getState>): string | null {
  if (s.mode === 'local') return 'local';
  if (s.mode === 'auth' && s.user && !s.user.must_change_password && !s.loggedOut) return s.user.id;
  return null;
}

/** Load the preferences whenever the session names a (new) person; save dark mode when it is picked. */
export function installPreferences(): () => void {
  onColorModeChosen((next: ColorModeSetting, previous: ColorModeSetting) => {
    void save({ color_mode: next }, () => useColorMode.getState().adopt(previous));
  });
  const sync = () => {
    const owner = ownerOf(useSession.getState());
    if (owner) void usePreferences.getState().load(owner);
    else if (usePreferences.getState().owner) usePreferences.getState().reset();
  };
  sync();
  const unsubscribe = useSession.subscribe(sync);
  return () => {
    unsubscribe();
    onColorModeChosen(null);
  };
}
