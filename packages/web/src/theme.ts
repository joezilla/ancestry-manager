import { createTheme } from '@mui/material/styles';

/**
 * MUI theme. v0.1 uses defaults; Story 2.1 (v0.5) refines per UX choices
 * made during implementation. Per the accepted UX gap, dev-time decisions
 * use MUI defaults + best judgment; user corrects visually.
 */
export const theme = createTheme({
  palette: {
    mode: 'light',
  },
});
