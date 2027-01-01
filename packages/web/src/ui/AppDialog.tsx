import { Dialog, useMediaQuery, useTheme, type DialogProps } from '@mui/material';

/** ui-rules §4.4 — dialogs go full screen below `sm` (600 px). */
export function useFullScreenDialog(): boolean {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down('sm'));
}

/**
 * Every dialog in the app: MUI's `Dialog`, full screen below `sm` (ui-rules §4.4)
 * unless the caller sets `fullScreen` itself. Lint refuses `Dialog` from
 * `@mui/material` anywhere else, so new dialogs can't miss the phone rule.
 */
export function AppDialog({ fullScreen, ...props }: DialogProps) {
  const phone = useFullScreenDialog();
  return <Dialog fullScreen={fullScreen ?? phone} {...props} />;
}
