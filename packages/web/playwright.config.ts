import { defineConfig, devices } from '@playwright/test';

/**
 * Rootline 2.0, Story 32.6 — real-browser checks at phone, tablet and desktop
 * widths (docs/ui/ui-rules.md §4.8): no page scrolls sideways, every menu
 * destination can be reached, Back returns to where you were.
 *
 *   pnpm build && pnpm --filter @ancestry-manager/web e2e
 *
 * Runs against a scratch archive with invented records (e2e/serve.mjs), never
 * the owner's data.
 *
 * Story 35.15: a CI retry can pass (every spec names what it creates per
 * project and try, e2e/helpers.ts `runTag`), no fixed sleeps (`open` waits for
 * the screen to settle), and the server runs in an isolated environment.
 */
const PORT = Number(process.env.E2E_PORT ?? 3997);

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  globalSetup: './e2e/global-setup.ts',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  webServer: {
    command: 'node e2e/serve.mjs',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { E2E_PORT: String(PORT) },
    // Review: SIGTERM, not SIGKILL, so serve.mjs stops the server and removes its temp folder.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
  projects: [
    // Story 35.15 — ui-rules: every page works from 360 px. The narrowest phones run
    // the checks tagged @narrow (every route's sideways check, the menu, the person
    // header, the branch and snapshot banners, a full-screen dialog), not the
    // stateful flows, which the 390 px project already covers at phone layout.
    {
      name: 'phone-360',
      grep: /@narrow/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 360, height: 800 }, hasTouch: true },
    },
    {
      name: 'phone',
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true },
    },
    // The narrowest width of the sm layout (600–899), where the person header and the collection filters broke.
    {
      name: 'small-tablet',
      use: { ...devices['Desktop Chrome'], viewport: { width: 600, height: 900 }, hasTouch: true },
    },
    {
      name: 'tablet',
      use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 }, hasTouch: true },
    },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
});
