// Story 12.1 — must be the first import so the Rootline CSS custom
// properties (`--primary-40`, `--font-display`, etc.) are mounted on
// `:root` before any component constructs a theme or reads `var(--…)`.
// Resolved through the `@rootline/css` Vite alias to the canonical
// `design/colors_and_type.css` file. Mirror alias in vitest.config.ts.
import '@rootline/css';

// Story 14.1 — bootstrap the pdfjs-dist worker before any <PDFViewer> mounts.
// Side-effect-only import; see features/attachments/pdf-worker.ts.
import './features/attachments/pdf-worker';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { LiveUpdatesProvider } from './live/LiveUpdatesProvider';
import { rootlineTheme } from './theme/rootlineTheme';
import { queryClient } from './api';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root element #root not found in index.html');
}

createRoot(root).render(
  <StrictMode>
    <ThemeProvider theme={rootlineTheme}>
      <CssBaseline />
      <QueryClientProvider client={queryClient}>
        {/* Story 21.3 — live updates from the server (MCP / API writes). */}
        <LiveUpdatesProvider>
          <App />
        </LiveUpdatesProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
