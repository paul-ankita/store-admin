// @ts-check
const { defineConfig, devices } = require('@playwright/test');

/**
 * Store Admin — Playwright configuration
 *
 * The suite is environment-driven: point STAGING_URL at any store instance and
 * AUTH_FILE at a saved session, and the whole suite runs against it. Nothing
 * store-specific is committed to the repo.
 */
module.exports = defineConfig({
  testDir: './tests',

  /* The suite creates and edits products in a shared store, so it runs
     serially — one worker, no parallel projects. */
  fullyParallel: false,
  workers: 1,

  timeout: 120000,
  expect: { timeout: 15000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],

  use: {
    actionTimeout: 20000,
    navigationTimeout: 45000,
    trace: 'on',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },

  projects: [
    {
      name: 'store-admin',
      testMatch: /tests[\\/]store-admin[\\/].*\.spec\.js/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
});
