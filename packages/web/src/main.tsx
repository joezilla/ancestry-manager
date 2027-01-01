// Story 12.1 — must be the first import so the Rootline CSS custom
// properties (`--primary-40`, `--font-display`, etc.) are mounted on
// `:root` before any component constructs a theme or reads `var(--…)`.
// Resolved through the `@rootline/css` Vite alias to the canonical
// `design/colors_and_type.css` file. Mirror alias in vitest.config.ts.
import '@rootline/css';
// Dark mode: the palette mirrored under html.dark (after the tokens, so it wins).
import './theme/dark.css';

// Story 14.1 — bootstrap the pdfjs-dist worker before any <PDFViewer> mounts.
// Side-effect-only import; see features/attachments/pdf-worker.ts.
import './features/attachments/pdf-worker';

import { StrictMode, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { LiveUpdatesProvider } from './live/LiveUpdatesProvider';
import { buildRootlineTheme } from './theme/rootlineTheme';
import { useColorMode, watchSystemColorScheme } from './theme/color-mode';
import { allQueryClients, getQueryClient } from './api/query-client';
import { installAuthHooks, onUserReset, useSession } from './auth/session-store';
import { useViewedBranch } from './branch/branch-store';
import { installWorkspaceDefault } from './branch/workspace-default';

// Story 27.7 — find out whether the server runs in auth mode (404 → local
// mode: nothing changes). Doesn't block the first render.
installAuthHooks();
// Story 29.9 — a user with a workspace views it by default.
installWorkspaceDefault();
void useSession.getState().load();
watchSystemColorScheme();
// Story 29.4 — a new user starts with empty caches on every branch.
onUserReset(() => allQueryClients().forEach((c) => c.clear()));

/**
 * Story 29.4 — one query cache per viewed branch. Switching branch remounts
 * the app under that branch's client (the URL keeps the place; cached pages of
 * a branch seen before come back at once).
 */
function BranchScopedApp() {
  const branch = useViewedBranch();
  return (
    <QueryClientProvider key={branch} client={getQueryClient(branch)}>
      {/* Story 21.3 — live updates from the server (MCP / API writes). */}
      <LiveUpdatesProvider>
        <App />
      </LiveUpdatesProvider>
    </QueryClientProvider>
  );
}

/** The MUI theme follows the colour mode (light, dark or the system's). */
function ThemedApp({ children }: { children: React.ReactNode }) {
  const mode = useColorMode((s) => s.mode);
  const theme = useMemo(() => buildRootlineTheme(mode), [mode]);
  return <ThemeProvider theme={theme}>{children}</ThemeProvider>;
}

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root element #root not found in index.html');
}

createRoot(root).render(
  <StrictMode>
    <ThemedApp>
      <CssBaseline />
      <BranchScopedApp />
    </ThemedApp>
  </StrictMode>,
);
