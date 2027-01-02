import { create } from 'zustand';
import { getPreferences, patchPreferences } from '../api/preferences';
import { useSession } from '../auth/session-store';
import { COLOR_MODE_KEY, cachedColorMode, onColorModeChosen, useColorMode, type ColorModeSetting } from '../theme/color-mode';
import { useToastStore } from '../features/smart-groups/use-toast-store';

/**
 * The person's display preferences, kept on the server (`/api/me/preferences`)
 * so they follow them to every device: "Show branch markers" (on by default)
 * and dark mode (theme/color-mode.ts). Read once when the session names a
 * person (again when the person changes); a change shows at once and is saved
 * in the background, one save at a time per setting (the latest choice wins),
 * and rolls back with a message when the server refuses it. While nobody is
 * signed in (login, a password that must change, server unreachable) a change
 * stays in this browser and nothing is sent.
 *
 * This browser keeps a copy of each for the first paint. A dark-mode choice
 * made here before preferences lived on the server is sent once, on the first
 * load in this browser that finds none on the server; after that the browser
 * copy only mirrors the server, and signing out clears it, so one person's
 * choice never becomes the next person's. Not URL state (ui-rules §2.2: a
 * preference, not a place).
 */
export const SHOW_MARKERS_KEY = 'otlet.showBranchMarkers';
/** Set once this browser has read preferences from the server: its copies mirror the server from then on. */
export const SERVER_BACKED_KEY = 'otlet.preferencesFromServer';
export const SAVE_FAILED = 'Couldn’t save your preference. Try again.';

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // private browsing: the setting still applies for this visit
  }
}

const cachedShowMarkers = (): boolean => readLocal(SHOW_MARKERS_KEY) !== '0';

interface PreferencesState {
  /** The server's preferences are in (false before, and while signed out). */
  loaded: boolean;
  /** Who they were read for (`local`, or the user id). */
  owner: string | null;
  showBranchMarkers: boolean;
  setShowBranchMarkers: (v: boolean) => void;
  /** Read the person's preferences (once per person). */
  load: (owner: string) => Promise<void>;
  /** Nobody is signed in: forget the last person's preferences. */
  reset: () => void;
}

type Key = 'show_branch_markers' | 'color_mode';
type Value = boolean | ColorModeSetting;

/** Show a value (and keep this browser's copy) without saving it. */
function show(key: Key, value: Value): void {
  if (key === 'show_branch_markers') {
    writeLocal(SHOW_MARKERS_KEY, value ? '1' : '0');
    usePreferences.setState({ showBranchMarkers: value as boolean });
  } else {
    useColorMode.getState().adopt(value as ColorModeSetting);
  }
}

/**
 * One save lane per setting: a single PATCH in flight, the latest choice
 * queued behind it. A failure rolls back to the last value the server holds,
 * unless a newer choice is already queued (that one is sent instead).
 */
interface Lane {
  sending: boolean;
  queued: boolean;
  value: Value | undefined;
  /** The last value known to be on the server. */
  confirmed: Value | undefined;
  /** `confirmed` came from a save's answer, which is newer than a read sent before it. */
  confirmedBySave: boolean;
}
const newLane = (): Lane => ({ sending: false, queued: false, value: undefined, confirmed: undefined, confirmedBySave: false });
let lanes: Record<Key, Lane> = { show_branch_markers: newLane(), color_mode: newLane() };

/** Bumped when the person changes: answers from before are ignored and requests still running are aborted. */
let epoch = 0;
const running = new Set<AbortController>();
/** Settings changed since the current read was sent: the change wins over the read's answer. */
let touched = new Set<Key>();

function newEpoch(): number {
  epoch++;
  for (const c of running) c.abort();
  running.clear();
  lanes = { show_branch_markers: newLane(), color_mode: newLane() };
  touched = new Set();
  return epoch;
}

function track(): { signal: AbortSignal; done: () => void } {
  const ctrl = new AbortController();
  running.add(ctrl);
  return { signal: ctrl.signal, done: () => running.delete(ctrl) };
}

/**
 * Changes made before the session is known (the first moments after a page
 * load): saved once the session names a person, dropped when it names nobody.
 */
const beforeSession = new Map<Key, { value: Value; previous: Value }>();

function queueSave(key: Key, value: Value, previous: Value): void {
  touched.add(key);
  if (!usePreferences.getState().owner) {
    // Nobody signed in: this browser only.
    if (useSession.getState().mode === 'unknown') beforeSession.set(key, { value, previous: beforeSession.get(key)?.previous ?? previous });
    return;
  }
  const lane = lanes[key];
  if (lane.confirmed === undefined) lane.confirmed = previous;
  lane.value = value;
  lane.queued = true;
  if (!lane.sending) void pump(key, lane);
}

async function pump(key: Key, lane: Lane): Promise<void> {
  const mine = epoch;
  lane.sending = true;
  while (lane.queued) {
    lane.queued = false;
    const value = lane.value as Value;
    const req = track();
    try {
      await patchPreferences({ [key]: value }, { signal: req.signal });
      if (mine !== epoch) return;
      lane.confirmed = value;
      lane.confirmedBySave = true;
    } catch {
      if (mine !== epoch) return;
      if (!lane.queued && lane.confirmed !== undefined) {
        show(key, lane.confirmed);
        useToastStore.getState().push(SAVE_FAILED);
      }
    } finally {
      req.done();
    }
  }
  lane.sending = false;
}

export const usePreferences = create<PreferencesState>((set, get) => ({
  loaded: false,
  owner: null,
  showBranchMarkers: cachedShowMarkers(),
  setShowBranchMarkers: (v) => {
    const previous = get().showBranchMarkers;
    if (previous === v) return;
    show('show_branch_markers', v);
    queueSave('show_branch_markers', v, previous);
  },
  load: async (owner) => {
    if (get().owner === owner) return;
    const mine = newEpoch();
    set({ owner, loaded: false });
    for (const [key, c] of beforeSession) queueSave(key, c.value, c.previous);
    beforeSession.clear();
    const req = track();
    let prefs;
    try {
      prefs = (await getPreferences({ signal: req.signal })).data.preferences;
    } catch {
      // Unreachable or refused: the browser's copies stay in use.
      if (mine === epoch) set({ owner: null });
      return;
    } finally {
      req.done();
    }
    if (mine !== epoch) return;
    const firstInBrowser = readLocal(SERVER_BACKED_KEY) === null;
    writeLocal(SERVER_BACKED_KEY, '1');
    // Only a choice this browser made before the server kept preferences may move there.
    const migrate = !prefs.color_mode && firstInBrowser && !touched.has('color_mode') ? cachedColorMode() : null;

    const markers = typeof prefs.show_branch_markers === 'boolean' ? prefs.show_branch_markers : true;
    const mode: ColorModeSetting = prefs.color_mode ?? migrate ?? 'system';
    const values: [Key, Value][] = [
      ['show_branch_markers', markers],
      ['color_mode', mode],
    ];
    for (const [key, value] of values) {
      const lane = lanes[key];
      if (!lane.confirmedBySave) lane.confirmed = value;
      if (!touched.has(key)) show(key, value);
    }
    set({ loaded: true });
    if (migrate) {
      const m = track();
      void patchPreferences({ color_mode: migrate }, { signal: m.signal })
        .catch(() => undefined)
        .finally(m.done);
    }
  },
  reset: () => {
    newEpoch();
    set({ loaded: false, owner: null, showBranchMarkers: true });
    writeLocal(SHOW_MARKERS_KEY, null);
    useColorMode.getState().adopt('system');
    writeLocal(COLOR_MODE_KEY, null);
  },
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
  onColorModeChosen((next: ColorModeSetting, previous: ColorModeSetting) => queueSave('color_mode', next, previous));
  const sync = () => {
    const s = useSession.getState();
    const owner = ownerOf(s);
    if (owner) void usePreferences.getState().load(owner);
    else {
      if (s.mode !== 'unknown') beforeSession.clear();
      if (usePreferences.getState().owner) usePreferences.getState().reset();
    }
  };
  sync();
  const unsubscribe = useSession.subscribe(sync);
  return () => {
    unsubscribe();
    onColorModeChosen(null);
  };
}
