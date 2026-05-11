import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Alert, AlertTitle, Box, Button } from '@mui/material';

export interface ErrorBoundaryProps {
  children: ReactNode;
  /**
   * Override the reload behavior in tests. Defaults to
   * `() => window.location.reload()`.
   */
  onReload?: () => void;
  /**
   * Optional custom fallback. Defaults to the standard Alert + Reload.
   */
  fallback?: ReactNode;
  /**
   * When this value changes between renders, the boundary resets to its
   * healthy state (Story 2.4 patch P3). Typical usage: pass `location.pathname`
   * from `App.tsx` so route navigation clears a sticky error and lets the
   * new route attempt to mount. Repeated errors on the SAME route still
   * stay sticky (the user gets the Reload button, not a render loop).
   */
  resetKey?: unknown;
}

interface ErrorBoundaryState {
  hasError: boolean;
  resetKey: unknown;
}

/**
 * React error boundary for the SPA route shell. Catches uncaught render
 * errors from any descendant and renders a static fallback. Error
 * boundaries must be class components — `useErrorBoundary` and friends are
 * post-React-19 proposals not yet stable.
 *
 * Logging policy (project-context.md Top-10 Rule 9 + NFR21): logs to
 * `console.error` ONLY when `import.meta.env.DEV` is truthy. Production
 * logs nothing — no Sentry, no telemetry endpoint.
 */
const DEFAULT_RESET_KEY = Symbol('initial-reset-key');

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, resetKey: DEFAULT_RESET_KEY };

  static getDerivedStateFromError(_error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true };
  }

  /**
   * Story 2.4 patch P3: when the parent passes a new `resetKey` (e.g.,
   * `location.pathname` flips on route change), clear the error state so the
   * new route can attempt to mount. Repeated errors on the SAME resetKey
   * stay sticky.
   */
  static getDerivedStateFromProps(
    nextProps: ErrorBoundaryProps,
    prevState: ErrorBoundaryState,
  ): Partial<ErrorBoundaryState> | null {
    const incomingKey = nextProps.resetKey ?? DEFAULT_RESET_KEY;
    if (prevState.resetKey !== incomingKey) {
      return { hasError: false, resetKey: incomingKey };
    }
    return null;
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    if (import.meta.env.DEV) {
      // Dev-only — privacy floor prohibits telemetry in production.
      // eslint-disable-next-line no-console
      console.error('ErrorBoundary caught:', error, errorInfo);
    }
  }

  handleReload = (): void => {
    const onReload = this.props.onReload;
    if (onReload === undefined) {
      // Default path: window.location.reload() unmounts the entire tree, so
      // resetting state would be a no-op + a "setState on unmounted" risk.
      window.location.reload();
      return;
    }
    // Story 2.4 patch P4: when the caller provides a custom onReload (tests,
    // or future programmatic recovery), invoke it but do NOT auto-reset state
    // — that would re-mount the throwing child and produce a render loop.
    // The caller decides recovery semantics (typically by changing `resetKey`).
    onReload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback !== undefined) return this.props.fallback;
      return (
        <Box sx={{ p: 3, maxWidth: 720, mx: 'auto' }}>
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" onClick={this.handleReload}>
                Reload
              </Button>
            }
          >
            <AlertTitle>Something went wrong on this page</AlertTitle>
            An unexpected error occurred. Try reloading; if the problem
            persists, check the application logs.
          </Alert>
        </Box>
      );
    }
    return this.props.children;
  }
}
