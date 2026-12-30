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
  },
  projects: [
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
