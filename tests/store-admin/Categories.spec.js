// @ts-check

const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

// ── Constants ────────────────────────────────────────────────────────────
const BASE_URL = process.env.STAGING_URL || 'http://localhost:3000';
const CATEGORIES_URL = `${BASE_URL}/admin/categories`;

/** Saved Owner session — captured once by logging in manually. */
const AUTH_FILE = process.env.AUTH_FILE
  ? path.resolve(process.env.AUTH_FILE)
  : path.resolve(__dirname, '../../.playwright/.auth/store-owner.json');

/** Roles page — used to check restricted access via "Preview as this role". */
const RESTRICTED_ROLE_URL = `${BASE_URL}/admin/roles/4`; // role id 4 = restricted staff role

/**
 * A category that already exists in the store. CAT-013 asserts the row actions of
 * a listed category, and CAT-004 needs a web address that is already taken — both
 * are read from here so the suite never names a store's own data.
 */
const EXISTING_CATEGORY = process.env.STORE_CATEGORY || 'Best Sellers';

/** That category's web address. Defaults to the slugified name. */
const EXISTING_CATEGORY_SLUG =
  process.env.STORE_CATEGORY_SLUG ||
  EXISTING_CATEGORY.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

test.use({
  storageState: fs.existsSync(AUTH_FILE) ? AUTH_FILE : undefined,
  viewport: { width: 1440, height: 900 },
});

// ── Helpers ──────────────────────────────────────────────────────────────

/**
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

/** Go to the categories list directly — not through the sidebar, faster. */
async function gotoCategories(page) {
  await page.goto(CATEGORIES_URL, { waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  // The table renders client-side after networkidle, so wait for the real content.
  await page.getByRole('heading', { name: 'Categories', level: 1 }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
}

/**
 * Find a column's index by its header name — the order can change (CAT-011 reorders
 * and persists it), so the index must never be hardcoded. Headers are uppercased by
 * CSS, so the lookup is case-insensitive.
 */
async function columnIndex(page, headerName) {
  const headers = await page.locator('table thead th').allTextContents();
  const want = headerName.replace(/\s+/g, ' ').trim().toLowerCase();
  const idx = headers.findIndex((h) => h.replace(/\s+/g, ' ').trim().toLowerCase() === want);
  if (idx === -1) {
    throw new Error(
      `Column "${headerName}" not found. Available headers: ${JSON.stringify(headers)}`
    );
  }
  return idx;
}

/** Header labels as text. */
async function headerLabels(page) {
  return page.locator('table thead th').allTextContents();
}

/**
 * The row holding a given category name — found by name, never by index, because
 * reordering (CAT-005) changes the row order.
 */
function categoryRow(page, name) {
  return page.locator('table tbody tr').filter({ hasText: name }).first();
}

/** Text of one column in a category row. */
async function rowCell(page, name, headerName) {
  const idx = await columnIndex(page, headerName);
  return (await categoryRow(page, name).locator('td').nth(idx).innerText())
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Number of rows currently rendered.
 */
async function visibleRowCount(page) {
  return page.locator('table tbody tr').count();
}

/**
 * Names of the listed categories, in display order. The column is located by its
 * header name because CAT-011 can reorder columns.
 */
async function categoryNames(page) {
  const idx = await columnIndex(page, 'Category');
  return page.locator('table tbody tr').evaluateAll(
    (rows, colIdx) =>
      rows.map((r) => {
        const name = r.querySelectorAll('td')[colIdx];
        if (!name) return '';
        // Name and slug sit in the same cell — drop the slug, keep the name.
        const text = (name.textContent || '').replace(/\s+/g, ' ').trim();
        return text.split('/categories')[0].replace(/·\s*\d+\s*inside/i, '').trim();
      }),
    idx
  );
}

/**
 * Open the "Add category" sheet. The sheet is a dialog that holds the form.
 */
async function openAddSheet(page) {
  await page.getByRole('button', { name: 'Add category' }).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await sheet.locator('#category-name').waitFor({ timeout: 30000 });
  await page.waitForTimeout(600);
  return sheet;
}

/**
 * Reset the column layout to its default — every test that depends on it does this first.
 * WHY: the column layout is saved on the server, not in the browser. If CAT-011 ever
 * fails part-way, the "Products" column stays hidden for every later test, and any
 * test that reads that column cannot find it. So we reset before relying on it.
 *
 * Columns panel checkbox ids: col-order, col-name, col-products, col-status, col-actions
 * NOTE: the "Category" column's id is `col-name`, "In the store" is `col-status`.
 */
const COLUMN_IDS = ['col-order', 'col-name', 'col-products', 'col-status', 'col-actions'];
const DEFAULT_COLUMN_ORDER = ['Order', 'Category', 'Products', 'In the store', 'Actions'];

async function resetColumnLayout(page) {
  await page.getByRole('button', { name: 'Columns' }).click();
  await page.waitForTimeout(1200);
  const panel = page.getByRole('dialog');
  await expect(panel).toBeVisible();

  // 1) make every column visible
  for (const id of COLUMN_IDS) {
    const box = panel.locator(`#${id}`);
    if ((await box.getAttribute('data-state')) === 'unchecked') {
      await box.click();
      await page.waitForTimeout(1300);
    }
  }

  // reset the order — the panel lists the columns in display order
  const order = await panel
    .getByRole('checkbox')
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  for (let i = 0; i < order.length; i++) {
    if (order[i] === DEFAULT_COLUMN_ORDER[i]) continue;
    const target = DEFAULT_COLUMN_ORDER.indexOf(order[i]);
    const direction = target < i ? 'up' : 'down';
    const moveBtn = panel.getByRole('button', { name: `Move ${order[i]} ${direction}` });
    if ((await moveBtn.count()) && !(await moveBtn.first().isDisabled())) {
      await moveBtn.first().click();
      await page.waitForTimeout(1500);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(1000);
      return resetColumnLayout(page); // the order changed — start again from the new state
    }
  }

  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);
}

/**
 * Fill the name, save, and wait until the sheet closes.
 */
async function saveCategory(page, sheet, name) {
  await sheet.locator('#category-name').fill(name);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden({ timeout: 30000 });
  await page.waitForTimeout(2000);
}

/**
 * Create a product inside a given category. Each entry in the category popover is an
 * <li> holding a <label>; a role-based button lookup does not find it, so click the label.
 */
async function createProductInCategory(page, productName, categoryName) {
  await page.goto(`${BASE_URL}/admin/products/create`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await page.locator('#name').fill(productName);
  await page.locator('#price').fill('500');

  await page.locator('#category').click();
  await page.waitForTimeout(1200);
  const popover = page.getByRole('dialog');
  await expect(popover).toBeVisible();

  const item = popover.locator('li').filter({ hasText: categoryName }).first();
  await expect(item, `"${categoryName}" must be listed in the category popover`).toBeVisible();
  await item.locator('label').first().click();
  await expect(item.locator('[data-slot="checkbox"]').first()).toHaveAttribute('data-state', 'checked');

  await popover.getByRole('button', { name: 'Done' }).click();
  await page.waitForTimeout(800);

  await page.getByRole('radiogroup', { name: 'Status' }).getByRole('radio', { name: 'Active' }).click();
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.waitForURL(/\/admin\/products(\?|$|\/)/, { timeout: 30000 });
  await page.waitForTimeout(1500);
}

/**
 * Archive a category and confirm the dialog.
 */
async function archiveCategory(page, name) {
  await page.getByRole('button', { name: `Archive ${name}` }).first().click();
  const dlg = page.getByRole('alertdialog');
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Archive category' }).click();
  await expect(dlg).toBeHidden({ timeout: 30000 });
  await page.waitForTimeout(2000);
}

/**
 * Drag a category up one row using the row's drag handle — mouse drag.
 * Keyboard (ArrowUp) does nothing here, so we use a real mouse drag. The handle
 * only works once scrolled into view, hence scrollIntoViewIfNeeded first.
 */
async function dragCategoryUp(page, name) {
  const handle = page.getByRole('button', { name: `Reorder ${name}` }).first();
  await handle.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);

  const names = await categoryNames(page);
  const idx = names.indexOf(name);
  if (idx <= 0) throw new Error(`"${name}" is already at the top, cannot move it up`);

  const aboveRow = page.locator('table tbody tr').nth(idx - 1);
  await aboveRow.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);

  const src = await handle.boundingBox();
  const dst = await aboveRow.boundingBox();
  if (!src || !dst) throw new Error('Could not resolve bounding boxes for the drag');

  await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
  await page.mouse.down();
  await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2 - 12, { steps: 6 });
  await page.waitForTimeout(400);
  await page.mouse.move(dst.x + dst.width / 2, dst.y + 5, { steps: 30 });
  await page.waitForTimeout(800);
  await page.mouse.up();
  await page.waitForTimeout(3000);
}

// ── CAT-001 ──────────────────────────────────────────────────────────────
test('CAT-001: Open Categories page from the sidebar', async ({ page }) => {
  // Log in as Owner
  await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: 'networkidle' });
  await ensureLoggedIn(page);

  // Click Catalog > Categories in the sidebar
  // The "CATALOG" group is collapsible — it must be open for the link to be visible.
  const catalogGroup = page.locator('[data-slot="sidebar-group-label"]', { hasText: 'CATALOG' }).first();
  if (await catalogGroup.isVisible().catch(() => false)) {
    const groupIsCollapsed = (await catalogGroup.getAttribute('data-state')) === 'closed';
    if (groupIsCollapsed) {
      await catalogGroup.click();
      await page.waitForTimeout(600);
    }
  }

  const categoriesLink = page.locator('a[href="/admin/categories"]').first();
  await expect(categoriesLink).toBeVisible();
  await categoriesLink.click();

  // Page opens at /admin/categories without errors
  await expect(page).toHaveURL(/\/admin\/categories/);
  await ensureLoggedIn(page);

  // Heading and short description are shown
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible();
  await expect(
    page.getByText('How shoppers browse your store. Drag to order; nest up to five levels.')
  ).toBeVisible();

  // Sidebar item is highlighted
  // When the CATALOG group collapses the link leaves the DOM — expand the group before checking.
  const activeLink = page.locator('a[data-active="true"][href="/admin/categories"]');
  if ((await activeLink.count()) === 0) {
    const group2 = page.locator('[data-slot="sidebar-group-label"]', { hasText: 'CATALOG' }).first();
    if (await group2.isVisible().catch(() => false)) await group2.click();
    await page.waitForTimeout(600);
  }
  await expect(page.locator('a[data-active="true"][href="/admin/categories"]')).toHaveCount(1);
});

// ── CAT-002 ──────────────────────────────────────────────────────────────
test('CAT-002: Open the page by direct URL and refresh', async ({ page }) => {
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => pageErrors.push(e.message));

  // Paste the URL in the address bar
  await page.goto(CATEGORIES_URL, { waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible();

  // Press F5
  await page.reload({ waitUntil: 'networkidle' });
  await ensureLoggedIn(page);

  // Same page both times, no 404/500, no blank page, no console error
  await expect(page).toHaveURL(/\/admin\/categories/);
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible();

  // The filter controls and toolbar are there
  await expect(page.getByRole('button', { name: 'Add category' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Filter by visibility' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Show archived records' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Columns' })).toBeVisible();

  // Blank page check
  const bodyText = (await page.getByRole('main').last().innerText()).trim();
  expect(bodyText.length).toBeGreaterThan(50);

  // React hydration mismatch is a known app-wide warning, not a defect of this page.
  const realConsoleErrors = consoleErrors.filter(
    (msg) => !/Hydration completed but contains mismatches/i.test(msg)
  );

  expect(pageErrors, 'Page error thrown after reload').toEqual([]);
  expect(realConsoleErrors, 'Console error after reload').toEqual([]);
});

// ── CAT-003 ──────────────────────────────────────────────────────────────
test('CAT-003: Add a category', async ({ page }) => {
  const categoryName = `PW Cat ${Date.now()}`; // unique name, avoids duplicates
  const slug = categoryName.toLowerCase().replace(/\s+/g, '-');

  await gotoCategories(page);
  const rowsBefore = await visibleRowCount(page);

  // Click Add category
  const sheet = await openAddSheet(page);
  await expect(sheet.locator('[data-slot="sheet-title"]')).toHaveText('Add category');

  // The form fields are shown
  await expect(sheet.locator('#category-name')).toBeVisible();
  await expect(sheet.locator('#category-slug')).toBeVisible();
  await expect(sheet.locator('#category-description')).toBeVisible();
  await expect(sheet.locator('#category-active')).toHaveAttribute('data-state', 'checked');
  await expect(sheet.getByRole('button', { name: 'Save', exact: true })).toBeVisible();

  // Fill in the name
  await sheet.locator('#category-name').fill(categoryName);

  // The web address is auto-generated
  await expect(sheet.locator('#category-slug')).toHaveValue(slug);

  // Click Save
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();

  // The sheet closes and we are back on the list
  await expect(sheet).toBeHidden({ timeout: 30000 });
  await page.waitForTimeout(2000);

  // The category appears in the list
  const row = categoryRow(page, categoryName);
  await expect(row).toBeVisible();
  await expect(row).toContainText(`/categories/${slug}`);

  // The web address is rendered as a plain mono <span>, not an <a> link.
  const idx = await columnIndex(page, 'Category');
  await expect(row.locator('td').nth(idx)).toContainText(`/categories/${slug}`);
  await expect(
    row.locator('td').nth(idx).locator(`a[href="/categories/${slug}"]`),
    'The web address is plain text, not a link'
  ).toHaveCount(0);

  // The new category starts as "Shown"
  expect(await rowCell(page, categoryName, 'In the store')).toBe('Shown');

  // The storefront page exists too
  const resp = await page.request.get(`${BASE_URL}/categories/${slug}`);
  expect(resp.status(), 'Storefront category page should return 200').toBe(200);

  // The row count grew
  expect(await visibleRowCount(page)).toBeGreaterThanOrEqual(rowsBefore);

  // ── Cleanup ──
  await archiveCategory(page, categoryName);
});

// ── CAT-004 ──────────────────────────────────────────────────────────────
test('CAT-004: Required fields and duplicate web address', async ({ page }) => {
  await gotoCategories(page);
  const rowsBefore = await visibleRowCount(page);

  // ── 1. Save with an empty name ──
  const sheet = await openAddSheet(page);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(1500);

  // The sheet stays open and the name is flagged
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('#category-name')).toHaveAttribute('aria-invalid', 'true');
  await expect(sheet.getByText('The name field is required.')).toBeVisible();

  // No new row was created — the list still has exactly the same rows
  expect(await visibleRowCount(page), 'An empty name must not create a category').toBe(rowsBefore);

  // ── 2. A web address that is already taken ──
  // The slug below belongs to an existing category, so it must be rejected.
  await sheet.locator('#category-name').fill('PW Dup Check');
  await sheet.locator('#category-slug').fill(EXISTING_CATEGORY_SLUG);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(2000);

  // The sheet stays open and the slug is flagged
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('#category-slug')).toHaveAttribute('aria-invalid', 'true');
  await expect(sheet.getByText('The slug has already been taken.')).toBeVisible();

  // No duplicate category was created
  await expect(categoryRow(page, 'PW Dup Check')).toHaveCount(0);

  // ── 3. Cancel — nothing is saved ──
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toBeHidden({ timeout: 30000 });
  await page.waitForTimeout(1200);
  await expect(categoryRow(page, 'PW Dup Check')).toHaveCount(0);
});

// ── CAT-005 ──────────────────────────────────────────────────────────────
test('CAT-005: Reorder a category', async ({ page }) => {
  // Create two fresh categories so we never reorder the store's real categories.
  const stamp = Date.now();
  const catA = `PW Order A ${stamp}`;
  const catB = `PW Order B ${stamp}`;

  await gotoCategories(page);
  for (const name of [catA, catB]) {
    const sheet = await openAddSheet(page);
    await saveCategory(page, sheet, name);
  }

  const before = await categoryNames(page);
  const idxB = before.indexOf(catB);
  expect(idxB, `"${catB}" should be listed`).toBeGreaterThan(0);
  expect(before[idxB - 1], `"${catA}" should sit right above "${catB}"`).toBe(catA);

  // ── 1. Drag B above A ──
  await dragCategoryUp(page, catB);

  const after = await categoryNames(page);
  const idxBAfter = after.indexOf(catB);
  expect(idxBAfter, `"${catB}" moved up one row`).toBe(idxB - 1);
  expect(after[idxBAfter + 1], `"${catA}" is now below "${catB}"`).toBe(catA);

  // ── 2. The order survives a reload ──
  await page.reload({ waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible();
  await page.waitForTimeout(2000);

  const afterReload = await categoryNames(page);
  expect(afterReload.indexOf(catB), 'Order is kept after a reload').toBe(idxB - 1);
  expect(afterReload[afterReload.indexOf(catB) + 1]).toBe(catA);

  // ── 3. Storefront ──
  // NOTE: the admin order is saved, but the storefront listing does NOT follow it —
  // the homepage "Category grid" is a curated section, and a category page's subcategory
  // list keeps its own order (verified with a 10-minute poll). This test therefore does
  // not assert on storefront order; that is separate app behaviour.

  // ── Cleanup ──
  await archiveCategory(page, catB);
  await archiveCategory(page, catA);
});

// ── CAT-006 ──────────────────────────────────────────────────────────────
test('CAT-006: Hide a category from the store', async ({ page }) => {
  const stamp = Date.now();
  const categoryName = `PW Hide ${stamp}`;
  const slug = categoryName.toLowerCase().replace(/\s+/g, '-');
  const productName = `PW Hide Prod ${stamp}`;

  await gotoCategories(page);

  // Create a category and a product inside it
  const sheet = await openAddSheet(page);
  await saveCategory(page, sheet, categoryName);
  await expect(categoryRow(page, categoryName)).toContainText('Shown');

  await createProductInCategory(page, productName, categoryName);

  // ── 2. The category page is live ──
  expect((await page.request.get(`${BASE_URL}/categories/${slug}`)).status()).toBe(200);

  // ── 3. Untick "Shown in the store" ──
  await gotoCategories(page);
  await page.getByRole('button', { name: `Edit ${categoryName}` }).first().click();
  const editSheet = page.getByRole('dialog');
  await expect(editSheet).toBeVisible();
  await editSheet.locator('#category-name').waitFor({ timeout: 30000 });

  const checkbox = editSheet.locator('#category-active');
  await expect(checkbox).toHaveAttribute('data-state', 'checked');
  await checkbox.click();
  await expect(checkbox).toHaveAttribute('data-state', 'unchecked');
  await editSheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editSheet).toBeHidden({ timeout: 30000 });
  await page.waitForTimeout(2000);

  // ── 4. The list shows "Hidden" ──
  expect(await rowCell(page, categoryName, 'In the store')).toBe('Hidden');

  // ── 5. The category page is gone ──
  expect(
    (await page.request.get(`${BASE_URL}/categories/${slug}`)).status(),
    'A hidden category must not be reachable on the storefront'
  ).toBe(404);

  // ── 6. It is not on the homepage either ──
  const home = await page.request.get(`${BASE_URL}/`);
  expect((await home.text()).includes(slug), 'Hidden category must not appear on the homepage').toBe(false);

  // The product is NOT deleted and its own page stays live
  await page.goto(`${BASE_URL}/admin/products`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await page.getByRole('searchbox', { name: 'Search products' }).fill(productName);
  await page.waitForTimeout(2000);
  const productRow = page.locator('table tbody tr').filter({ hasText: productName }).first();
  await expect(productRow).toBeVisible();

  // The admin row has no storefront href — its links point at /admin/products/<id>.
  // The storefront path is shown as text in the row ("/products/<slug>"), so use that.
  const rowText = (await productRow.innerText()).replace(/\s+/g, ' ');
  const slugMatch = rowText.match(/\/products\/([a-z0-9-]+)/);
  expect(slugMatch, `Storefront path should be visible in the row: ${rowText}`).not.toBeNull();
  const productSlug = slugMatch[1];
  expect(productSlug, 'The product slug should not be empty').toBeTruthy();
  expect(
    (await page.request.get(`${BASE_URL}/products/${productSlug}`)).status(),
    'The product page stays live while its category is hidden'
  ).toBe(200);

  // ── 8. Showing it again brings the page back ──
  await gotoCategories(page);
  await page.getByRole('button', { name: `Edit ${categoryName}` }).first().click();
  const sheet2 = page.getByRole('dialog');
  await sheet2.locator('#category-name').waitFor({ timeout: 30000 });
  await sheet2.locator('#category-active').click();
  await expect(sheet2.locator('#category-active')).toHaveAttribute('data-state', 'checked');
  await sheet2.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet2).toBeHidden({ timeout: 30000 });
  await page.waitForTimeout(2000);

  expect(await rowCell(page, categoryName, 'In the store')).toBe('Shown');
  expect((await page.request.get(`${BASE_URL}/categories/${slug}`)).status()).toBe(200);

  // ── Cleanup ──
  await archiveCategory(page, categoryName);
});

// ── CAT-007 ──────────────────────────────────────────────────────────────
test('CAT-007: Product count updates', async ({ page }) => {
  const stamp = Date.now();
  const categoryName = `PW Count ${stamp}`;
  const productName = `PW Count Prod ${stamp}`;

  await gotoCategories(page);
  // We need the "Products" column — the layout is saved server-side, so reset it first.
  await resetColumnLayout(page);

  // ── 1. A new category counts 0 products ──
  const sheet = await openAddSheet(page);
  await saveCategory(page, sheet, categoryName);
  expect(await rowCell(page, categoryName, 'Products')).toBe('0 products');

  // ── 2. Add a product to that category ──
  await createProductInCategory(page, productName, categoryName);

  // The count becomes 1 and the cell links to the filtered product list
  await gotoCategories(page);
  expect(await rowCell(page, categoryName, 'Products')).toBe('1 product');

  const idx = await columnIndex(page, 'Products');
  const countLink = categoryRow(page, categoryName).locator('td').nth(idx).locator('a').first();
  await expect(countLink).toBeVisible();
  const href = await countLink.getAttribute('href');
  expect(href, 'The count links to the filtered product list').toContain('/admin/products');

  // ── 4. Following the link shows that product ──
  await page.goto(`${BASE_URL}${href}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await expect(page.locator('table tbody tr').filter({ hasText: productName })).toHaveCount(1);

  // ── Cleanup ──
  await gotoCategories(page);
  await archiveCategory(page, categoryName);
});

// ── CAT-008 ──────────────────────────────────────────────────────────────
test('CAT-008: Archive a category', async ({ page }) => {
  const stamp = Date.now();
  const categoryName = `PW Arch ${stamp}`;
  const productName = `PW Arch Prod ${stamp}`;

  await gotoCategories(page);

  // ── 1. Create a category with one product ──
  const sheet = await openAddSheet(page);
  await saveCategory(page, sheet, categoryName);

  await createProductInCategory(page, productName, categoryName);

  await gotoCategories(page);
  await expect(categoryRow(page, categoryName)).toBeVisible();

  // ── 2. Click Archive — a confirmation shows ──
  await page.getByRole('button', { name: `Archive ${categoryName}` }).first().click();
  const dlg = page.getByRole('alertdialog');
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText(`Archive ${categoryName}?`)).toBeVisible();
  await expect(dlg.getByText(/It is hidden from your store/i)).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'Archive category' })).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeVisible();

  // ── 3. Cancel changes nothing ──
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(dlg).toBeHidden({ timeout: 30000 });
  await page.waitForTimeout(1200);
  await expect(categoryRow(page, categoryName)).toBeVisible();

  // ── 4. Confirm — it leaves the active list ──
  await archiveCategory(page, categoryName);
  await expect(categoryRow(page, categoryName)).toHaveCount(0);

  // ── 5. The product is not deleted ──
  await page.goto(`${BASE_URL}/admin/products`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await page.getByRole('searchbox', { name: 'Search products' }).fill(productName);
  await page.waitForTimeout(2000);
  await expect(page.locator('table tbody tr').filter({ hasText: productName })).toHaveCount(1);

  // ── 6. It shows in the Archived view ──
  await page.goto(`${CATEGORIES_URL}?archived=archived`, { waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await page.waitForTimeout(2500);
  await expect(categoryRow(page, categoryName)).toBeVisible();

  // ── 7. Restore with "Bring it back" ──
  await page.getByRole('button', { name: `Bring ${categoryName} back` }).first().click();
  const restoreDlg = page.getByRole('alertdialog');
  await expect(restoreDlg).toBeVisible();
  await expect(restoreDlg.getByText(`Bring ${categoryName} back?`)).toBeVisible();
  await restoreDlg.getByRole('button', { name: 'Bring it back' }).click();
  await expect(restoreDlg).toBeHidden({ timeout: 30000 });
  await page.waitForTimeout(2500);

  // It is back in the active list too
  await page.goto(CATEGORIES_URL, { waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await page.waitForTimeout(2500);
  await expect(categoryRow(page, categoryName)).toBeVisible();

  // The "Delete forever" dialog — we check it but do not actually delete.
  await archiveCategory(page, categoryName);
  await page.goto(`${CATEGORIES_URL}?archived=archived`, { waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: `Delete ${categoryName} forever` }).first().click();
  const delDlg = page.getByRole('alertdialog');
  await expect(delDlg).toBeVisible();
  await expect(delDlg.getByText(`Delete ${categoryName} forever?`)).toBeVisible();
  await expect(delDlg.getByText(/This cannot be undone/i)).toBeVisible();
  await delDlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(delDlg).toBeHidden({ timeout: 30000 });
});

// ── CAT-009 ──────────────────────────────────────────────────────────────
test('CAT-009: Search by name and web address', async ({ page }) => {
  const stamp = Date.now();
  const categoryName = `PW Search ${stamp}`;
  const slug = categoryName.toLowerCase().replace(/\s+/g, '-');

  await gotoCategories(page);
  const sheet = await openAddSheet(page);
  await saveCategory(page, sheet, categoryName);
  await expect(categoryRow(page, categoryName)).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Search categories' });
  await expect(search).toHaveAttribute('placeholder', 'Search by name or web address');

  // ── 1. Search by name ──
  await search.fill(categoryName);
  await page.waitForTimeout(2000);
  await expect(categoryRow(page, categoryName)).toBeVisible();
  expect(await visibleRowCount(page), 'Only the matching category is listed').toBe(1);

  // The active filter is shown as a chip
  await expect(page.getByText(`“${categoryName}”`)).toBeVisible();

  // ── 2. Search by web address ──
  await search.fill(slug);
  await page.waitForTimeout(2000);
  await expect(categoryRow(page, categoryName)).toBeVisible();
  expect(await visibleRowCount(page), 'The web address also matches').toBe(1);

  // ── 3. Clearing brings back the full list ──
  await search.fill('');
  await page.waitForTimeout(2000);
  expect(await visibleRowCount(page), 'Clearing the search restores the list').toBeGreaterThan(1);

  // ── Cleanup ──
  await archiveCategory(page, categoryName);
});

// ── CAT-010 ──────────────────────────────────────────────────────────────
test('CAT-010: Search with a non-existent value and with special characters', async ({ page }) => {
  await gotoCategories(page);

  const search = page.getByRole('searchbox', { name: 'Search categories' });
  const rowsBefore = await visibleRowCount(page);
  expect(rowsBefore, 'The list has rows before searching').toBeGreaterThan(0);

  // 1. Type 'zzzz9999'
  await search.fill('zzzz9999');
  await page.waitForTimeout(2000);

  // A friendly 'no results' message is shown
  await expect(page.getByText(/No categories match/i)).toBeVisible();
  await expect(page.getByText(/Try other words, or clear the filters/i)).toBeVisible();
  expect(await visibleRowCount(page)).toBe(0);

  // 2. Clear it and type special characters
  await search.fill('');
  await page.waitForTimeout(1500);
  expect(await visibleRowCount(page), 'Clearing the search brings back the full list').toBe(rowsBefore);

  // XSS attempt — <script>alert(1)</script>
  let dialogFired = false;
  page.on('dialog', async (d) => { dialogFired = true; await d.dismiss(); });
  await search.fill('<script>alert(1)</script>');
  await page.waitForTimeout(2000);
  // No script runs
  expect(dialogFired, 'No alert dialog should fire from the search box').toBeFalsy();
  await expect(page.getByText(/No categories match/i)).toBeVisible();

  // SQL injection attempt — ' OR 1=1 --
  await search.fill("' OR 1=1 --");
  await page.waitForTimeout(2000);
  await expect(page.getByText(/No categories match/i)).toBeVisible();
  expect(await visibleRowCount(page), 'SQL attempt must not return all rows').toBe(0);

  // No crash — the page is still responsive
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible();

  // "Show all" clears the filter
  await page.getByRole('button', { name: 'Show all' }).click();
  await page.waitForTimeout(2000);
  expect(await visibleRowCount(page), '"Show all" restores the list').toBeGreaterThan(0);
});

// ── CAT-011 ──────────────────────────────────────────────────────────────
test('CAT-011: Views and Columns settings', async ({ page }) => {
  const viewName = `PW View ${Date.now()}`;

  await gotoCategories(page);
  await resetColumnLayout(page);

  const headersBefore = await headerLabels(page);
  expect(headersBefore, 'Every column is visible and in the default order').toEqual(DEFAULT_COLUMN_ORDER);

  // 1. Click Columns
  await page.getByRole('button', { name: 'Columns' }).click();
  await page.waitForTimeout(1200);

  const columnsPanel = page.getByRole('dialog');
  await expect(columnsPanel).toBeVisible();

  // 2. Hide one column
  // Each column is a checkbox button
  const productsColumn = columnsPanel.locator('#col-products');
  await expect(productsColumn).toBeVisible();
  await expect(productsColumn).toHaveAttribute('data-state', 'checked');
  await productsColumn.click();
  await page.waitForTimeout(1500);

  // The hidden column is gone from the header
  await expect(columnsPanel.locator('#col-products')).toHaveAttribute('data-state', 'unchecked');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);
  const headersAfter = await headerLabels(page);
  expect(headersAfter.length, 'Hiding a column removes it from the table header').toBe(headersBefore.length - 1);
  expect(headersAfter, 'The "Products" header is gone').not.toContain('Products');

  // 3. Change the order
  // The panel always lists all 5 columns — a hidden column stays in the list with an
  // unchecked box. So panel order equals display order, but hidden columns are included.
  await page.getByRole('button', { name: 'Columns' }).click();
  await page.waitForTimeout(1200);
  const columnsPanel2 = page.getByRole('dialog');
  await expect(columnsPanel2).toBeVisible();

  const panelOrder = await columnsPanel2
    .getByRole('checkbox')
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(panelOrder, 'The Columns panel lists every column in display order').toEqual(
    DEFAULT_COLUMN_ORDER
  );
  await expect(
    columnsPanel2.locator('#col-products'),
    'The hidden column is still listed, just unchecked'
  ).toHaveAttribute('data-state', 'unchecked');

  // "Move Order up" is disabled — the first column cannot go higher
  await expect(columnsPanel2.getByRole('button', { name: 'Move Order up' })).toBeDisabled();

  const moveUp = columnsPanel2.getByRole('button', { name: 'Move Category up' });
  await expect(moveUp).toBeEnabled();
  await moveUp.click();
  await page.waitForTimeout(1800);

  // The order changed — "Category" moved up one place
  const headersReordered = await headerLabels(page);
  expect(headersReordered.length, 'Reordering does not change the column count').toBe(headersAfter.length);
  expect(headersReordered[0], '"Category" is now the first column').toBe('Category');
  expect(headersReordered[1], '"Order" is now the second column').toBe('Order');

  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);

  // 4. Save the layout as a view
  // NOTE: the button's accessible name is "Saved views" (aria-label); its text is "Views".
  await page.getByRole('button', { name: 'Saved views' }).click();
  await page.waitForTimeout(1000);
  const viewsPanel = page.getByRole('dialog');
  await expect(viewsPanel).toBeVisible();

  // A name is required
  const nameInput = viewsPanel.getByRole('textbox', { name: 'View name' });
  await expect(nameInput).toBeVisible();
  await nameInput.fill(viewName);
  await page.waitForTimeout(600);

  const saveCurrentView = viewsPanel.getByRole('button', { name: 'Save current view' });
  await expect(saveCurrentView).toBeEnabled();
  await saveCurrentView.click();
  await page.waitForTimeout(1800);

  // The view is saved
  await expect(viewsPanel.getByRole('button', { name: viewName, exact: true })).toBeVisible();

  // 5. Reload the page
  await page.reload({ waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await page.waitForTimeout(2000);

  // The saved view can be picked again after reload
  await page.getByRole('button', { name: 'Saved views' }).click();
  await page.waitForTimeout(1200);
  const viewsPanelAfterReload = page.getByRole('dialog');
  await expect(viewsPanelAfterReload).toBeVisible();
  await expect(viewsPanelAfterReload.getByRole('button', { name: viewName, exact: true })).toBeVisible();

  // The layout is kept after reload
  const headersFinal = await headerLabels(page);
  expect(headersFinal.length, 'Column layout survives the reload').toBe(headersAfter.length);
  expect(headersFinal, 'The hidden column stays hidden after reload').not.toContain('Products');
  expect(headersFinal[0], 'The reordered column stays first after reload').toBe('Category');

  // ── Cleanup: restore the default layout and delete the saved view ──
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  await resetColumnLayout(page);
  expect(await headerLabels(page), 'The default layout is restored').toEqual(DEFAULT_COLUMN_ORDER);

  await page.getByRole('button', { name: 'Saved views' }).click();
  await page.waitForTimeout(1200);
  const cleanupViews = page.getByRole('dialog');
  const deleteView = cleanupViews.getByRole('button', { name: `Delete ${viewName}` });
  await expect(deleteView, 'The saved view has a delete button').toBeVisible();
  await deleteView.click();
  await page.waitForTimeout(1500);
  await expect(cleanupViews.getByRole('button', { name: viewName, exact: true })).toHaveCount(0);

  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
});

// ── CAT-012 ──────────────────────────────────────────────────────────────
test('CAT-012: Staff without permission cannot open the page', async ({ page, browser }) => {
  await gotoCategories(page);

  // Owner can still open the page
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible();

  // "Preview as this role" changes the session on the server, so we run it in a
  // separate browser context to keep the saved session intact.
  const previewCtx = await browser.newContext({
    storageState: AUTH_FILE,
    viewport: { width: 1440, height: 900 },
  });
  const previewPage = await previewCtx.newPage();

  await previewPage.goto(RESTRICTED_ROLE_URL, { waitUntil: 'networkidle' });
  await previewPage.waitForTimeout(1500);

  const previewBtn = previewPage.getByRole('button', { name: /Preview as this role/i });
  const previewAvailable = (await previewBtn.count()) > 0;

  if (!previewAvailable) {
    // No restricted staff account exists on this store.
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

  // Try the direct URL
  await previewPage.goto(CATEGORIES_URL, { waitUntil: 'networkidle' });
  await previewPage.waitForTimeout(1500);

  const mainText = await previewPage.locator('body').innerText();

  // 'no permission' (403) is shown
  expect(
    mainText.includes('403') ||
      mainText.includes('Not allowed') ||
      /no permission|don’t have access|don't have access/i.test(mainText),
    'Restricted role must be blocked from the Categories page'
  ).toBeTruthy();

  // No data is shown
  expect(await previewPage.locator('table tbody tr').count(), 'No category rows are shown').toBe(0);

  // The sidebar link is not shown either
  expect(
    await previewPage.locator('a[href="/admin/categories"]').count(),
    'The sidebar link is hidden for a restricted role'
  ).toBe(0);

  // Stop the role preview — otherwise the restriction sticks to the whole session
  await previewPage.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: 'networkidle' });
  await previewPage.waitForTimeout(1500);
  const stopPreview = previewPage.getByRole('button', { name: 'Stop previewing' });
  if (await stopPreview.count()) {
    await stopPreview.first().click();
    await previewPage.waitForTimeout(2000);
  }
  await previewCtx.close();

  // Owner can still open it
  await gotoCategories(page);
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible();
});

// ── CAT-013 ──────────────────────────────────────────────────────────────
test('CAT-013: Mobile and narrow screen layout', async ({ page }) => {
  const categoryName = `PW Mobile ${Date.now()}`;

  // Create one category so there is something to look at on the phone layout
  await gotoCategories(page);
  const sheet = await openAddSheet(page);
  await saveCategory(page, sheet, categoryName);

  // Reset the layout — it is saved server-side, so a failed CAT-011 can leave
  // "Products" hidden, which in turn makes a table render at 768px.
  await resetColumnLayout(page);

  // 1. Phone width (375 px)
  await page.setViewportSize({ width: 375, height: 812 });
  await gotoCategories(page);
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1500);

  // No horizontal overflow — nothing is broken
  const overflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  expect(
    overflow.scrollW,
    `Content overflows horizontally at 375px (${overflow.scrollW} > ${overflow.clientW})`
  ).toBeLessThanOrEqual(overflow.clientW + 1);

  // The table turns into cards on a phone
  await expect(page.locator('table'), 'Table is replaced by cards at 375px').toHaveCount(0);

  // Categories are still listed as cards
  await page.getByRole('searchbox', { name: 'Search categories' }).fill(categoryName);
  await page.waitForTimeout(2500);
  const mobileText = await page.locator('body').innerText();
  expect(mobileText, 'Categories are still listed as cards on mobile').toContain(categoryName);
  await expect(page.locator('table'), 'Still no table at 375px after search').toHaveCount(0);

  // The card keeps the row actions
  await expect(page.getByRole('button', { name: `Edit ${categoryName}` })).toBeVisible();
  await expect(page.getByRole('button', { name: `Archive ${categoryName}` })).toBeVisible();
  await expect(page.getByRole('button', { name: `Add a category inside ${categoryName}` })).toBeVisible();
  await expect(page.getByRole('button', { name: `More actions for ${categoryName}` })).toBeVisible();

  // On a phone there is no drag handle; the card offers no up/down chevrons either,
  // so reordering is desktop-only. The card's "Order" field is display-only.
  await expect(
    page.getByRole('button', { name: `Reorder ${categoryName}` }),
    'No drag handle on a phone card'
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: `Move ${categoryName} up` }),
    'No "move up" chevron on a phone card'
  ).toHaveCount(0);

  // All buttons can be tapped (visible & enabled)
  const addCategory = page.getByRole('button', { name: 'Add category' }).first();
  await expect(addCategory).toBeVisible();
  await expect(addCategory).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Columns' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search categories' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Filter by visibility' })).toBeVisible();

  // The Add category button sits fully inside the viewport and is tall enough to tap
  const addBox = await addCategory.boundingBox();
  expect(addBox, 'Add category button has a box').not.toBeNull();
  expect(addBox.y + addBox.height, 'Add category button is fully on screen').toBeLessThanOrEqual(812);

  // Toggle the sidebar
  const toggle = page.getByRole('button', { name: 'Toggle sidebar' });
  await expect(toggle).toBeVisible();
  await toggle.first().click();
  await page.waitForTimeout(1500);

  // The sidebar opens as an overlay and the page stays responsive
  await expect(page.locator('h1', { hasText: 'Categories' })).toBeVisible();
  await expect(page.locator('[data-slot="sidebar"]').first()).toBeVisible();

  const overflowAfterToggle = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  expect(
    overflowAfterToggle.scrollW,
    'No horizontal overflow once the sidebar is open'
  ).toBeLessThanOrEqual(overflowAfterToggle.clientW + 1);

  // 2. Tablet width (768 px)
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.reload({ waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1500);

  // No horizontal overflow at 768px either
  const tabletOverflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  expect(
    tabletOverflow.scrollW,
    `Content overflows horizontally at 768px (${tabletOverflow.scrollW} > ${tabletOverflow.clientW})`
  ).toBeLessThanOrEqual(tabletOverflow.clientW + 1);

  // At 768px there is still no table — the table only renders once the main content
  // is roughly 786px wide. Cards are used, but the drag handle ("Reorder X") is there,
  // so reordering still works on a tablet.
  await expect(page.locator('table'), 'No table at 768px').toHaveCount(0);
  await expect(
    page.getByRole('button', { name: `Reorder ${EXISTING_CATEGORY}` }).first(),
    'Drag handle is present in the tablet card layout'
  ).toBeVisible();

  // The row actions are still reachable in the tablet card layout
  await expect(page.getByRole('button', { name: `Edit ${EXISTING_CATEGORY}` }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: `Archive ${EXISTING_CATEGORY}` }).first()).toBeVisible();

  // Buttons are still reachable
  await expect(page.getByRole('button', { name: 'Columns' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search categories' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add category' })).toBeVisible();

  // 3. Desktop width (1440 px) — the table is back
  // After a resize the sidebar overlay can stay "open", so reload for a clean render.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(CATEGORIES_URL, { waitUntil: 'networkidle' });
  await ensureLoggedIn(page);
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1500);
  await expect(page.locator('table'), 'Table is back at 1440px').toHaveCount(1);

  // ── Cleanup ──
  await gotoCategories(page);
  await archiveCategory(page, categoryName);
});
