import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // Issue #51: the single e2e test takes ~70-80s (its fixed 30s wait plus
  // peak-activity rendering) — measured at 1.0-1.2m on this machine — so the
  // previous 60s timeout left almost no margin and caused consistent
  // last-click timeouts on a loaded machine.
  timeout: 120_000,
  expect: {
    timeout: 5000
  },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report' }]],
  use: {
    baseURL: 'http://localhost:3000',
    // Issue #51: always-on video + screenshot over a 60fps WebGL canvas
    // starves the main thread and makes actionability waits time out
    // (60s on clicks / "waiting for element to be stable"). Record only on
    // failure; trace gives better diagnostics at a fraction of the cost.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'edge',
      use: {
        ...devices['Desktop Edge'],
        channel: 'msedge',
      },
    },
  ],

});
