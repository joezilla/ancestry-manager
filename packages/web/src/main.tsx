// Must be the first import so the Otlet CSS custom
// properties (`--primary-40`, `--font-display`, etc.) are mounted on
// `:root` before any component constructs a theme or reads `var(--…)`.
// Resolved through the `@otlet-design/css` Vite alias to the canonical
// `design/colors_and_type.css` file. Mirror alias in vitest.config.ts.
import '@otlet-design/css';
// Preferences saved under the old names move to the new ones before anything reads them.
import './storage-rename';
// Dark mode: the palette mirrored under html.dark (after the tokens, so it wins).
import './theme/dark.css';

// The pdfjs-dist worker bootstrap (features/attachments/pdf-worker.ts)
// is imported by the PDF viewer itself, which loads on demand (LazyPDFViewer).

import { StrictMode, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { LiveUpdatesProvider } from './live/LiveUpdatesProvider';
import { buildOtletTheme } from './theme/otletTheme';
import { useColorMode, watchSystemColorScheme } from './theme/color-mode';
import { allQueryClients, getQueryClient } from './api/query-client';
import { installAuthHooks, onUserReset, useSession } from './auth/session-store';
import { useViewedBranch } from './branch/branch-store';
import { installWorkspaceDefault } from './branch/workspace-default';
import { installPreferences } from './preferences/preferences-store';
import { BranchStatusProvider } from './branch/branch-status';

// Find out whether the server runs in auth mode (404 → local
// mode: nothing changes). Doesn't block the first render.
installAuthHooks();
// A user with a workspace views it by default.
installWorkspaceDefault();
void useSession.getState().load();
watchSystemColorScheme();
// The person's preferences (dark mode, branch markers) from the server, once the session is known.
installPreferences();
// A new user starts with empty caches on every branch.
onUserReset(() => allQueryClients().forEach((c) => c.clear()));

/**
 * One query cache per viewed branch. Switching branch remounts
 * the app under that branch's client (the URL keeps the place; cached pages of
 * a branch seen before come back at once).
 */
function BranchScopedApp() {
  const branch = useViewedBranch();
  return (
    <QueryClientProvider key={branch} client={getQueryClient(branch)}>
      {/* Live updates from the server (MCP / API writes). */}
      <LiveUpdatesProvider>
        {/* What the viewed branch added, changed and deleted (the banner count, branch markers). */}
        <BranchStatusProvider>
          <App />
        </BranchStatusProvider>
      </LiveUpdatesProvider>
    </QueryClientProvider>
  );
}

/** The MUI theme follows the colour mode (light, dark or the system's). */
function ThemedApp({ children }: { children: React.ReactNode }) {
  const mode = useColorMode((s) => s.mode);
  const theme = useMemo(() => buildOtletTheme(mode), [mode]);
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
