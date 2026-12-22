/**
 * Capture a saved authenticated session for the admin suite.
 *
 * Runs a headed browser, waits for you to log in manually, then writes the
 * storage state to the path the test suite reads via AUTH_FILE.
 *
 * Usage:
 *   STAGING_URL=https://staging.example-store.com \
 *   node tests/store-admin/_explore/capture-auth.js
 */
const { chromium } = require('@playwright/test');
const path = require('path');

const BASE_URL = process.env.STAGING_URL || 'http://localhost:3000';
const OUT = path.resolve(
  __dirname,
  '../../playwright/.auth/store-owner.json'
);

(async () => {
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  console.log(`Opening ${BASE_URL}/admin/login — log in with an admin account.`);
  await page.goto(`${BASE_URL}/admin/login`, { waitUntil: 'networkidle' });

  // Wait for the manual login to land on an admin page.
  await page.waitForURL(/\/admin\/(dashboard|products)/, { timeout: 180000 });
  console.log('Logged in — saving session…');

  await context.storageState({ path: OUT });
  console.log(`Session saved to ${OUT}`);

  await browser.close();
})();
