import { expect, test } from "@playwright/test";
import {
  mockAdminOps,
  mockSystemStatus,
  mockUnauthenticatedSession,
  navigateApp,
  seedCookieConsent,
  setTenantAccountSession,
} from "./helpers/testHarness";

test.describe("Checkout borrower ownership regression", () => {
  test("checkout by borrower A, borrower B blocked, return by borrower A allowed", async ({
    page,
    baseURL,
  }) => {
    await seedCookieConsent(page, baseURL);
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
    await mockAdminOps(page);

    let releaseUnknown!: () => void;
    const unknownPending = new Promise<void>(resolve => { releaseUnknown = resolve; });
    let checkedOutBy: string | null = null;
    const borrowerByBorrowerId: Record<string, { id: string; username: string; borrower_id: string }> = {
      BRWRA: { id: "borrower-a", username: "Borrower A", borrower_id: "BRWRA" },
      BRWRB: { id: "borrower-b", username: "Borrower B", borrower_id: "BRWRB" },
    };

    let directBorrowerLookupAttempted = false;
    await page.route("**/rest/v1/borrowers?**", async (route) => {
      directBorrowerLookupAttempted = true;
      await route.fulfill({ status: 403, contentType: "application/json", body: "[]" });
    });

    await page.route(/\/functions(?:\/v1)?\/checkout-borrower-lookup(?:\?.*)?$/, async (route) => {
      const body = route.request().postDataJSON() as { borrower_id: string };
      const borrowerId = body.borrower_id;
      const row = borrowerByBorrowerId[borrowerId];
      if (!row) await unknownPending;
      await route.fulfill({
        status: row ? 200 : 404,
        contentType: "application/json",
        body: JSON.stringify(row ? { data: row } : { error: "Borrower not found" }),
      });
    });

    await page.route("**/rest/v1/items?**", async (route) => {
      const url = new URL(route.request().url());
      const barcodeFilter = url.searchParams.get("barcode");
      const checkedOutByFilter = url.searchParams.get("checked_out_by");
      const checkedOutByBorrower = checkedOutByFilter?.replace("eq.", "") ?? "";

      const itemRow = {
        id: "item-1",
        name: "Camera A",
        barcode: "ITEM-1",
        status: checkedOutBy ? "checked_out" : "available",
      };

      if (barcodeFilter) {
        const barcode = barcodeFilter.replace("eq.", "");
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(barcode === "ITEM-1" ? [itemRow] : []),
        });
        return;
      }

      if (checkedOutByFilter) {
        if (checkedOutByBorrower === "borrower-b" && checkedOutBy === "borrower-a") {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify([{
              id: "item-2",
              name: "Laptop B",
              barcode: "ITEM-2",
              status: "checked_out",
              checked_out_by: "borrower-b",
            }]),
          });
          return;
        }
        const rows = checkedOutBy === checkedOutByBorrower ? [itemRow] : [];
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(rows),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([]),
      });
    });

    await page.route(/\/functions(?:\/v1)?\/checkoutReturn(?:\?.*)?$/, async (route) => {
      const body = route.request().postDataJSON() as {
        borrower_id: string;
        item_barcodes: string[];
      };
      const borrowerId = body.borrower_id;
      const barcode = body.item_barcodes[0];

      if (barcode !== "ITEM-1") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ success: true, processed: 0, skipped_barcodes: [barcode] }),
        });
        return;
      }

      if (!checkedOutBy) {
        checkedOutBy = borrowerByBorrowerId[borrowerId]?.id ?? null;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ success: true, processed: 1, skipped_barcodes: [] }),
        });
        return;
      }

      if (checkedOutBy === borrowerByBorrowerId[borrowerId]?.id) {
        checkedOutBy = null;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ success: true, processed: 1, skipped_barcodes: [] }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, processed: 0, skipped_barcodes: ["ITEM-1"] }),
      });
    });

    await page.goto("/");
    await page.evaluate(() => {
      window.localStorage.setItem("itemtraxx:onboarding:v1:tenant_account", new Date().toISOString());
    });
    await setTenantAccountSession(page, "tenant-e2e");
    await navigateApp(page, "/checkout");
    await expect(page).toHaveURL(/\/checkout$/);
    await expect(page.getByRole("dialog", { name: "Cookie preferences" })).toHaveCount(0);

    const borrowerInput = page.getByRole("textbox", { name: "Borrower ID" });
    const loadBorrowerButton = page.getByRole("button", { name: "Load borrower" });
    const barcodeInput = page.getByRole("textbox", { name: "Item barcode" });
    const addBarcodeButton = page.getByRole("button", { name: "Add barcode" });
    const completeTransactionButton = page.getByRole("button", { name: "Complete transaction" });

    await borrowerInput.pressSequentially("UNKNOWN");
    await expect(page.locator(".checkout-page .toast")).toHaveCount(0);
    await loadBorrowerButton.click();
    await expect(page.getByRole("button", { name: "Looking up…" })).toBeDisabled();
    await expect(borrowerInput).toHaveValue("UNKNOWN");
    await expect(barcodeInput).toHaveCount(0);
    await expect(completeTransactionButton).toHaveCount(0);
    releaseUnknown();
    await expect(borrowerInput).toBeFocused();
    await expect(page.locator(".checkout-page .toast-body")).toHaveText(
      "Borrower not found. Please check the borrower ID and try again.",
    );

    await expect(page.locator(".checkout-page .toast")).toHaveCount(0, { timeout: 7000 });

    // Editing after a failed lookup must not replay the same error toast.
    await borrowerInput.fill("");
    await borrowerInput.pressSequentially("UNKNOWN");
    await expect(page.locator(".checkout-page .toast")).toHaveCount(0);

    const loadBorrower = async (id: "BRWRA" | "BRWRB") => {
      await borrowerInput.fill(id);
      await loadBorrowerButton.click();
      await expect(page.locator(".checkout-borrower-summary")).toBeVisible();
      await expect(page.getByText(`ID: ${id}`)).toBeVisible();
      await expect(barcodeInput).toBeVisible();
    };

    // 1) Checkout by borrower A.
    await loadBorrower("BRWRA");
    await barcodeInput.fill("ITEM-1");
    await addBarcodeButton.click();
    await expect(page.locator(".tag-checkout", { hasText: "Checkout" })).toBeVisible();
    await completeTransactionButton.click();
    await expect(page.getByText("Transaction complete.")).toBeVisible();
    await expect(borrowerInput).toBeFocused();

    // 2) Borrower B cannot return A's item even though B has another item checked out.
    await loadBorrower("BRWRB");
    await barcodeInput.fill("ITEM-1");
    await addBarcodeButton.click();
    await expect(page.locator(".toast-body", { hasText: "Item already checked out." })).toHaveText("Item already checked out.");

    await page.getByRole("button", { name: "Change", exact: true }).click();
    await page.getByRole("dialog", { name: "Change borrower?" }).getByRole("button", { name: "Change borrower" }).click();

    // 3) Borrower A can return their own checked-out item.
    await loadBorrower("BRWRA");
    await barcodeInput.fill("ITEM-1");
    await addBarcodeButton.click();
    await expect(page.locator(".tag-return", { hasText: "Return" })).toBeVisible();
    await completeTransactionButton.click();
    await expect(page.getByText("Transaction complete.")).toBeVisible();
    expect(directBorrowerLookupAttempted).toBe(false);
  });
});

test("mixed checkout keeps scanner focus and retries only unprocessed items", async ({ page, baseURL }) => {
  await seedCookieConsent(page, baseURL);
  await mockSystemStatus(page);
  await mockUnauthenticatedSession(page);
  await mockAdminOps(page);
  const borrower = { id: "borrower-mixed", username: "Maya Chen", borrower_id: "BRWR1" };
  const requests: Record<string, unknown>[] = [];
  let releaseScan!: () => void;
  const slowScan = new Promise<void>(resolve => { releaseScan = resolve; });
  let releaseLoans!: () => void;
  const loansPending = new Promise<void>(resolve => { releaseLoans = resolve; });
  let releaseLookup!: () => void;
  const loaded = new Promise<void>(resolve => { releaseLookup = resolve; });
  await page.route(/\/functions(?:\/v1)?\/checkout-borrower-lookup(?:\?.*)?$/, async route => {
    expect(route.request().postDataJSON()).toMatchObject({ borrower_id: "BRWR1", device_id: expect.any(String) });
    await loaded;
    await route.fulfill({ json: { data: borrower } });
  });
  await page.route("**/rest/v1/items?**", async route => {
    const filters = new URL(route.request().url()).searchParams;
    const barcode = filters.get("barcode")?.replace(/^eq\./, "") ?? "ITEM-1";
    if (!filters.has("barcode")) await loansPending;
    if (!filters.has("barcode") && requests.length) return route.fulfill({ json: [] });
    if (barcode === "ITEM-3") await slowScan;
    const loan = barcode === "ITEM-1";
    await route.fulfill({ json: [{
      id: barcode, name: loan ? "Camera" : "Tripod", barcode,
      status: loan ? "checked_out" : "available", checked_out_by: loan ? borrower.id : null,
    }] });
  });
  await page.route(/\/functions(?:\/v1)?\/checkoutReturn(?:\?.*)?$/, async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ json: {
      success: true, processed: 1, skipped_barcodes: requests.length === 1 ? ["ITEM-2"] : [],
    } });
  });

  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("itemtraxx:onboarding:v1:tenant_account", new Date().toISOString()));
  await setTenantAccountSession(page, "tenant-e2e");
  await navigateApp(page, "/checkout");
  const field = page.getByRole("textbox", { name: "Borrower ID" });
  const input = await field.elementHandle();
  await field.fill("BRWR1");
  await field.press("Enter");
  const barcode = page.getByRole("textbox", { name: "Item barcode" });
  await expect(field).toBeDisabled();
  await expect(barcode).toHaveCount(0);
  await expect(page.locator(".checkout-page .bones")).toHaveCount(0);
  releaseLookup();
  await expect(page.getByText("Maya Chen")).toBeVisible();
  await expect(page.locator(".checkout-page .bones i").first()).toBeVisible();
  await expect(barcode).toBeDisabled();
  releaseLoans();
  await expect(barcode).toBeFocused();
  expect(await input.evaluate(el => el.isConnected && el.getAttribute("aria-label") === "Item barcode")).toBe(true);
  await expect(page.locator(".loans")).toHaveText("Camera");
  const batch = page.getByRole("list", { name: "Scanned items" });
  const mod = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control");
  const add = async (code: string) => {
    await barcode.fill(code);
    await barcode.press("Enter");
    await expect(barcode).toBeFocused();
    await expect(barcode).toHaveValue("");
  };
  await add("ITEM-1");
  await expect(batch.getByRole("listitem")).toHaveCount(1);
  await add("ITEM-1");
  await expect(page.getByText("Duplicate scan.")).toBeVisible();
  await expect(batch.getByRole("listitem")).toHaveCount(1);
  await barcode.fill("ITEM-2");
  await barcode.press(mod + "+Enter");
  await expect(page.getByText("Barcode not added.")).toBeVisible();
  await expect(barcode).toHaveValue("ITEM-2");
  await barcode.press("Enter");
  await expect(batch.getByRole("listitem")).toHaveCount(2);
  const prompt = page.getByRole("alertdialog", { name: "Download offline pack?" });
  await expect(prompt).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const done = page.getByRole("button", { name: "Complete transaction" });
  await expect.poll(async () => (await done.evaluate(el => el.getBoundingClientRect().bottom)) <=
    (await prompt.evaluate(el => el.getBoundingClientRect().top)), { timeout: 1500 }).toBe(true);
  await done.click({ trial: true, timeout: 1500 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await barcode.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  await page.evaluate(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => { throw new DOMException("Test permission denied", "NotAllowedError"); },
    });
  });
  await page.getByRole("button", { name: "Use device camera" }).click();
  const camera = page.getByRole("dialog", { name: "Scan item barcode" });
  await expect(camera.getByRole("button", { name: "Close camera" })).toBeFocused();
  await expect(prompt).toBeHidden();
  await expect(camera).toContainText("ITEM-2");
  expect(await camera.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await camera.getByRole("button", { name: "Remove" }).first().click();
  await expect(camera).not.toContainText("ITEM-1");
  await page.keyboard.press(mod + "+z");
  await expect(camera).toContainText("ITEM-1");
  await page.keyboard.press("Escape");
  await expect(camera).toHaveCount(0);
  await expect(barcode).toBeFocused();
  await prompt.getByRole("button", { name: "Not now" }).click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await batch.getByRole("button", { name: "Remove" }).first().click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.keyboard.press(mod + "+z");
  await expect(batch.getByRole("listitem").first()).toContainText("ITEM-1");
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Change borrower?" });
  await expect(dialog).toContainText("1 checkout and 1 return");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(batch.getByRole("listitem")).toHaveCount(2);
  expect(requests).toHaveLength(0);
  const menu = page.getByRole("button", { name: "Open menu" });
  await menu.click();
  await expect(page.getByRole("menu")).toBeVisible();
  const account = page.getByRole("menuitem", { name: "My Account" });
  await account.hover();
  const theme = page.getByRole("menuitem", { name: /mode/i });
  await expect.poll(async () => (await account.boundingBox())?.width).toBe((await theme.boundingBox())?.width);
  await page.mouse.click(8, 200);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(barcode).not.toBeFocused();
  await page.keyboard.press(mod + "+Enter");
  await expect(page.getByText("Some items need attention.")).toBeVisible();
  await expect(batch.getByRole("listitem")).toHaveCount(1);
  await expect(batch).toContainText("ITEM-2");
  await expect(page.getByText("No items currently checked out.")).toBeVisible();
  expect(requests[0]).toMatchObject({
    borrower_id: "BRWR1", item_barcodes: ["ITEM-1", "ITEM-2"], action_type: "auto",
    device_id: expect.any(String), operation_id: expect.any(String),
  });
  await page.getByRole("button", { name: "Retry transaction" }).click();
  await expect(page.getByRole("button", { name: "Download transaction receipt" })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toMatchObject({ borrower_id: "BRWR1", item_barcodes: ["ITEM-2"] });
  await expect(field).toBeFocused();
  const download = page.waitForEvent("download");
  await field.press("Alt+Enter");
  expect((await download).suggestedFilename()).toMatch(/^transaction-receipt-.*\.pdf$/);

  await field.fill("BRWR1");
  await field.press("Enter");
  await expect(barcode).toBeFocused();
  await add("ITEM-3");
  await add("ITEM-4");
  const complete = page.getByRole("button", { name: "Complete transaction" });
  await expect(complete).toBeDisabled();
  releaseScan();
  await expect(complete).toBeEnabled();
  await expect(batch.getByRole("listitem")).toHaveText([/ITEM-3/, /ITEM-4/]);
  for (let i = 5; i <= 12; i++) await add("ITEM-" + i);
  await expect(batch.getByRole("listitem")).toHaveCount(10);
  await expect(complete).toBeEnabled();
  expect(await batch.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  const change = page.getByRole("button", { name: "Change", exact: true });
  await change.click();
  await page.mouse.click(4, 4);
  await expect(dialog).toHaveCount(0);
  await change.click();
  await expect(dialog).toContainText("10 checkouts");
  await dialog.getByRole("button", { name: "Discard and change" }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await expect(batch).toHaveCount(0);
  expect(requests).toHaveLength(2);
});
