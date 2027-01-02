import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { STATE_DIR_GITIGNORE } from '../index-db/database.js';
import { stateDir } from '../config/paths.js';

/**
 * A person's display preferences (dark mode, branch markers), kept on the
 * server so they follow the person to every device. Only stored values are
 * kept and returned; the web applies the defaults. Auth mode keeps one row
 * per user in auth.db (`AuthStore.getPreferences`); local mode keeps one
 * shared record in the state folder (`LocalPreferencesFile`).
 */
export type ColorModePreference = 'light' | 'dark' | 'system';

export interface Preferences {
  color_mode?: ColorModePreference;
  show_branch_markers?: boolean;
}

/** A change: a value sets the key, null clears it (back to the default). */
export type PreferencesPatch = { [K in keyof Preferences]?: Preferences[K] | null };

export const PREFERENCE_KEYS = ['color_mode', 'show_branch_markers'] as const;
const COLOR_MODES: readonly string[] = ['light', 'dark', 'system'];

export class PreferencesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PreferencesError';
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Check a change from a request: known keys only, each of its type (or null). Throws PreferencesError. */
export function validatePreferencesPatch(raw: unknown): PreferencesPatch {
  if (!isPlainObject(raw)) throw new PreferencesError('the body must be an object of preferences');
  const out: PreferencesPatch = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'color_mode') {
      if (v !== null && (typeof v !== 'string' || !COLOR_MODES.includes(v))) throw new PreferencesError('color_mode must be light, dark or system');
      out.color_mode = v as ColorModePreference | null;
    } else if (k === 'show_branch_markers') {
      if (v !== null && typeof v !== 'boolean') throw new PreferencesError('show_branch_markers must be true or false');
      out.show_branch_markers = v as boolean | null;
    } else {
      throw new PreferencesError(`unknown preference '${k}' (known: ${PREFERENCE_KEYS.join(', ')})`);
    }
  }
  return out;
}

/** The known, valid values of a stored object (anything else is dropped, never trusted). */
export function cleanPreferences(raw: unknown): Preferences {
  const out: Preferences = {};
  if (!isPlainObject(raw)) return out;
  if (typeof raw.color_mode === 'string' && COLOR_MODES.includes(raw.color_mode)) out.color_mode = raw.color_mode as ColorModePreference;
  if (typeof raw.show_branch_markers === 'boolean') out.show_branch_markers = raw.show_branch_markers;
  return out;
}

/** `prefs` with `patch` applied (null clears a key). */
export function applyPreferencesPatch(prefs: Preferences, patch: PreferencesPatch): Preferences {
  const next: Record<string, unknown> = { ...prefs };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete next[k];
    else next[k] = v;
  }
  return cleanPreferences(next);
}

export const LOCAL_PREFERENCES_FILE = 'preferences.json';

/**
 * Local mode (no accounts): one shared record in the state folder, written
 * atomically at mode 0600. An unreadable or broken file reads as no
 * preferences (the defaults), never as an error.
 */
export class LocalPreferencesFile {
  readonly file: string;
  constructor(dataRepoRoot: string) {
    this.file = path.join(stateDir(dataRepoRoot), LOCAL_PREFERENCES_FILE);
  }

  read(): Preferences {
    try {
      return cleanPreferences(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch {
      return {};
    }
  }

  patch(patch: PreferencesPatch): Preferences {
    const next = applyPreferencesPatch(this.read(), patch);
    const dir = path.dirname(this.file);
    mkdirSync(dir, { recursive: true });
    const gi = path.join(dir, '.gitignore');
    if (!existsSync(gi)) writeFileSync(gi, STATE_DIR_GITIGNORE, { mode: 0o644 });
    const tmp = `${this.file}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(next) + '\n', { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
    return next;
  }
}
