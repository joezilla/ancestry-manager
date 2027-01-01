import { useMediaQuery, useTheme } from '@mui/material';

/** ui-rules §4.4 — dialogs go full screen below `sm` (600 px). Story 35.9. */
export function useFullScreenDialog(): boolean {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down('sm'));
}
