# Store Admin Dashboard — E2E Test Suite

End-to-end tests for a store admin dashboard, written with **Playwright** (JavaScript).

The suite covers the catalogue area end to end: product CRUD, variants, validation
rules, filters, saved views, role-based access control, and responsive/mobile layout.

**17 test cases · ~9 min runtime · 1 worker (shared store)**

---

## What is covered

| # | Area | What it verifies |
|---|------|------------------|
| PRD-001 | Navigation | Products page opens from the sidebar, heading and description render |
| PRD-002 | Direct URL | Page opens by URL and survives a reload — no 404/500, no blank page, no console errors |
| PRD-003 | Create | Product can be added with name, price, compare-at price, SKU, category, photo and status |
| PRD-004 | Validation | Name is required, negative price is rejected, compare-at must stay above price |
| PRD-005 | Variants | Option + values are set, each variant carries its own price and stock, storefront shows them |
| PRD-006 | Edit | Prices can be edited and the change shows in the list and in the activity log |
| PRD-007 | Status | Draft and Archived tabs show correct counts; archived products are hidden from the storefront |
| PRD-008 | Uniqueness | Duplicate SKU and duplicate web address are both rejected |
| PRD-009 | Photos | Upload limits are enforced (valid types, max size) |
| PRD-010 | Filters | Type, category and stock filters apply, filter correctly, and can be reset |
| PRD-011 | More menu | Import / export / bulk edit / AI actions are present and bulk edit opens |
| PRD-012 | Status tabs | Each tab shows only its own records and the count badge matches the total |
| PRD-013 | Search | Search works on name, web address, SKU and barcode |
| PRD-014 | Search edge cases | No-results state, and special characters / XSS / SQL-injection attempts are harmless |
| PRD-015 | Views & columns | Columns can be hidden and reordered, and a layout can be saved as a view that survives reload |
| PRD-016 | Access control | A restricted role cannot open the page; the Owner still can |
| PRD-017 | Responsive | At 375 px and 768 px there is no horizontal overflow, the table becomes cards, and all controls stay reachable |

---

## Design notes

A few decisions that are worth calling out, because they are not obvious:

- **Each test creates its own product.** The product list is paginated, so relying on
  a pre-existing store product makes a test flaky depending on which page it lands on.
  Every test therefore provisions the fixture it needs and searches for it by name.

- **Columns are located by header name, never by index.** The column layout is
  persisted server-side and the user can reorder columns, so a hardcoded index
  breaks as soon as the layout changes. The helper `columnIndex()` resolves the
  index from the header text at run time.

- **Counts come from the app's own total, not the visible row count.** The table
  shows 20 rows per page, so "All 42" means 42 products in total. Comparing a tab
  badge against a count of visible rows would be wrong.

- **Multi-step validation is verified against the server response.** Saving a
  product with variants returns a validation error per variant, and the form is
  re-rendered with one price field per variant — that re-render is the only way
  the variant rows appear, so the test drives it explicitly.

- **Role preview runs in a separate browser context.** "Preview as this role"
  changes the session on the server, so it is exercised in an isolated context to
  avoid corrupting the saved session for the rest of the suite.

- **The suite runs serially** (one worker, no parallel projects) because the tests
  create and edit real records in a shared environment.

---

## Setup

```bash
npm install
npx playwright install chromium
```

## Running the tests

The target store and the credentials are supplied through the environment, so no
store details live in the repository.

```bash
# Linux / macOS
STAGING_URL=https://staging.example-store.com \
AUTH_FILE=playwright/.auth/store-owner.json \
npm test

# Windows (PowerShell)
$env:STAGING_URL="https://staging.example-store.com"
$env:AUTH_FILE="playwright/.auth/store-owner.json"
npm test
```

### Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `STAGING_URL` | yes | Base URL of the store's admin. Defaults to `http://localhost:3000`. |
| `AUTH_FILE` | yes | Path to a saved authenticated session. Defaults to `playwright/.auth/store-owner.json`. |
| `CURRENCY_SYMBOL` | no | Currency symbol used by the store. Defaults to `$`. |
| `STORE_CATEGORIES` | no | Pipe-separated category names. Defaults to `Best Sellers\|Fiber\|Accessories\|Tools\|Kits`. |

### Capturing a session

The suite needs a saved authenticated session for an account with admin access.
Log in once in a headed browser and persist the storage state:

```js
// tests/store-admin/_explore/capture-auth.js
const { chromium } = require('@playwright/test');
const path = require('path');

(async () => {
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto(`${process.env.STAGING_URL}/admin/login`);

  // Log in here, then the session is saved:
  await page.waitForURL(/\/admin\/(dashboard|products)/, { timeout: 120000 });
  await context.storageState({
    path: path.resolve(__dirname, '../../playwright/.auth/store-owner.json'),
  });

  await browser.close();
})();
```

Run it with:

```bash
STAGING_URL=https://staging.example-store.com node tests/store-admin/_explore/capture-auth.js
```

The saved session lands in `playwright/.auth/` which is git-ignored.

---

## Project layout

```
.
├── playwright.config.js       # testMatch, timeouts, tracing
├── package.json
├── .gitignore
└── tests/
    └── store-admin/
        └── Product.spec.js    # 17 test cases, PRD-001 → PRD-017
```

---

## Reporting

Traces and videos are captured for every test, and a video is kept only for
failures.

```bash
npm run test:report     # opens the HTML report
```

---

## Tech

- **Playwright** (JavaScript) — `@playwright/test`
- **Node.js** 18+
- Chromium by default; the config is browser-agnostic if you want to add more.
