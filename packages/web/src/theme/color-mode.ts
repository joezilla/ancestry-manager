import { create } from 'zustand';

/**
 * Light, dark, or follow the system. Remembered in this browser
 * (localStorage); applied as `html.dark` (src/theme/dark.css) and as the MUI
 * theme's mode (main.tsx).
 */
export type ColorModeSetting = 'light' | 'dark' | 'system';
const KEY = 'rootline.colorMode';

function readSetting(): ColorModeSetting {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
  } catch {
    return 'system';
  }
}

const systemDark = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;

export function resolveMode(setting: ColorModeSetting, prefersDark = systemDark()): 'light' | 'dark' {
  return setting === 'system' ? (prefersDark ? 'dark' : 'light') : setting;
}

interface ColorModeState {
  setting: ColorModeSetting;
  /** What is shown now. */
  mode: 'light' | 'dark';
  set: (s: ColorModeSetting) => void;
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
      try {
        localStorage.setItem(KEY, s);
      } catch {
        // private browsing: still switch for this visit
      }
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
