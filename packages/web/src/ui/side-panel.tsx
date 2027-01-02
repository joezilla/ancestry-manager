import { Box, Drawer, IconButton, Skeleton, Tooltip } from '@mui/material';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { SheetHandle } from './PanelRow';

/**
 * Story 35.13 — a screen's own left column (the Rootline design system's
 * LibraryPanel): hidden or shown on wide screens, remembered on this device;
 * a bottom sheet on phones. Albums, Sources, History and the tree's saved
 * views share it (ui-rules §1.1: no app-wide sidebar; §4.3: a sheet below the breakpoint).
 */

function readHidden(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

/** The column's hidden flag, remembered under `storageKey` (private mode: just not remembered). */
export function usePanelHidden(storageKey: string): [boolean, () => void] {
  const [hidden, setHidden] = useState(() => readHidden(storageKey));
  const toggle = useCallback(
    () =>
      setHidden((h) => {
        try {
          window.localStorage.setItem(storageKey, h ? '0' : '1');
        } catch {
          // private mode: just not remembered
        }
        return !h;
      }),
    [storageKey],
  );
  return [hidden, toggle];
}

export interface SidePanelState {
  /** The column is shown (wide) or the sheet is open (phone). */
  panelOpen: boolean;
  sheetOpen: boolean;
  setSheetOpen: (open: boolean) => void;
  /** Wide: hide or show the column; phone: open or close the sheet. */
  togglePanel: () => void;
  /** After choosing a row on a phone the sheet closes. */
  closeSheetOnPhone: () => void;
}

export function useSidePanel({ storageKey, wide }: { storageKey: string; wide: boolean }): SidePanelState {
  const [hidden, toggleHidden] = usePanelHidden(storageKey);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Review 35.13 — a sheet left open when the window widens must not pop up again when it narrows.
  useEffect(() => {
    if (wide) setSheetOpen(false);
  }, [wide]);
  const togglePanel = useCallback(() => {
    if (!wide) setSheetOpen((o) => !o);
    else toggleHidden();
  }, [wide, toggleHidden]);
  const closeSheetOnPhone = useCallback(() => {
    if (!wide) setSheetOpen(false);
  }, [wide]);
  return { panelOpen: wide ? !hidden : sheetOpen, sheetOpen, setSheetOpen, togglePanel, closeSheetOnPhone };
}

/** The toggle beside the page title: `left_panel_close` (accent) while open, `left_panel_open` while closed. */
export function PanelToggle({ open, wide, showLabel, hideLabel, controls, onClick, testId }: { open: boolean; wide: boolean; showLabel: string; hideLabel: string; controls: string; onClick: () => void; testId: string }) {
  const label = open ? hideLabel : showLabel;
  return (
    <Tooltip title={label}>
      <IconButton aria-label={label} aria-expanded={open} aria-controls={controls} onClick={onClick} data-testid={testId} sx={{ color: open && wide ? 'var(--accent)' : 'var(--fg-1)' }}>
        <Icon name={open ? 'left_panel_close' : 'left_panel_open'} />
      </IconButton>
    </Tooltip>
  );
}

/**
 * The column (wide: an `aside` that opens and closes with a 240 ms width
 * transition, none under reduced motion) or the bottom sheet (phone: 24 px
 * top corners, a handle, up to 90 dvh, safe-area padding), then the page.
 */
export function SidePanelLayout({
  wide,
  state,
  width,
  id,
  label,
  sheetLabel,
  panel,
  loading = false,
  testId,
  children,
  extra,
}: {
  wide: boolean;
  state: SidePanelState;
  width: number;
  id: string;
  /** The column's accessible name ("Albums panel"). */
  label: string;
  /** The sheet's accessible name ("Choose from your albums"). */
  sheetLabel: string;
  panel: ReactNode;
  /** Wide column only: a skeleton while its data loads. */
  loading?: boolean;
  testId: string;
  children: ReactNode;
  /** After the page (dialogs). */
  extra?: ReactNode;
}) {
  const open = state.panelOpen;
  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'stretch', position: 'relative' }} data-testid={testId}>
      {wide ? (
        <Box
          component="aside"
          id={id}
          aria-label={label}
          sx={{
            flexShrink: 0,
            width: open ? width : 0,
            visibility: open ? 'visible' : 'hidden',
            overflowX: 'hidden',
            overflowY: 'auto',
            backgroundColor: 'var(--surface)',
            borderRight: '1px solid var(--border-1)',
            transition: 'width 240ms cubic-bezier(0.2, 0, 0, 1), visibility 240ms',
            '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
          }}
        >
          {loading ? <Skeleton variant="rectangular" height={240} sx={{ m: 1.5, borderRadius: 'var(--radius-md)' }} /> : panel}
        </Box>
      ) : (
        <Drawer
          anchor="bottom"
          open={state.sheetOpen}
          onClose={() => state.setSheetOpen(false)}
          slotProps={{ paper: { id, 'aria-label': sheetLabel, sx: { maxHeight: '90dvh', borderRadius: '24px 24px 0 0', backgroundColor: 'var(--surface)', pb: 'env(safe-area-inset-bottom)' } } }}
        >
          <SheetHandle />
          {panel}
        </Drawer>
      )}
      <Box component="main" sx={{ flex: 1, minWidth: 0, overflowY: 'auto' }}>
        {children}
      </Box>
      {extra}
    </Box>
  );
}
