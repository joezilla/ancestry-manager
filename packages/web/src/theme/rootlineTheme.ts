import { createTheme, type Theme, type ThemeOptions } from '@mui/material/styles';

/**
 * Story 3.5.2 — Rootline ↔ MUI theme bridge.
 *
 * Maps the Rootline design tokens (`design/colors_and_type.css`, loaded
 * globally in `main.tsx` via `import '@rootline/css'`) to MUI v9's theme
 * shape so every MUI component renders in Rootline appearance without per-
 * component overrides.
 *
 * **Why hex literals (not `var(--primary-40)`) in the palette**:
 * MUI v9's `createPalette` calls `lighten()` / `darken()` / `getContrastText()`
 * on every palette `main`, which require parseable color strings (hex / rgb /
 * hsl / named). CSS `var(...)` refs throw `decomposeColor` errors at theme
 * construction. The hexes here MUST match `design/colors_and_type.css` —
 * they are duplicated, but the design CSS is the documented source of truth
 * and changes infrequently. Component overrides below (background, borders,
 * shadows) DO use `var(--…)` because they pass through as CSS strings
 * without color decomposition.
 *
 * **What this theme does NOT do**:
 *   - Does NOT redefine the type *scale* — that lives in
 *     `colors_and_type.css` (`--text-display`, `--text-headline`, etc.) and
 *     this file consumes those vars at the typography layer.
 *   - Does NOT enforce `textTransform: 'uppercase'` anywhere except
 *     `overline` — Rootline voice is sentence case (UX spec §3.4, §11.1).
 *
 * Reference: UX spec §5.3 and `design/README.md`.
 */

// Rootline palette hexes — KEEP IN SYNC with `design/colors_and_type.css`.
// These are the values declared at :root in the design CSS.
const PRIMARY_30 = '#11572d';
const PRIMARY_40 = '#1f6b4a'; // Forest / Heritage Green — brand color
const PRIMARY_60 = '#4ea07c';
const SECONDARY_40 = '#855f20';
const SECONDARY_60 = '#c89858'; // Amber / Patina — accent
const SECONDARY_80 = '#ecccab';
const NEUTRAL_10 = '#1a1a17'; // fg-1
const NEUTRAL_40 = '#54544e'; // fg-2
const NEUTRAL_70 = '#a6a69e'; // fg-4
const NEUTRAL_96 = '#f3f1ea'; // bg
const NEUTRAL_99 = '#fcfbf5'; // surface
const NEUTRAL_100 = '#ffffff';
const ERROR = '#b3261e';
const WARNING = '#c89858';
const INFO = '#3d6691';
const SUCCESS = '#2f8560';

// Dark mode (design/colors_and_type.css `.dark`, extended in src/theme/dark.css).
const DARK_BG = '#0e0e0c';
const DARK_SURFACE = '#1a1a17';
const DARK_FG_1 = '#f3f1ea';
const DARK_FG_2 = '#c5c5bd';
const DARK_FG_4 = '#6e6e67';
const PRIMARY_70 = '#74b89a';
const PRIMARY_80 = '#a0d0bb';

export type ColorMode = 'light' | 'dark';

/** The Rootline theme in light or dark. */
export function buildRootlineTheme(mode: ColorMode): Theme {
  const base = createTheme(LIGHT_OPTIONS);
  if (mode === 'light') return base;
  return createTheme({
    ...LIGHT_OPTIONS,
    palette: {
      mode: 'dark',
      primary: { main: PRIMARY_70, light: PRIMARY_80, dark: PRIMARY_60, contrastText: NEUTRAL_10 },
      secondary: { main: SECONDARY_60, light: SECONDARY_80, dark: SECONDARY_40, contrastText: NEUTRAL_10 },
      error: { main: '#f2b8b5', contrastText: NEUTRAL_10 },
      warning: { main: WARNING, contrastText: NEUTRAL_10 },
      info: { main: '#9bb8d5', contrastText: NEUTRAL_10 },
      success: { main: PRIMARY_70, contrastText: NEUTRAL_10 },
      background: { default: DARK_BG, paper: DARK_SURFACE },
      text: { primary: DARK_FG_1, secondary: DARK_FG_2, disabled: DARK_FG_4 },
      divider: 'rgba(255, 255, 255, 0.08)',
    },
    components: {
      ...LIGHT_OPTIONS.components,
      // MUI adds a white overlay to dark-mode paper; the surface tokens already differ.
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiTooltip: { styleOverrides: { tooltip: { backgroundColor: '#3d3d38', color: DARK_FG_1, fontSize: 'var(--text-label)' } } },
    },
  });
}

const LIGHT_OPTIONS: ThemeOptions = {
  palette: {
    mode: 'light',
    primary: {
      main: PRIMARY_40,
      light: PRIMARY_60,
      dark: PRIMARY_30,
      contrastText: NEUTRAL_100,
    },
    secondary: {
      main: SECONDARY_60,
      light: SECONDARY_80,
      dark: SECONDARY_40,
      contrastText: NEUTRAL_10,
    },
    error: { main: ERROR, contrastText: NEUTRAL_100 },
    warning: { main: WARNING, contrastText: NEUTRAL_10 },
    info: { main: INFO, contrastText: NEUTRAL_100 },
    success: { main: SUCCESS, contrastText: NEUTRAL_100 },
    background: {
      default: NEUTRAL_96,
      paper: NEUTRAL_99,
    },
    text: {
      primary: NEUTRAL_10,
      secondary: NEUTRAL_40,
      disabled: NEUTRAL_70,
    },
    divider: 'rgba(26, 26, 23, 0.08)', // matches Rootline --border-1
  },

  typography: {
    fontFamily: 'var(--font-sans)',
    // Display-class headings use Instrument Serif (`--font-display`).
    h1: {
      fontFamily: 'var(--font-display)',
      fontSize: 'var(--text-display)',
      fontWeight: 400,
      lineHeight: 1.08,
      letterSpacing: '-0.015em',
    },
    h2: {
      fontFamily: 'var(--font-display)',
      fontSize: 'var(--text-display-sm)',
      fontWeight: 400,
      lineHeight: 1.12,
      letterSpacing: '-0.01em',
    },
    // All other variants use DM Sans (`--font-sans`).
    h3: { fontSize: 'var(--text-headline)', fontWeight: 600, lineHeight: 1.2 },
    h4: { fontSize: 'var(--text-title-lg)', fontWeight: 600, lineHeight: 1.25 },
    h5: { fontSize: 'var(--text-title)', fontWeight: 600, lineHeight: 1.3 },
    h6: { fontSize: 'var(--text-title-sm)', fontWeight: 600, lineHeight: 1.35 },
    body1: { fontSize: 'var(--text-body-lg)', lineHeight: 1.55 },
    body2: { fontSize: 'var(--text-body)', lineHeight: 1.5 },
    caption: { fontSize: 'var(--text-body-sm)', lineHeight: 1.5 },
    overline: {
      fontSize: 'var(--text-overline)',
      fontWeight: 500,
      letterSpacing: '0.12em',
      textTransform: 'uppercase', // ONLY exception — overline is intentionally tracked-caps per Rootline.
    },
    button: { fontSize: 'var(--text-body)', fontWeight: 600, textTransform: 'none' },
  },

  shape: { borderRadius: 12 },

  transitions: {
    duration: {
      shortest: 150,
      shorter: 150,
      short: 240,
      standard: 240,
      complex: 400,
      enteringScreen: 240,
      leavingScreen: 240,
    },
    easing: {
      easeInOut: 'cubic-bezier(0.2, 0, 0, 1)',
      easeOut: 'cubic-bezier(0, 0, 0, 1)',
      easeIn: 'cubic-bezier(0.3, 0, 1, 1)',
      sharp: 'cubic-bezier(0.2, 0, 0, 1)',
    },
  },

  components: {
    // Menus read at the app's body size (14 px), like the header tabs and lists; MUI's default is body1 (16 px).
    MuiMenuItem: { styleOverrides: { root: { fontSize: 'var(--text-body)', lineHeight: 1.45 } } },
    MuiButton: {
      styleOverrides: {
        root: {
          borderRadius: 999, // pill (Rootline)
          textTransform: 'none', // sentence case (UX spec §11.1)
          paddingInline: 18,
          fontWeight: 600,
        },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: {
          borderRadius: 12,
          border: '1px solid var(--border-1)',
          boxShadow: 'var(--elev-1)',
          backgroundColor: 'var(--surface)',
        },
      },
    },
    MuiDialog: {
      styleOverrides: {
        // Rootline 2.0, Story 32.5: 16px from the screen edge on phones (docs/ui/ui-rules.md §4).
        // Review 29.2: not for a full-screen dialog (ui-rules §4.4), which the margin used to shrink.
        paper: ({ ownerState }) =>
          ownerState.fullScreen
            ? { borderRadius: 0, boxShadow: 'none' }
            : {
                borderRadius: 24,
                boxShadow: 'var(--elev-4)',
                '@media (max-width: 599.98px)': { margin: 16, width: 'calc(100% - 32px)', maxHeight: 'calc(100% - 32px)' },
              },
      },
    },
    MuiDrawer: {
      styleOverrides: {
        paper: { boxShadow: 'var(--elev-5)' },
      },
    },
    MuiTextField: {
      defaultProps: { variant: 'outlined' },
      styleOverrides: {
        root: {
          '& .MuiOutlinedInput-root': { borderRadius: 10 },
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: { borderRadius: 999, fontWeight: 500 },
      },
    },
    MuiIconButton: {
      styleOverrides: {
        root: { borderRadius: 999 },
      },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: {
          backgroundColor: 'var(--neutral-10)',
          fontSize: 'var(--text-label)',
        },
      },
    },
  },
};

export const rootlineTheme = buildRootlineTheme('light');
