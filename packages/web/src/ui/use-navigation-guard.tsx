import type { ReactElement } from 'react';
import { useCallback, useEffect } from 'react';
import { useBlocker } from 'react-router';
import { Button, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material';
import { AppDialog } from './AppDialog';

/**
 * Story 12.5 AC10 — `useNavigationGuard(isDirty)`: blocks navigation
 * away from a dirty form via react-router v7's `useBlocker`. When the
 * curator attempts to leave (clicking a link, browser back, or any
 * `navigate(...)` call) AND `isDirty === true`, a MUI Dialog appears
 * with "Stay" / "Discard & Leave" buttons.
 *
 * Also handles browser-unload (closing the tab) via the standard
 * `beforeunload` event. Modern browsers IGNORE custom message strings
 * (they show a generic "Leave site?" prompt), so we don't try to
 * customize.
 *
 * Story 12.6 (Edit relationships page) reuses this hook.
 *
 * Returns nothing — renders the Dialog inline. Call once near the top
 * of the page component.
 */
export function useNavigationGuard(isDirty: boolean): ReactElement | null {
  // Review patch (Blind H7) — memoize the blocker predicate so react-router
  // v7 doesn't see a new function reference each render (which can cause
  // dropped-blocker or hot-reload glitches).
  const shouldBlock = useCallback(
    ({
      currentLocation,
      nextLocation,
    }: {
      currentLocation: { pathname: string };
      nextLocation: { pathname: string };
    }) => isDirty && currentLocation.pathname !== nextLocation.pathname,
    [isDirty],
  );
  const blocker = useBlocker(shouldBlock);

  // beforeunload: prompt the browser's generic "Leave site?" dialog
  // when the user closes the tab or refreshes with unsaved changes.
  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      // Modern browsers (Chrome/Firefox/Safari) require preventDefault()
      // AND a non-empty returnValue to trigger the generic "Leave site?"
      // prompt. The string content itself is ignored; only its truthy-ness
      // matters. Empty string '' historically worked but no longer does
      // in Chrome 119+.
      e.preventDefault();
      e.returnValue = 'You have unsaved changes';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  if (blocker.state !== 'blocked') return null;

  return (
    <AppDialog
      open
      onClose={() => blocker.reset()}
      data-testid="navigation-guard-dialog"
      aria-labelledby="nav-guard-title"
    >
      <DialogTitle id="nav-guard-title">Discard unsaved changes?</DialogTitle>
      <DialogContent>
        <DialogContentText>
          You have unsaved changes on this page. Leave anyway and lose them?
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button
          onClick={() => blocker.reset()}
          data-testid="navigation-guard-stay"
        >
          Stay
        </Button>
        <Button
          onClick={() => blocker.proceed()}
          color="error"
          variant="contained"
          data-testid="navigation-guard-discard"
        >
          Discard &amp; Leave
        </Button>
      </DialogActions>
    </AppDialog>
  );
}
