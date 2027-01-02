import { Dialog, useMediaQuery, useTheme, type DialogProps } from '@mui/material';
import type { CSSProperties } from 'react';

/** ui-rules §4.4 — dialogs go full screen below `sm` (600 px). */
export function useFullScreenDialog(): boolean {
  const theme = useTheme();
  // Review 35.13 — noSsr: the first paint on a phone is already full screen (no centred flash, no replayed transition).
  return useMediaQuery(theme.breakpoints.down('sm'), { noSsr: true });
}

/**
 * Review 35.13 — a `<form>` between the dialog's paper and its title, content
 * and actions: a flex column, so the content scrolls on its own and the
 * actions stay pinned at the bottom (full screen on phones), as without a form.
 */
export const DIALOG_FORM_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 };

/**
 * Every dialog in the app: MUI's `Dialog`, full screen below `sm` (ui-rules §4.4)
 * unless the caller sets `fullScreen` itself. Lint refuses `Dialog` from
 * `@mui/material` anywhere else, so new dialogs can't miss the phone rule.
 */
export function AppDialog({ fullScreen, ...props }: DialogProps) {
  const phone = useFullScreenDialog();
  return <Dialog fullScreen={fullScreen ?? phone} {...props} />;
}
