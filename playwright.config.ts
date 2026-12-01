import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // Issue #51: the e2e test legitimately takes ~70-80s (fixed 30s wait plus
  // peak-activity rendering), so 60s left too little margin.
  timeout: 120_000,
  expect: {
    timeout: 5000
  },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report' }]],
  // Issue #68: in CI the e2e run boots the dev server itself; locally a
  // server already running on :3000 is reused.
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  use: {
    baseURL: 'http://localhost:3000',
    // Issue #51: recording video/screenshots over a 60fps WebGL canvas
    // starves the main thread and breaks actionability waits. Record
    // nothing on the normal pass; a trace on the first retry covers
    // diagnostics when the test does fail.
    trace: 'on-first-retry',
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
