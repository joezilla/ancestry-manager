import { create } from 'zustand';

/**
 * Light, dark, or follow the system. Saved on the server with the person's
 * other preferences (preferences/preferences-store.ts), so it follows them to
 * every device; this browser's copy (localStorage) is only the first-paint
 * cache, read before the first render so dark mode never flashes light.
 * Applied as `html.dark` (src/theme/dark.css) and as the MUI theme's mode
 * (main.tsx).
 */
export type ColorModeSetting = 'light' | 'dark' | 'system';
export const COLOR_MODE_KEY = 'otlet.colorMode';
const KEY = COLOR_MODE_KEY;

const isSetting = (v: unknown): v is ColorModeSetting => v === 'light' || v === 'dark' || v === 'system';

/** The setting this browser remembers, or null when it has none of its own. */
export function cachedColorMode(): ColorModeSetting | null {
  try {
    const v = localStorage.getItem(KEY);
    return isSetting(v) ? v : null;
  } catch {
    return null;
  }
}

function readSetting(): ColorModeSetting {
  return cachedColorMode() ?? 'system';
}

function writeCache(s: ColorModeSetting): void {
  try {
    localStorage.setItem(KEY, s);
  } catch {
    // private browsing: still switch for this visit
  }
}

/** Told when the person picks a setting (the preferences store saves it on the server). */
let chosen: ((next: ColorModeSetting, previous: ColorModeSetting) => void) | null = null;
export function onColorModeChosen(fn: ((next: ColorModeSetting, previous: ColorModeSetting) => void) | null): void {
  chosen = fn;
}

const systemDark = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;

export function resolveMode(setting: ColorModeSetting, prefersDark = systemDark()): 'light' | 'dark' {
  return setting === 'system' ? (prefersDark ? 'dark' : 'light') : setting;
}

interface ColorModeState {
  setting: ColorModeSetting;
  /** What is shown now. */
  mode: 'light' | 'dark';
  /** The person picks a setting (cached here and saved on the server). */
  set: (s: ColorModeSetting) => void;
  /** Show a setting without saving it on the server (the server's value, or a rollback). */
  adopt: (s: ColorModeSetting) => void;
  /** Light ↔ dark (leaves "system"). */
  toggle: () => void;
  /** The system preference changed (only matters in "system"). */
  systemChanged: () => void;
}

function apply(mode: 'light' | 'dark'): void {
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('dark', mode === 'dark');
}

export const useColorMode = create<ColorModeState>((set, get) => {
  const setting = readSetting();
  const mode = resolveMode(setting);
  apply(mode);
  return {
    setting,
    mode,
    set: (s) => {
      const previous = get().setting;
      get().adopt(s);
      chosen?.(s, previous);
    },
    adopt: (s) => {
      writeCache(s);
      const m = resolveMode(s);
      apply(m);
      set({ setting: s, mode: m });
    },
    toggle: () => get().set(get().mode === 'dark' ? 'light' : 'dark'),
    systemChanged: () => {
      if (get().setting !== 'system') return;
      const m = resolveMode('system');
      apply(m);
      set({ mode: m });
    },
  };
});

/** Follow the system preference while the setting is "system". */
export function watchSystemColorScheme(): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => useColorMode.getState().systemChanged());
}
