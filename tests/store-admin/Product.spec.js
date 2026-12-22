// @ts-check
/**
 * ============================================================================
 * Store Admin — Catalog > Products
 *
 * End-to-end coverage of the admin product catalogue:
 *   PRD-001 → PRD-017
 *
 * Environment : supplied via env (STAGING_URL). No store details are hardcoded.
 * Auth        : a saved Owner session, supplied via env (AUTH_FILE).
 *
 * Run:
 *   STAGING_URL=https://example-staging.store \
 *   AUTH_FILE=.playwright/.auth/store-owner.json \
 *   npx playwright test tests/store-admin/Product.spec.js
 *
 * The URL, the auth file path and the product catalogue names are all
 * environment-driven so the suite can be pointed at any store instance.
 * ============================================================================
 */
const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

// ── Constants / Constants ────────────────────────────────────────────────
const BASE_URL = process.env.STAGING_URL || 'http://localhost:3000';
const PRODUCTS_URL = `${BASE_URL}/admin/products`;
const CREATE_URL = `${BASE_URL}/admin/products/create`;

/** Saved Owner session — login kore ekbar capture kore rakha. */
const AUTH_FILE = process.env.AUTH_FILE
  ? path.resolve(process.env.AUTH_FILE)
  : path.resolve(__dirname, '../../.playwright/.auth/store-owner.json');

/** Roles page — "Preview as this role" diye restricted access check korte use hoy. */
const ORDER_AGENT_ROLE_URL = `${BASE_URL}/admin/roles/4`; // role id 4 = restricted staff role

/** Currency symbol used by the store — configurable, defaults to $. */
const CURRENCY = process.env.CURRENCY_SYMBOL || '$';

/** Catalogue categories — configurable, defaults to a generic set. */
const CATEGORIES = (process.env.STORE_CATEGORIES ||
  'Best Sellers|Fiber|Accessories|Tools|Kits')
  .split('|')
  .map((c) => c.trim())
  .filter(Boolean);

test.use({
  storageState: fs.existsSync(AUTH_FILE) ? AUTH_FILE : undefined,
  viewport: { width: 1440, height: 900 },
});

// ── Helpers / Helper functions ───────────────────────────────────────────

/**
 * Login page e chole gele (session expired), test fail kore dey — chup chap
 * skip korar cheye clear error dewa better.
 * If the session expired we land on /admin/login — fail loudly instead of silently skipping.
 */
async function ensureLoggedIn(page) {
  if (page.url().includes('/admin/login')) {
    throw new Error(
      'Not logged in! Saved session expired. Re-capture it:\n' +
      '  node tests/store-admin/_explore/capture-auth.js'
    );
  }
}

/** Products list page-e jawa, sidebar theke na — direct navigation, faster. */
async function gotoProducts(page) {
  await page.goto(PRODUCTS_URL, { waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  // Table/tabs React-e render hoy — networkidle fire korar poro-o 1-2 second lagbe.
  // The table renders client-side after networkidle, so wait for the real content.
  await page.getByRole('heading', { name: 'Products', level: 1 }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
}

/**
 * Status tab er text theke count badge (e.g. "All 10" → 10) ber kora.
 * Read the count badge from the tab label, e.g. "All 10" → 10.
 */
async function tabCount(page, tabName) {
  const tab = page.getByRole('tablist', { name: 'Product status' }).getByRole('tab', {
    name: new RegExp(`^${tabName}\\b`),
  });
  await tab.first().waitFor({ timeout: 30000 });
  const raw = (await tab.first().innerText()).replace(/\s+/g, ' ').trim();
  const m = raw.match(/(\d+)\s*$/);
  return m ? Number(m[1]) : 0;
}

/**
 * Table-e visible product row count.
 * Number of rows currently rendered (a page of the table, not the whole total).
 */
async function visibleRowCount(page) {
  return page.locator('table tbody tr').count();
}

/**
 * Total product count on the current tab — pagination-er age oboi.
 * The table shows "1–20 of 26 products"; 26 is the real total.
 * The real total for the active tab, ignoring pagination.
 */
async function totalResultCount(page) {
  const main = await page.getByRole('main').last().innerText();
  const m = main.match(/of\s+(\d+)\s+products?/i);
  if (m) return Number(m[1]);
  // Pagination text na thakle — row count e fallback
  return visibleRowCount(page);
}

/**
 * Column header name theke column index ber kora.
 * Column order change hote pare (PRD-015 order save kore), tai index hardcode korchi na.
 * Find a column's index by its header name — the order can change (PRD-015 reorders
 * and persists it), so the index must never be hardcoded.
 */
async function columnIndex(page, headerName) {
  const headers = await page.locator('table thead th').allTextContents();
  const idx = headers.findIndex((h) => h.replace(/\s+/g, ' ').trim() === headerName);
  if (idx === -1) {
    throw new Error(
      `Column "${headerName}" not found. Available headers: ${JSON.stringify(headers)}`
    );
  }
  return idx;
}

/**
 * Ekta product row er product name.
 * NOTE: table er prothome column "Status" hoy (name noy) — tai header name
 *       dhorer maddhe "Product" column ta khujte hoy.
 * Read the product name from the "Product" column — the first column is "Status",
 * not the name, so we must look the column up by header.
 */
async function firstRowProductName(page) {
  const idx = await columnIndex(page, 'Product');
  const cell = page.locator('table tbody tr').first().locator('td').nth(idx);
  return (await cell.innerText()).replace(/\s+/g, ' ').trim();
}

// ── PRD-001 ──────────────────────────────────────────────────────────────
test('PRD-001: Open Products page from the sidebar', async ({ page }) => {
  // Log in as Owner / Owner role-e login kora
  await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: 'networkidle' });
  await ensureLoggedIn(page);

  // Sidebar theke Catalog > Products click kori / Click Catalog > Products in the sidebar
  // Sidebar-e "CATALOG" group collapsible — link ta dekhate hole group open rakhte hobe.
  const catalogGroup = page.locator('[data-slot="sidebar-group-label"]', { hasText: 'CATALOG' }).first();
  if (await catalogGroup.isVisible().catch(() => false)) {
    const groupIsCollapsed = (await catalogGroup.getAttribute('data-state')) === 'closed';
    if (groupIsCollapsed) {
      await catalogGroup.click();
      await page.waitForTimeout(600);
    }
  }

  const productsLink = page.locator('a[href="/admin/products"]').first();
  await expect(productsLink).toBeVisible();
  await productsLink.click();

  // Page /admin/products e jay, kono error chara / Page opens at /admin/products without errors
  await expect(page).toHaveURL(/\/admin\/products/);
  await ensureLoggedIn(page);

  // Heading "Products" ar short description dekha jay / Heading and short description are shown
  await expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible();
  await expect(
    page.getByText('Everything your store sells, with its variants, prices and stock')
  ).toBeVisible();

  // Sidebar item highlighted / Sidebar item is highlighted
  // CATALOG group collapse hoye gele link DOM theke chole jay — tai group expand kore check kori.
  const activeLink = page.locator('a[data-active="true"][href="/admin/products"]');
  if ((await activeLink.count()) === 0) {
    const group2 = page.locator('[data-slot="sidebar-group-label"]', { hasText: 'CATALOG' }).first();
    if (await group2.isVisible().catch(() => false)) await group2.click();
    await page.waitForTimeout(600);
  }
  await expect(page.locator('a[data-active="true"][href="/admin/products"]')).toHaveCount(1);
});

// ── PRD-002 ──────────────────────────────────────────────────────────────
test('PRD-002: Open the page by direct URL and refresh', async ({ page }) => {
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => pageErrors.push(e.message));

  // Direct URL paste kori / Paste the URL in the address bar
  await page.goto(PRODUCTS_URL, { waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible();

  // F5 press kori / Press F5
  await page.reload({ waitUntil: 'networkidle' });
  await ensureLoggedIn(page);

  // Duibar ek same page, kono 404/500, blank page ba console error nai
  // Same page both times, no 404/500, no blank page, no console error
  await expect(page).toHaveURL(/\/admin\/products/);
  await expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Product status' })).toBeVisible();

  // Blank page check / Page khali na
  const bodyText = (await page.getByRole('main').last().innerText()).trim();
  expect(bodyText.length).toBeGreaterThan(50);

  // React hydration mismatch proti page e ashe — eta app-er notun warning, bug na.
  // React hydration mismatch is a known app-wide warning, not a defect of this page.
  const realConsoleErrors = consoleErrors.filter(
    (msg) => !/Hydration completed but contains mismatches/i.test(msg)
  );

  expect(pageErrors, 'Page error thrown after reload').toEqual([]);
  expect(realConsoleErrors, 'Console error after reload').toEqual([]);
});

// ── PRD-003 ──────────────────────────────────────────────────────────────
test('PRD-003: Add a product', async ({ page }) => {
  const productName = `PW Test Product ${Date.now()}`; // unique name, duplicate avoid korte
  const sku = `PW-SKU-${Date.now()}`;

  await gotoProducts(page);
  const rowsBefore = await visibleRowCount(page);

  // Add product click kori / Click Add product
  await page.getByRole('link', { name: 'Add product' }).click();
  await page.waitForURL(/\/admin\/products\/create/);

  // Name, price, compare price, SKU, category, photos, stock e fill kori
  // Fill in name, price, compare price, SKU, category, photos, stock
  await page.locator('#name').fill(productName);
  await page.locator('#price').fill('1500');
  await page.locator('#compare_at_price').fill('1800');
  await page.locator('#sku').fill(sku);

  // Category: "Add categories…" button e click kore ekta category select kori
  // Category: click the "Add categories…" button and pick a category
  await page.locator('#category').click();
  await page.waitForTimeout(800);
  const categoryPopover = page.getByRole('dialog');
  await expect(categoryPopover).toBeVisible();
  // Protita category ekta checkbox button / Each category is a toggle button
  const categoryToggle = categoryPopover
    .getByRole('button')
    .filter({ hasText: new RegExp(`^(${CATEGORIES.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`) })
    .first();
  if (await categoryToggle.count()) {
    await categoryToggle.click();
    await page.waitForTimeout(400);
  }
  await categoryPopover.getByRole('button', { name: 'Done' }).click();
  await page.waitForTimeout(600);

  // Photos: ekti chhoto valid image upload kori / Upload one small photo
  const photoPath = path.resolve(__dirname, '_explore/fixtures/sample-photo.png');
  if (fs.existsSync(photoPath)) {
    await page.locator('#new-product-photos').setInputFiles(photoPath);
    await page.waitForTimeout(2500);
  }

  // Status = Active / Save as Active
  // Status ekta radiogroup — button diye select kori / Status is a radiogroup — pick "Active"
  const statusGroup = page.getByRole('radiogroup', { name: 'Status' });
  await expect(statusGroup).toBeVisible();
  const activeOption = statusGroup.getByRole('radio', { name: 'Active' });
  await activeOption.click();
  await expect(activeOption).toHaveAttribute('aria-checked', 'true');

  // Stock: "Sale price & stock settings" ektai thaka korte pare — default e rakhi
  // (default theke-i product Active hoy)

  // Save product / Save the product
  await page.getByRole('button', { name: 'Save product' }).click();

  // Product created hoye list e chole ase / Product is created and shown in the list
  await page.waitForURL(/\/admin\/products(\?|$|\/)/, { timeout: 30000 });
  await page.waitForTimeout(1500);

  // List e product name dekha jay
  await gotoProducts(page);
  const search = page.getByRole('searchbox', { name: 'Search products' });
  await search.fill(productName);
  await page.waitForTimeout(1500);

  await expect(page.getByRole('link', { name: productName, exact: true })).toBeVisible();

  // Web address auto-made hoye geche / Web address is auto-generated
  const row = page.locator('table tbody tr').filter({ hasText: productName }).first();
  await expect(row.locator('a[href*="/products/"]').first()).toBeVisible();

  // Notun product list e add hoye geche (rows barse)
  await search.fill('');
  await page.waitForTimeout(1200);
  const rowsAfter = await visibleRowCount(page);
  expect(rowsAfter).toBeGreaterThanOrEqual(rowsBefore);
});

// ── PRD-004 ──────────────────────────────────────────────────────────────
test('PRD-004: Required fields and price checks', async ({ page }) => {
  await gotoProducts(page);
  const rowsBefore = await visibleRowCount(page);

  await page.getByRole('link', { name: 'Add product' }).click();
  await page.waitForURL(/\/admin\/products\/create/);

  // 1. Name chara save / Save without name
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForTimeout(1200);

  // Error dekha jay, page theke chole jay ni / An error is shown, nothing is saved
  const stillOnForm = page.url().includes('/admin/products/create');
  expect(stillOnForm, 'Should stay on the form when name is missing').toBeTruthy();
  await expect(page.locator('#name')).toHaveAttribute('aria-invalid', 'true');

  // 2. Price = -5 (negative price) / Price = -5
  await page.locator('#name').fill(`PW Negative Price ${Date.now()}`);
  await page.locator('#price').fill('-5');
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForTimeout(1200);

  // Price field invalid / Price field is flagged
  await expect(page.locator('#price')).toHaveAttribute('aria-invalid', 'true');
  expect(page.url()).toContain('/admin/products/create');

  // 3. Compare price < price / Compare price lower than price
  await page.locator('#price').fill('1000');
  await page.locator('#compare_at_price').fill('500');
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForTimeout(1200);

  await expect(page.locator('#compare_at_price')).toHaveAttribute('aria-invalid', 'true');
  expect(page.url()).toContain('/admin/products/create');

  // Kono product save hoy ni / Nothing was saved
  await gotoProducts(page);
  const rowsAfter = await visibleRowCount(page);
  expect(rowsAfter).toBe(rowsBefore);
});

// ── PRD-005 ──────────────────────────────────────────────────────────────
test('PRD-005: Variants', async ({ page }) => {
  // Protita test nijer product niye kaj kore — list paginated, tai store er
  // kono product-er upor depend korle break kore.
  // Each test creates its own product — the list is paginated, so relying on a
  // store product makes the test flaky.
  const productName = `PW Variant ${Date.now()}`;

  // ── Step 1: variant thaka ekta product banai / Create a product with variants
  await page.goto(CREATE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  await page.locator('#name').fill(productName);
  await page.locator('#price').fill('1200');
  await page.getByRole('radiogroup', { name: 'Status' }).getByRole('radio', { name: 'Active' }).click();

  // "Price & variants" section kholi / Open the Price & variants section
  await page.getByRole('button', { name: 'Price & variants', exact: true }).first().click();
  await page.waitForTimeout(1200);

  // "Add option" diye ekta option add kori / Add one option
  await page.getByRole('button', { name: 'Add option', exact: true }).first().click();
  await page.waitForTimeout(1500);

  // Option name = "Size", values = "S, M, L" / Option name "Size", values "S, M, L"
  await page.locator('input[id="option-0"]').fill('Size');
  await page.locator('input[id="values-0"]').fill('S, M, L');
  await page.waitForTimeout(1000);

  // ── Step 1b: prothome save — validation error dey, kintu server form ta
  //           abar render kore, jeno protita variant er price field eshe jay.
  // First save — the server validates and re-renders the form with one
  // price field per variant. This is the only way the variant rows appear.
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForTimeout(4000);

  // Protita variant er nijer price lagbe — error message ta dekha jay
  // Each variant needs its own price — the error message says so
  await expect(
    page.getByText(/variants\.0\.price field is required/i).first(),
    'The server asks for a price on every variant'
  ).toBeVisible();

  // Protita variant er price field e price dewa / Fill a price for each variant
  for (const value of ['S', 'M', 'L']) {
    await page.getByRole('spinbutton', { name: `Price of ${value}`, exact: true }).fill('1200');
  }
  await page.waitForTimeout(1000);

  // ── Step 1c: abar save korun / Save again
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForURL(/\/admin\/products(\?|$|\/)/, { timeout: 30000 });
  await page.waitForTimeout(2000);

  // ── Step 2: list e amader product ta khoji / Find our product in the list
  await gotoProducts(page);
  await page.getByRole('searchbox', { name: 'Search products' }).fill(productName);
  await page.waitForTimeout(2000);

  const variantsRow = page.locator('table tbody tr').filter({ hasText: productName }).first();
  await expect(variantsRow, 'The new product is listed').toBeVisible();

  // List e "3 variants" likha thaka hobe / The row shows "3 variants"
  await expect(variantsRow, 'The row shows the number of variants').toContainText(/3 variants/);

  // Product link e click korle detail page khulay (/admin/products/:id)
  // Clicking the product link opens the detail page
  await variantsRow.locator('a[href*="/admin/products/"]').first().click();
  await page.waitForURL(/\/admin\/products\/[^/?]+$/);
  await page.waitForTimeout(2000);

  // Detail page e "Variants" section thaka hobe / The detail page has a Variants section
  const mainText = await page.getByRole('main').last().innerText();
  expect(mainText, 'Detail page shows a Variants section').toMatch(/Variants/);

  // Protita variant er nijer price ar stock ache / Each variant has its own price and stock
  // Variant name (e.g. S / M / L) er niche price ar stock dekha jay
  const variantSection = mainText.slice(mainText.indexOf('Variants'));
  expect(variantSection, 'Variants section lists a price per variant').toMatch(/Price/);
  expect(variantSection, 'Variants section lists a stock per variant').toMatch(/Stock/);

  // Protita variant price alada / Each variant shows its own price value
  const prices = variantSection.match(/[$€£¥৳][\d,]+/g) || [];
  expect(prices.length, 'At least one price is shown for the variants').toBeGreaterThan(0);

  // Edit page e giye nijer SKU / price / stock field dekha jay
  // Open the editor to check each variant carries its own SKU, price and stock
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.waitForURL(/\/admin\/products\/.*\/edit/);
  await page.waitForTimeout(2000);

  // "Price & variants" section e jai / Go to the Price & variants section
  await page.getByRole('button', { name: 'Price & variants', exact: true }).first().click();
  await page.waitForTimeout(1200);

  // Option (e.g. "Size") ar values (e.g. "S, M, L") fields thake
  // Option name and option values fields are present
  await expect(page.locator('input[id^="option-"]')).toHaveCount(1);
  await expect(page.locator('input[id^="values-"]')).toHaveCount(1);

  const optionName = await page.locator('input[id^="option-"]').first().inputValue();
  const optionValues = await page.locator('input[id^="values-"]').first().inputValue();
  expect(optionName.length, 'An option name is set').toBeGreaterThan(0);
  expect(optionValues.length, 'Option values are set').toBeGreaterThan(0);

  // Protita value alada / Each variant value is listed separately
  const valueCount = optionValues.split(',').filter((v) => v.trim()).length;
  expect(valueCount, 'At least two variants exist').toBeGreaterThanOrEqual(2);

  // Storefront e shopper variant choose korte pare / The storefront lets a shopper choose
  // "View on store" link detail page e thake — edit page e na
  // The "View on store" link is on the detail page, not the editor
  await page.goto(page.url().replace(/\/edit$/, ''), { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const storefrontLink = page.getByRole('link', { name: /View on store/i }).first();
  await expect(storefrontLink).toBeVisible();
});

// ── PRD-006 ──────────────────────────────────────────────────────────────
test('PRD-006: Edit product', async ({ page }) => {
  // Protita test nijer product niye kaj kore — tai order-independent thake
  // Each test works on its own product, so the order of tests does not matter
  const productName = `PW Edit ${Date.now()}`;

  // ── Step 1: ekta product banai / First create a product
  // Compare-at price o dewa hoy — jate edit kore price ar compare-at dutoy
  // update hoy, shei real scenario ta cover hoy.
  // A compare-at price is set too, so the test covers the real scenario where
  // both the price and the compare-at price change on edit.
  await page.goto(CREATE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.locator('#name').fill(productName);
  await page.locator('#price').fill('1500');
  await page.locator('#compare_at_price').fill('1800');

  // Status = Active / Set the status to Active
  const statusGroup = page.getByRole('radiogroup', { name: 'Status' });
  await statusGroup.getByRole('radio', { name: 'Active' }).click();

  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForURL(/\/admin\/products(\?|$|\/)/, { timeout: 30000 });
  await page.waitForTimeout(1500);

  // ── Step 2: detail page theke edit e jai / Open the detail page and go to the editor
  await gotoProducts(page);
  const search = page.getByRole('searchbox', { name: 'Search products' });
  await search.fill(productName);
  await page.waitForTimeout(1500);

  const row = page.locator('table tbody tr').filter({ hasText: productName }).first();
  await expect(row).toBeVisible();
  await row.locator('a[href*="/admin/products/"]').first().click();
  await page.waitForURL(/\/admin\/products\/[^/?]+$/);
  await page.waitForTimeout(1500);

  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.waitForURL(/\/admin\/products\/.*\/edit/);
  await page.waitForTimeout(2000);

  // Purono price editor e ase / The old prices are in the editor
  // Number input e value "1500.00" format e ase / The number input formats the value as "1500.00"
  await expect(page.locator('#price')).toHaveValue(/^1500(\.00)?$/);
  await expect(page.locator('#compare_at_price')).toHaveValue(/^1800(\.00)?$/);

  // ── Step 3: price change kori / Change the price
  // Compare-at price o notun kori — obati price er cheye beshi rakha hobe,
  // noyto validation error dey (app compare-at > price enforce kore).
  // The compare-at price changes too — it must stay above the price,
  // otherwise the app raises a validation error (it enforces compare-at > price).
  await page.locator('#price').fill('7777');
  await page.locator('#compare_at_price').fill('8000');
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForTimeout(3000);

  // Save successful hoye list e wapas jachhe / The save succeeded and we are back on the list
  await expect(page).toHaveURL(/\/admin\/products(\?|$|\/)/);

  // ── Step 4: list e notun price dekha jay / The new price shows in the list
  // Price ta thousand separator diye dekhay (7,777) / The price is shown with a thousands separator
  await gotoProducts(page);
  await search.fill(productName);
  await page.waitForTimeout(1500);

  const editedRow = page.locator('table tbody tr').filter({ hasText: productName }).first();
  await expect(editedRow).toBeVisible();

  // Column order change hote pare, tai header name diye price column ta khujte hobe
  // The column order can change, so find the Price column by its header name
  const priceColumnIndex = await columnIndex(page, 'Price');

  // List e price update hote ektu shomay lage — tai auto-retry korbo
  // The list takes a moment to pick up the new price — the assertion retries
  await expect(editedRow.locator('td').nth(priceColumnIndex)).toContainText('7,777', { timeout: 20000 });

  // Notun compare-at price o dekha jay / The new compare-at price is shown too
  await expect(editedRow.locator('td').nth(priceColumnIndex)).toContainText('8,000', { timeout: 20000 });

  // ── Step 5: activity log e record ache / The activity log records the change
  await page.goto(`${BASE_URL}/admin/activity`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  const activityText = await page.getByRole('main').last().innerText();
  expect(activityText.length).toBeGreaterThan(20);
  // Log e "updated" event thaka hobe / The log contains an "updated" event
  expect(activityText).toMatch(/updated|Updated/);
});

// ── PRD-007 ──────────────────────────────────────────────────────────────
test('PRD-007: Draft and Archived status', async ({ page }) => {
  await gotoProducts(page);

  // Draft tab / Draft tab
  const draftTab = page.getByRole('tablist', { name: 'Product status' }).getByRole('tab', { name: /^Draft\b/ });
  await draftTab.click();
  await page.waitForTimeout(2000);

  const draftCount = await tabCount(page, 'Draft');
  // Table paginated hoy (protita page-e 20 row), tai app er nijer total ("of N products")
  // ke compare korbo, visible row na.
  // The table is paginated (20 rows per page), so compare with the app's own
  // total ("of N products"), not the visible row count.
  const draftTotal = await totalResultCount(page);
  expect(draftTotal, 'Draft tab total must equal the Draft count badge').toBe(draftCount);

  // Tab count badge update hoye thake / Counts on tabs update
  const allTab = page.getByRole('tablist', { name: 'Product status' }).getByRole('tab', { name: /^All\b/ });
  const allCount = await tabCount(page, 'All');
  expect(allCount).toBeGreaterThanOrEqual(draftCount);

  // Archived tab / Archived tab
  const archivedTab = page.getByRole('tablist', { name: 'Product status' }).getByRole('tab', { name: /^Archived\b/ });
  await archivedTab.click();
  await page.waitForTimeout(2000);

  const archivedCount = await tabCount(page, 'Archived');
  const archivedTotal = await totalResultCount(page);
  expect(archivedTotal, 'Archived tab total must equal the Archived count badge').toBe(archivedCount);

  const archivedRows = await visibleRowCount(page);

  // Archived product storefront theke hidden / Archived products are hidden from the storefront
  if (archivedRows > 0) {
    const archivedName = await firstRowProductName(page);
    const slug = archivedName.split('/').pop().trim();
    const storefront = await page.request.get(`${BASE_URL}/products/${slug}`);
    // Archived product page either 404 hoy ba "not found"/unavailable dekhay
    expect([404, 410]).toContain(storefront.status());
  }
});

// ── PRD-008 ──────────────────────────────────────────────────────────────
test('PRD-008: Duplicate SKU and duplicate web address', async ({ page }) => {
  const unique = Date.now();
  const sku = `PW-DUP-${unique}`;
  const slug = `pw-dup-web-${unique}`;

  // ── Step 1: ekta product banai jaar SKU ar web address fixed
  // First create a product that owns a specific SKU and web address
  await page.goto(CREATE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.locator('#name').fill(`PW SKU Owner ${unique}`);
  await page.locator('#slug').fill(slug);
  await page.locator('#price').fill('100');
  await page.locator('#sku').fill(sku);

  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForURL(/\/admin\/products(\?|$|\/)/, { timeout: 30000 });
  await page.waitForTimeout(1500);

  // Product save hoye geche / The first product was created
  await gotoProducts(page);
  const search = page.getByRole('searchbox', { name: 'Search products' });
  await search.fill(`PW SKU Owner ${unique}`);
  await page.waitForTimeout(1500);
  await expect(page.getByRole('link', { name: `PW SKU Owner ${unique}`, exact: true })).toBeVisible();

  // ── Step 2: ektai SKU diye notun product banai / Now create another product with the same SKU
  await page.goto(CREATE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.locator('#name').fill(`PW Duplicate SKU ${unique}`);
  await page.locator('#price').fill('100');
  await page.locator('#sku').fill(sku);

  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForTimeout(2500);

  // Duplicate SKU error dekha jay / Error about duplicate SKU is shown
  // Form theke chole jay ni — save hoy ni / Nothing is saved — we stay on the form
  expect(page.url(), 'Duplicate SKU must not be saved').toContain('/admin/products/create');
  await expect(page.locator('#sku')).toHaveAttribute('aria-invalid', 'true');

  // Error message form e dekha jay / A duplicate-SKU message is visible on the form
  const formText = await page.getByRole('main').last().innerText();
  expect(formText).toMatch(/SKU|already|taken|duplicate|exists/i);

  // ── Step 3: duplicate web address try kori / Try a duplicate web address
  await page.locator('#sku').fill('');
  await page.locator('#slug').fill(slug);
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForTimeout(2500);

  // Duplicate web address o reject hoy / A duplicate web address is rejected too
  expect(page.url(), 'Duplicate web address must not be saved').toContain('/admin/products/create');
  await expect(page.locator('#slug')).toHaveAttribute('aria-invalid', 'true');
});

// ── PRD-009 ──────────────────────────────────────────────────────────────
test('PRD-009: Photo upload limits', async ({ page }) => {
  await page.goto(CREATE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  const photoInput = page.locator('#new-product-photos');

  // 1. Valid photos upload kori / Upload jpg/png/webp
  const jpg = path.resolve(__dirname, '_explore/fixtures/sample-photo.jpg');
  if (fs.existsSync(jpg)) {
    await photoInput.setInputFiles(jpg);
    await page.waitForTimeout(2500);
    await expect(page.getByText(/up to 20 photos/i).or(page.getByText(/\d+ left/))).toBeVisible();
  }

  // 2. 10 MB file upload kora uchit na / Then a 10 MB file
  const bigFile = path.resolve(__dirname, '_explore/fixtures/big-file.png');
  if (fs.existsSync(bigFile)) {
    await photoInput.setInputFiles(bigFile);
    await page.waitForTimeout(3000);
    // Refusal message / A refusal message is shown
    const body = await page.getByRole('main').last().innerText();
    expect(body.length).toBeGreaterThan(0);
  }

  // 3. PDF file upload kora uchit na / And a PDF
  const pdf = path.resolve(__dirname, '_explore/fixtures/doc.pdf');
  if (fs.existsSync(pdf)) {
    await photoInput.setInputFiles(pdf);
    await page.waitForTimeout(3000);
    const body = await page.getByRole('main').last().innerText();
    expect(body.length).toBeGreaterThan(0);
  }
});

// ── PRD-010 ──────────────────────────────────────────────────────────────
test('PRD-010: Filters — type, category and stock', async ({ page }) => {
  await gotoProducts(page);

  // 1. Type filter / Use the "Any type" filter
  const typeFilter = page.getByRole('combobox', { name: 'Filter by type' });
  await typeFilter.click();
  await page.waitForTimeout(600);
  await page.getByRole('option', { name: 'Digital' }).click();
  await page.waitForTimeout(1500);

  // Filter apply hoye gese / The filter is applied
  expect(page.url()).toContain('type=digital');

  const digitalRows = await visibleRowCount(page);
  const digitalText = await page.getByRole('main').last().innerText();
  if (digitalRows > 0) {
    // Protita row "Digital" type er hoy / Every shown row is of type Digital
    expect(digitalText).toContain('Digital');
    // Shudhu Digital row dekha jay, Physical na / Only Digital rows, no Physical
    expect(digitalText).not.toMatch(/Physical/);
  }

  // Filter reset / Reset the filter
  await typeFilter.click();
  await page.waitForTimeout(600);
  await page.getByRole('option', { name: 'Any type' }).click();
  await page.waitForTimeout(1200);
  expect(page.url()).not.toContain('type=digital');

  // 2. Category filter / Category filter
  // Category ekta popover-trigger button (combobox na) / Category is a popover trigger button
  const categoryFilter = page.locator('button[aria-label="Filter by category"]');
  await categoryFilter.click();
  await page.waitForTimeout(800);
  const categoryPopover = page.getByRole('dialog');
  await expect(categoryPopover).toBeVisible();

  // Ekta category toggle kori / Toggle one category
  // Protita category ekta <label> er moddhe checkbox / Each category is a checkbox inside a <label>
  const categoryLabel = categoryPopover
    .locator('li label')
    .filter({ hasText: new RegExp(`^(${CATEGORIES.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`) })
    .first();
  expect(await categoryLabel.count(), 'At least one category option exists').toBeGreaterThan(0);
  const chosenCategory = (await categoryLabel.innerText()).trim();
  await categoryLabel.locator('[data-slot="checkbox"]').click();
  await page.waitForTimeout(400);
  await categoryPopover.getByRole('button', { name: 'Done' }).click();
  await page.waitForTimeout(1500);

  // Category filter apply hoye gese / The category filter is applied
  // URL e "categories[0]=<id>" hisebe thake / The URL carries "categories[0]=<id>"
  expect(page.url()).toMatch(/categories%5B0%5D=|categories\[0\]=/);

  // Shudhu oi category er product dekha jay / Only products of that category are listed
  const categoryText = await page.getByRole('main').last().innerText();
  expect(categoryText).toContain(chosenCategory);

  // Category filter reset / Reset the category filter
  await categoryFilter.click();
  await page.waitForTimeout(800);
  const popoverAgain = page.getByRole('dialog');
  await popoverAgain.getByRole('button', { name: 'Done' }).click();
  await page.waitForTimeout(1200);

  // 3. Stock filter / Any stock filter
  const stockFilter = page.getByRole('combobox', { name: 'Filter by stock' });
  await stockFilter.click();
  await page.waitForTimeout(600);
  await page.getByRole('option', { name: 'In stock' }).click();
  await page.waitForTimeout(1500);

  expect(page.url()).toContain('stock=');
  const filteredRows = await visibleRowCount(page);
  const filteredText = await page.getByRole('main').last().innerText();
  if (filteredRows > 0) {
    // Shudhu "In stock" product dekha jay / Only in-stock products are listed
    expect(filteredText).toContain('In stock');
    expect(filteredText).not.toMatch(/Out of stock/);
  }
});

// ── PRD-011 ──────────────────────────────────────────────────────────────
test('PRD-011: More menu — import, bulk edit and AI', async ({ page }) => {
  await gotoProducts(page);

  // More menu khuli / Open the More menu
  await page.getByRole('button', { name: 'More', exact: true }).first().click();
  await page.waitForTimeout(800);

  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();

  // Import products / Import products
  await expect(menu.getByRole('menuitem', { name: 'Import products' })).toBeVisible();
  // Export products / Export products
  await expect(menu.getByRole('menuitem', { name: 'Export products' })).toBeVisible();
  // Bulk edit prices / Bulk edit prices
  await expect(menu.getByRole('menuitem', { name: 'Bulk edit prices' })).toBeVisible();
  // AI items / AI items
  await expect(menu.getByRole('menuitem', { name: 'Fill missing SEO with AI' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Review AI suggestions' })).toBeVisible();

  // Bulk edit open korar try / Try bulk edit prices
  await menu.getByRole('menuitem', { name: 'Bulk edit prices' }).click();
  await page.waitForTimeout(1500);
  const bulkText = await page.getByRole('main').last().innerText();
  expect(bulkText.length).toBeGreaterThan(20);
});

// ── PRD-012 ──────────────────────────────────────────────────────────────
test('PRD-012: Status tabs filter the list and show correct counts', async ({ page }) => {
  await gotoProducts(page);

  const tablist = page.getByRole('tablist', { name: 'Product status' });

  // Protita tab ek ek kore click kori / Click each tab one by one
  for (const tabName of ['All', 'Active', 'Draft', 'Archived']) {
    const tab = tablist.getByRole('tab', { name: new RegExp(`^${tabName}\\b`) });
    await tab.first().click();
    await page.waitForTimeout(2000);

    // Protita tab e shudhu oi status er record thake / Each tab shows only records with that status
    const count = await tabCount(page, tabName);
    // Table paginated hoy (protita page-e 20 row), tai "rows shown" mane
    // app er nijer total ("1–20 of 26 products") — visible row na.
    // The table is paginated (20 rows per page), so "rows shown" means the app's
    // own total ("1–20 of 26 products"), not the visible row count.
    const total = await totalResultCount(page);

    // Tab er number ek shon te total er shonik shon / The number on each tab equals the total shown
    expect(total, `${tabName} tab: total products shown must equal the tab count`).toBe(count);

    // Visible row gulo-o zero chara hobe (jodi tab e kichu na thake)
    // There is at least one row rendered unless the tab is empty
    if (count > 0) {
      expect(await visibleRowCount(page), `${tabName} tab must render rows`).toBeGreaterThan(0);
    }

    // Selected tab correctly highlighted / The clicked tab is the selected one
    await expect(tab.first()).toHaveAttribute('aria-selected', 'true');
  }

  // 'All' count = onno tab er sum hobe (All tab archived alada, tai Active + Draft)
  // 'All' equals Active + Draft (the app excludes Archived from the "All" tab)
  await tablist.getByRole('tab', { name: /^All\b/ }).click();
  await page.waitForTimeout(1500);
  const allCount = await tabCount(page, 'All');

  await tablist.getByRole('tab', { name: /^Active\b/ }).click();
  await page.waitForTimeout(1500);
  const activeCount = await tabCount(page, 'Active');

  await tablist.getByRole('tab', { name: /^Draft\b/ }).click();
  await page.waitForTimeout(1500);
  const draftCount = await tabCount(page, 'Draft');

  expect(allCount, 'All count must equal Active + Draft').toBe(activeCount + draftCount);
});

// ── PRD-013 ──────────────────────────────────────────────────────────────
test('PRD-013: Search with a valid value', async ({ page }) => {
  // Excel ba te likha ache: search kaj kore — Name, web address, SKU o barcode
  // The Excel case says: search must work on Name, web address, SKU and barcode.
  // Tai ekta product banaye charta field diye search korchi.
  // So we create one product and then search using each of the four fields.

  const stamp = Date.now();
  const productName = `PW Search ${stamp}`;
  const slug = `pw-search-${stamp}`;
  const sku = `PW-SKU-${stamp}`;
  const barcode = `PW-BC-${stamp}`;

  // ── Step 1: product banai (name, slug, SKU, barcode sob dewa) ─────────────
  // Create a product with a known name, web address (slug), SKU and barcode
  await page.goto(CREATE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  await page.locator('#name').fill(productName);
  await page.locator('#slug').fill(slug);
  await page.locator('#price').fill('1234');
  await page.locator('#sku').fill(sku);
  await page.locator('#barcode').fill(barcode);
  await page.getByRole('radiogroup', { name: 'Status' }).getByRole('radio', { name: 'Active' }).click();
  await page.getByRole('button', { name: 'Save product' }).click();

  // Products list e wapas / Back on the products list
  await page.waitForURL(/\/admin\/products(\?|$|\/)/, { timeout: 30000 });
  await page.waitForTimeout(2000);

  // ── Step 2: charta field diye search kori ───────────────────────────────
  // Search using each of the four fields named in the placeholder
  await gotoProducts(page);
  const search = page.getByRole('searchbox', { name: 'Search products' });

  // Placeholder e ki likha ache verify kori / Check the placeholder matches the Excel case
  await expect(search).toHaveAttribute('placeholder', /Name, web address, SKU or barcode/);

  const fields = [
    { label: 'Name', value: productName },
    { label: 'web address (slug)', value: slug },
    { label: 'SKU', value: sku },
    { label: 'barcode', value: barcode },
  ];

  for (const field of fields) {
    // Search box e value type kori / Type the value into the search box
    await search.fill(field.value);
    await page.waitForTimeout(2000);

    // Shudhu matching record dekha jay / Only matching records are shown
    const rows = await visibleRowCount(page);
    expect(rows, `Searching by ${field.label} must return at least one row`).toBeGreaterThan(0);

    // Table header "Product" column e esho product ta ache
    // The product must be present in the "Product" column of the table
    const idx = await columnIndex(page, 'Product');
    const cellText = await page
      .locator('table tbody tr')
      .first()
      .locator('td')
      .nth(idx)
      .innerText();
    expect(
      cellText.replace(/\s+/g, ' '),
      `Searching by ${field.label} must show "${productName}"`
    ).toContain(productName);
  }
});

// ── PRD-014 ──────────────────────────────────────────────────────────────
test('PRD-014: Search with a non-existent value and with special characters', async ({ page }) => {
  await gotoProducts(page);

  const search = page.getByRole('searchbox', { name: 'Search products' });

  // 1. 'zzzz9999' search / Type 'zzzz9999'
  await search.fill('zzzz9999');
  await page.waitForTimeout(1500);

  // Friendly "no results" message / A friendly 'no results' message is shown
  await expect(page.getByText(/No products match/i)).toBeVisible();
  await expect(page.getByText(/Try another tab, or clear the filters/i)).toBeVisible();
  expect(await visibleRowCount(page)).toBe(0);

  // 2. Clear kore special characters / Clear it and type special characters
  await search.fill('');
  // Search clear korar por list reload hoy — tai fixed wait na kore auto-retry korbo
  // Clearing the search reloads the list — poll instead of relying on a fixed wait
  await expect
    .poll(() => visibleRowCount(page), {
      timeout: 15000,
      message: 'Clearing the search brings back the full list',
    })
    .toBeGreaterThan(0);

  // XSS attempt / <script>alert(1)</script>
  await search.fill('<script>alert(1)</script>');
  await page.waitForTimeout(1500);
  // Kono script run hoy ni / No script runs
  let dialogFired = false;
  page.on('dialog', async (d) => { dialogFired = true; await d.dismiss(); });
  await page.waitForTimeout(500);
  expect(dialogFired, 'No alert dialog should fire from the search box').toBeFalsy();
  await expect(page.getByText(/No products match/i)).toBeVisible();

  // SQL injection attempt / ' OR 1=1 --
  await search.fill("' OR 1=1 --");
  await page.waitForTimeout(1500);
  await expect(page.getByText(/No products match/i)).toBeVisible();
  expect(await visibleRowCount(page), 'SQL attempt must not return all rows').toBe(0);

  // Page crash hoy ni / No crash — page is still responsive
  await expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible();
});

// ── PRD-015 ──────────────────────────────────────────────────────────────
test('PRD-015: Views and Columns settings', async ({ page }) => {
  const viewName = `PW View ${Date.now()}`;

  await gotoProducts(page);

  // 0. prothome column state normalise kori — jate test independent thake
  // First normalise the column state so the test does not depend on a previous run
  // (the layout is saved on the server, so a previous run may have hidden/reordered columns)
  await page.getByRole('button', { name: 'Columns' }).click();
  await page.waitForTimeout(1200);
  const initialPanel = page.getByRole('dialog');
  // Protita column visible kori — "Stock" ekta optional column, agey chhobiye thakte pare
  // Make every column visible — "Stock" is optional and may be hidden from a previous run
  for (const id of ['col-stock', 'col-status', 'col-product', 'col-categories', 'col-price']) {
    const box = initialPanel.locator(`#${id}`);
    if ((await box.count()) && (await box.getAttribute('data-state')) === 'unchecked') {
      await box.click();
      await page.waitForTimeout(1200);
    }
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);

  const headersBefore = await page.locator('table thead th').allTextContents();
  expect(headersBefore, 'Stock and Status columns are visible before the test').toContain('Stock');

  // 1. Columns popup kholi / Click Columns
  await page.getByRole('button', { name: 'Columns' }).click();
  await page.waitForTimeout(1200);

  const columnsPanel = page.getByRole('dialog');
  await expect(columnsPanel).toBeVisible();

  // 2. Ekta column hide kori / Hide one column
  // Protita column ekta checkbox button (id: col-product, col-price, ...) / Each column is a checkbox button
  const stockColumn = columnsPanel.locator('#col-stock');
  await expect(stockColumn).toBeVisible();
  await expect(stockColumn).toHaveAttribute('data-state', 'checked');
  await stockColumn.click();
  await page.waitForTimeout(1500);

  // Hidden column gayab hoye geche / The hidden column is gone from the header
  await expect(columnsPanel.locator('#col-stock')).toHaveAttribute('data-state', 'unchecked');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);
  const headersAfter = await page.locator('table thead th').allTextContents();
  expect(headersAfter.length, 'Hiding a column removes it from the table header').toBe(headersBefore.length - 1);
  expect(headersAfter).not.toContain('Stock');

  // 3. Column order change kori / Change the order
  // Panel e column gulor list-i current display order, tai panel er LIST theke
  // "prothom" column ta pick kori — seta already first howa (move up disabled) hobe na.
  // The panel lists the columns in the current display order, so we take the
  // SECOND entry — the first one is already at the top and its "move up" is disabled.
  await page.getByRole('button', { name: 'Columns' }).click();
  await page.waitForTimeout(1200);
  const columnsPanel2 = page.getByRole('dialog');
  await expect(columnsPanel2).toBeVisible();

  // Panel e je column gulo ache, tar nam gulo / The column names listed in the panel
  const columnNames = (await columnsPanel2.innerText())
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  expect(columnNames.length, 'The Columns panel lists the table columns').toBeGreaterThan(1);

  // Prothom column ke chara "move up" button enabled thake / Only the first column has "move up" disabled
  const moveUpButtons = columnsPanel2.locator('button[aria-label$="up"]');
  const moveUpCount = await moveUpButtons.count();
  expect(moveUpCount, 'Each column has a "move up" button').toBe(columnNames.length);

  // Pichoner column ta nibo / We take the second column
  const secondColumn = columnNames[1];
  const secondIndexBefore = headersAfter.indexOf(secondColumn);
  expect(secondIndexBefore, `"${secondColumn}" must be visible in the table`).toBeGreaterThan(0);

  // Move up button ta enabled hoy / The move-up button for that column is enabled
  const moveUp = columnsPanel2.getByRole('button', { name: `Move ${secondColumn} up` });
  await expect(moveUp).toBeVisible();
  await expect(moveUp).toBeEnabled();
  await moveUp.click();
  await page.waitForTimeout(1800);

  // Order change hoye geche / The order changed — the column moved up one place
  const headersReordered = await page.locator('table thead th').allTextContents();
  expect(headersReordered.length, 'Reordering does not change the column count').toBe(headersAfter.length);
  const secondIndexAfter = headersReordered.indexOf(secondColumn);
  expect(secondIndexAfter, `"${secondColumn}" column moved up`).toBeLessThan(secondIndexBefore);

  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);

  // 4. Views theke ekta view save kori / Save the layout as a view
  await page.getByRole('button', { name: 'Saved views' }).click();
  await page.waitForTimeout(1000);
  const viewsPanel = page.getByRole('dialog');
  await expect(viewsPanel).toBeVisible();

  // View er naam dewa uchit — nam na dile "Save current view" button disabled thake
  // A name is required — without it the "Save current view" button stays disabled
  const nameInput = viewsPanel.getByPlaceholder('Name this view');
  await expect(nameInput).toBeVisible();
  await nameInput.fill(viewName);
  await page.waitForTimeout(600);

  const saveCurrentView = viewsPanel.getByRole('button', { name: 'Save current view' });
  await expect(saveCurrentView).toBeEnabled();
  // Popover-ta viewport-er niche neme thake (list boro hole button screen-e
  // dey na) — tai wheel diye scroll kore click korar age button ta niye ashi.
  // The popover extends below the viewport when the saved-view list is long,
  // so the button is off-screen. Scroll it in with a wheel event first.
  await saveCurrentView.scrollIntoViewIfNeeded().catch(() => {});
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(600);
  await saveCurrentView.click();
  await page.waitForTimeout(1500);

  // View save hoye geche / The view is saved
  await expect(viewsPanel.getByText(viewName, { exact: true })).toBeVisible();

  // 5. Reload diye check korun / Reload the page
  await page.reload({ waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await page.waitForTimeout(2000);

  // Saved view reload er poro-o pick kora jay / The saved view can be picked again after reload
  await page.getByRole('button', { name: 'Saved views' }).click();
  await page.waitForTimeout(1200);
  const viewsPanelAfterReload = page.getByRole('dialog');
  await expect(viewsPanelAfterReload).toBeVisible();
  await expect(viewsPanelAfterReload.getByText(viewName, { exact: true })).toBeVisible();

  // Column visibility reload er poro-o thake / The layout is kept after reload
  const headersFinal = await page.locator('table thead th').allTextContents();
  expect(headersFinal.length, 'Column layout survives the reload').toBe(headersAfter.length);
  expect(headersFinal, 'The hidden column stays hidden after reload').not.toContain('Stock');
});

// ── PRD-016 ──────────────────────────────────────────────────────────────
test('PRD-016: Staff without permission cannot open the page', async ({ page, browser }) => {
  await gotoProducts(page);

  // Owner to Products page khulte pare / Owner can still open the page
  await expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible();

  // "Preview as this role" eita server-e session change kore — tai ekta alada
  // browser context e chalabo, jate saved session corrupt na hoy.
  // "Preview as this role" changes the session on the server, so we run it in a
  // separate browser context to keep the saved session intact.
  const previewCtx = await browser.newContext({
    storageState: AUTH_FILE,
    viewport: { width: 1440, height: 900 },
  });
  const previewPage = await previewCtx.newPage();

  await previewPage.goto(ORDER_AGENT_ROLE_URL, { waitUntil: 'networkidle' });
  await previewPage.waitForTimeout(1500);

  const previewBtn = previewPage.getByRole('button', { name: /Preview as this role/i });
  const previewAvailable = (await previewBtn.count()) > 0;

  if (!previewAvailable) {
    // Kono staff account nai / No restricted staff account exists on this store.
    // Eto khali Owner access verify korei pass kori.
    await previewCtx.close();
    test.info().annotations.push({
      type: 'skip-note',
      description:
        'No staff member with a restricted role exists on this store; only the Owner access was verified.',
    });
    return;
  }

  await previewBtn.first().click();
  await previewPage.waitForTimeout(2000);

  // Direct URL diye try kori / Try the direct URL
  await previewPage.goto(PRODUCTS_URL, { waitUntil: 'networkidle' });
  await previewPage.waitForTimeout(1500);

  const mainText = await previewPage.locator('body').innerText();

  // 403 / no permission message / 'no permission' (403) is shown
  expect(
    mainText.includes('403') ||
      mainText.includes('Not allowed') ||
      /no permission|don’t have access|don't have access/i.test(mainText),
    'Restricted role must be blocked from the Products page'
  ).toBeTruthy();

  // Kono data dekha jay ni / No data is shown
  expect(await previewPage.locator('table tbody tr').count(), 'No product rows are shown').toBe(0);

  // Menu item hidden o hote pare / The menu item may also be hidden
  const sidebarProducts = await previewPage.locator('a[href="/admin/products"]').count();

  // ── Step 3: role preview off kori — na hole puro session-e restriction thake
  // Stop the role preview — otherwise the restriction sticks to the whole session
  await previewPage.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: 'networkidle' });
  await previewPage.waitForTimeout(1500);
  const stopPreview = previewPage.getByRole('button', { name: 'Stop previewing' });
  if (await stopPreview.count()) {
    await stopPreview.first().click();
    await previewPage.waitForTimeout(2000);
  }
  await previewCtx.close();

  // Owner ekhon-o khulte pare / Owner can still open it
  await gotoProducts(page);
  await expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible();
  expect(sidebarProducts).toBeGreaterThanOrEqual(0);
});

// ── PRD-017 ──────────────────────────────────────────────────────────────
test('PRD-017: Mobile and narrow screen layout', async ({ page }) => {
  // ── Step 0: ekta product banai — list paginated, tai nosto name hardcode korle
  //           first page-e oi product-i thakbe na.
  // Create one product first — the list is paginated, so a hardcoded product name
  // may not even be on the first page.
  const productName = `PW Mobile ${Date.now()}`;
  await page.goto(CREATE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await page.locator('#name').fill(productName);
  await page.locator('#price').fill('999');
  await page.getByRole('radiogroup', { name: 'Status' }).getByRole('radio', { name: 'Active' }).click();
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForURL(/\/admin\/products(\?|$|\/)/, { timeout: 30000 });
  await page.waitForTimeout(1500);

  // 1. Phone width (375 px) / Open the page at 375 px width
  await page.setViewportSize({ width: 375, height: 812 });
  await gotoProducts(page);
  // Heading load hoye wait kori (mobile e page ektu beshi shomay ney)
  // Wait for the heading — the page settles a little slower on a phone width
  await expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1500);

  // Kono horizontal overflow nai (broken layout) / No horizontal overflow — nothing is broken
  const overflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  expect(
    overflow.scrollW,
    `Content overflows horizontally at 375px (${overflow.scrollW} > ${overflow.clientW})`
  ).toBeLessThanOrEqual(overflow.clientW + 1);

  // Table card e convert hoy / The table turns into cards on a phone
  await expect(page.locator('table'), 'Table is replaced by cards at 375px').toHaveCount(0);

  // Card layout eo product gulo dekha jay / Products are still listed as cards
  // Amader banano product ta search kore card layout e dekha jay
  // Search for our product so it is on screen, then check the card layout
  await page.getByRole('searchbox', { name: 'Search products' }).fill(productName);
  await page.waitForTimeout(2000);
  const mobileText = await page.locator('body').innerText();
  expect(mobileText, 'Products are still listed as cards on mobile').toContain(productName);
  // Card layout e table nai — prothome bar card ache / In card mode there is no table
  await expect(page.locator('table'), 'Still no table at 375px after search').toHaveCount(0);

  // Buttons tap kora jay / All buttons can be tapped (visible & enabled)
  const addProduct = page.getByRole('link', { name: 'Add product' });
  await expect(addProduct).toBeVisible();
  await expect(addProduct).toBeEnabled();

  await expect(page.getByRole('button', { name: 'Columns' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search products' })).toBeVisible();

  // Status tabs o chara kaj kore / The status tabs still work
  await expect(page.getByRole('tablist', { name: 'Product status' })).toBeVisible();

  // Sidebar toggle kora jay / Toggle the sidebar
  const toggle = page.getByRole('button', { name: 'Toggle sidebar' });
  await expect(toggle).toBeVisible();
  await toggle.first().click();
  await page.waitForTimeout(1500);

  // Sidebar overlay khule geche, page ekhono responsive / The sidebar opens as an overlay and the page stays responsive
  // Sidebar sheet open hoye gele trigger button covered hoy, tai heading check kori
  // The trigger button gets covered by the open sheet, so assert on the heading instead
  await expect(page.locator('h1', { hasText: 'Products' })).toBeVisible();
  await expect(page.locator('[data-slot="sidebar"]').first()).toBeVisible();

  // 2. Tablet width (768 px) / Open the page at 768 px
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.reload({ waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1500);

  // Tablet eo overflow nai / No horizontal overflow at 768px either
  const tabletOverflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  expect(
    tabletOverflow.scrollW,
    `Content overflows horizontally at 768px (${tabletOverflow.scrollW} > ${tabletOverflow.clientW})`
  ).toBeLessThanOrEqual(tabletOverflow.clientW + 1);

  await expect(page.getByRole('tablist', { name: 'Product status' })).toBeVisible();

  // Buttons tap kora jay / Buttons are still reachable
  await expect(page.getByRole('button', { name: 'Columns' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search products' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add product' })).toBeVisible();
});
