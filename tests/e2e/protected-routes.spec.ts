import { expect, test } from "@playwright/test";
import {
  mockAdminOps,
  mockBorrowerEncryptionMode,
  navigateApp,
  seedCookieConsent,
  mockSuperDashboard,
  mockSystemStatus,
  mockUnauthenticatedSession,
  setSuperAdminSession,
  setIndividualAccountSession,
  setTenantAccountSession,
  setWorkspaceAdminSession,
} from "./helpers/testHarness";

test.describe("Protected route smoke tests", () => {
  test.beforeEach(async ({ page }) => {
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
    await mockAdminOps(page);
    await mockBorrowerEncryptionMode(page);
    await mockSuperDashboard(page);
  });

  test("Workspace Admin can reach admin home and status tracking", async ({ page }) => {
    await page.goto("/");
    await setWorkspaceAdminSession(page);

    await navigateApp(page, "/admin");
    await expect(page.getByRole("heading", { name: "Workspace overview", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation").getByRole("link", { name: "Item status",exact:true })).toBeVisible();

    await navigateApp(page, "/admin/item-status");
    await expect(page.getByRole("heading", { name: "Item status", exact: true })).toBeVisible();
  });

  test("Item Status Tracking shows loading until its initial settings and history requests finish", async ({ page }, testInfo) => {
    let releaseSettings!: () => void;
    let markSettingsRequested!: () => void;
    const settingsGate = new Promise<void>((resolve) => {
      releaseSettings = resolve;
    });
    const settingsRequested = new Promise<void>((resolve) => {
      markSettingsRequested = resolve;
    });

    await page.route(/\/functions(?:\/v1)?\/admin-ops(?:\?.*)?$/, async (route) => {
      const body = route.request().postDataJSON() as { action?: string } | undefined;
      if (body?.action !== "get_workspace_settings") {
        await route.fallback();
        return;
      }

      markSettingsRequested();
      await settingsGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { feature_flags: { enable_status_tracking: true } },
        }),
      });
    });

    await page.goto("/");
    await setWorkspaceAdminSession(page);
    await navigateApp(page, "/admin/item-status");
    await expect(page.getByRole("heading", { name: "Item status", exact: true })).toBeVisible();
    await settingsRequested;
    await expect(page.getByRole("status",{name:"Loading status tracking"})).toBeVisible();
    await expect(page.getByText("Loading status history...")).toBeVisible();
    const bone = page.locator("tbody[aria-busy] .mgr-bone").first();
    await expect(bone).toHaveCSS("animation-duration", "1.25s");
    await expect(bone).toHaveCSS("animation-direction", "alternate");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(bone).toHaveCSS("animation-name", "none");
    await expect(page.getByText("No status history found.")).toHaveCount(0);
    await testInfo.attach("item-status-tracking-loading", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    releaseSettings();
    await expect(page.getByText("No status history found.")).toBeVisible();
    await expect(page.getByText("Loading status history...")).toHaveCount(0);
  });

  test("Individual account lands on checkout and opens its private manager from My Account", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(()=>localStorage.setItem("itemtraxx:onboarding:v1:individual_account",new Date().toISOString()))
    await setIndividualAccountSession(page);

    await navigateApp(page, "/checkout");
    await expect(page).toHaveURL(/\/checkout$/);
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("menuitem", { name: "My Account" }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByRole("heading", { name: "My inventory", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name:"Items",exact:true })).toHaveAttribute("href", "/account/items");
    await expect(page.getByRole("link", { name: /Tenant Accounts/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Admin Access" })).toHaveCount(0);

    await page.getByRole("link",{name:"Checkout & return",exact:true}).click()
    await expect(page).toHaveURL(/\/checkout$/)
    await expect(page.locator(".checkout-page")).toBeVisible()
    await expect(page.locator(".mgr-side")).toHaveCount(0)
    await navigateApp(page, "/admin");
    await expect(page).toHaveURL(/\/access-denied\?redirect=\/admin$/);
  });

  test("Workspace Admin item logs show the tenant account that completed each transaction", async ({ page }) => {
    await page.route(/\/rest\/v1\/item_logs(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([{
          id: "log-e2e",
          workspace_id: "tenant-e2e",
          item_id: "item-e2e",
          checked_out_by: "borrower-e2e",
          action_type: "checkout",
          action_time: "2026-07-28T12:00:00.000Z",
          performed_by: "tenant-account-e2e",
          item: { name: "Camera", barcode: "CAM-100" },
          borrower: { username: "Maya Chen", borrower_id: "STU-100" },
        }]),
      });
    });
    await page.route(/\/rest\/v1\/profiles(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([{ id: "tenant-account-e2e", auth_email: "long-tenant-account-name-for-library@example.edu" }]),
      });
    });

    await page.goto("/");
    await setWorkspaceAdminSession(page);
    await navigateApp(page, "/admin/logs");

    await expect(page.getByRole("columnheader", { name: "Tenant Account" })).toBeVisible();
    await expect(page.getByText("long-tenant-account-name-for-library@example.edu")).toBeVisible();
    await expect(page.locator(".tenant-account-cell")).toHaveAttribute("title", "long-tenant-account-name-for-library@example.edu");
  });

  test("offline queue toast follows real queue storage transitions", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => {
      localStorage.setItem("itemtraxx:onboarding:v1:workspace_admin", new Date().toISOString());
    });
    await setWorkspaceAdminSession(page);
    // Use the admin shell so this app-level queue test does not race the
    // checkout page's independent background replay loop.
    await navigateApp(page, "/admin");

    const toast = page.locator(".toast-bottom-left");
    await expect(toast).toHaveCount(0);

    await page.evaluate(async () => {
      await window.__itemtraxxTest?.offlineCheckoutQueue.queue({
        borrower_id: "borrower-shell-e2e",
        item_barcodes: ["ITEM-SHELL-E2E"],
        action_type: "checkout",
        operation_id: "operation-shell-e2e",
      });
      window.dispatchEvent(
        new StorageEvent("storage", { key: "itemtraxx:checkout-offline-buffer:v1" }),
      );
    });
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("1 transaction waiting to sync.");

    await page.evaluate(async () => {
      await window.__itemtraxxTest?.offlineCheckoutQueue.write([]);
      window.dispatchEvent(
        new StorageEvent("storage", { key: "itemtraxx:checkout-offline-buffer:v1" }),
      );
    });
    await expect(toast).toHaveCount(0);
  });

  test("tenant account links to account security and reflects available pagination", async ({ page }) => {
    let itemPage = 0;
    await page.route(/\/rest\/v1\/borrowers(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([{
          id: "borrower-1",
          workspace_id: "tenant-e2e",
          username: "Maya Chen",
          borrower_id: "STU-100",
          access_mode: "all",
        }]),
      });
    });
    await page.route(/\/rest\/v1\/items(?:\?.*)?$/, async (route) => {
      const offset = Number(new URL(route.request().url()).searchParams.get("offset") ?? "0");
      itemPage = offset / 20;
      const rows = offset === 0
        ? Array.from({ length: 21 }, (_, index) => ({
            id: `item-${index + 1}`,
            workspace_id: "tenant-e2e",
            name: `Camera ${index + 1}`,
            barcode: `CAM-${index + 1}`,
            serial_number: null,
            status: "available",
            notes: null,
            access_mode: "all",
          }))
        : [{
            id: "item-21",
            workspace_id: "tenant-e2e",
            name: "Camera 21",
            barcode: "CAM-21",
            serial_number: null,
            status: "available",
            notes: null,
            access_mode: "all",
          }];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(rows),
      });
    });

    await page.goto("/");
    await setTenantAccountSession(page);
    await navigateApp(page, "/account");

    await expect(page.getByRole("link", { name: "Account security" })).toHaveAttribute("href", "/account/security");
    const paginations = page.locator(".account-pagination");
    const borrowerPagination = paginations.nth(0);
    const itemPagination = paginations.nth(1);
    await expect(borrowerPagination.getByRole("button", { name: "‹ Previous 20" })).toBeDisabled();
    await expect(borrowerPagination.getByRole("button", { name: "Next 20 ›" })).toBeDisabled();
    await expect(itemPagination.getByRole("button", { name: "‹ Previous 20" })).toBeDisabled();
    await expect(itemPagination.getByRole("button", { name: "Next 20 ›" })).toBeEnabled();
    await expect(itemPagination.getByRole("button", { name: "‹ Previous 20" })).toHaveCSS("opacity", "0.55");

    await itemPagination.getByRole("button", { name: "Next 20 ›" }).click();
    await expect.poll(() => itemPage).toBe(1);
    await expect(itemPagination.getByRole("button", { name: "‹ Previous 20" })).toBeEnabled();
    await expect(itemPagination.getByRole("button", { name: "Next 20 ›" })).toBeDisabled();
  });

  test("onboarding completion survives reload", async ({ page, baseURL }) => {
    await seedCookieConsent(page, baseURL);
    await page.goto("/");
    await page.evaluate(() => {
      localStorage.removeItem("itemtraxx:onboarding:v1:tenant_account");
    });
    await setTenantAccountSession(page);
    await navigateApp(page, "/checkout");

    const dialog = page.getByRole("dialog", { name: /ItemTraxx onboarding step/ });
    await expect(dialog).toBeVisible();
    const offer = page.getByRole("alertdialog", { name: "Download offline pack?" });
    await expect(offer).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close onboarding" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(offer).toBeVisible();
    await expect(offer).toHaveCSS("position", "fixed");
    await expect(offer).toHaveCSS("bottom", "24px");
    await expect(offer).toHaveCSS("right", "24px");
    await expect(page.locator("html")).toHaveCSS("zoom", "0.9");
    await expect.poll(() =>
      page.evaluate(() => localStorage.getItem("itemtraxx:onboarding:v1:tenant_account")),
    ).not.toBeNull();

    await page.reload();
    await expect(page).toHaveURL(/\/checkout$/);
    await page.waitForFunction(
      () => typeof window.__itemtraxxTest?.setTenantAccountSession === "function",
    );
    await page.evaluate(() => window.__itemtraxxTest?.setTenantAccountSession("tenant-e2e"));
    await expect(dialog).toHaveCount(0);
  });

  test("authenticated users can dismiss a degraded incident without changing its status link", async ({ page }) => {
    await page.route(/\/functions(?:\/v1)?\/system-status(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "degraded",
          incident_summary: "Checkout latency is elevated",
          checked_at: "2026-07-13T12:00:00.000Z",
          maintenance: { enabled: false, message: "" },
        }),
      });
    });
    await page.goto("/");
    await setTenantAccountSession(page);
    await navigateApp(page, "/checkout");

    const banner = page.getByRole("status").filter({ hasText: "Checkout latency is elevated" });
    await expect(banner).toBeVisible();
    await expect(banner.getByRole("link", { name: "View status" })).toHaveAttribute(
      "href",
      "https://status.itemtraxx.com",
    );
    await banner.getByRole("button").click();
    await expect(banner).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("itemtraxx-incident-dismissed"))).toBe(
      "2026-07-13T12:00:00.000Z",
    );
  });

  for (const path of ["/checkout", "/admin"]) {
    test(`E2E first mount of protected ${path} does not use public auth bootstrap`, async ({ page }) => {
      let publicSessionRequests = 0;
      await page.route("**/api/auth/get-session", async (route) => {
        publicSessionRequests += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: "null",
        });
      });

      await page.goto(path);

      await expect(page).toHaveURL(new RegExp(`/login\\?redirect=${path.replaceAll("/", "\\/")}$`));
      await page.waitForFunction(() => window.__itemtraxxTest !== undefined);
      await page.waitForLoadState("networkidle");
      expect(publicSessionRequests).toBe(0);
      expect(
        await page.evaluate(() => document.documentElement.dataset.itemtraxxPublicAuth)
      ).toBeUndefined();
    });
  }

  test("a signed-in account without the required role sees access denied", async ({ page }) => {
    await page.goto("/");
    await setTenantAccountSession(page);

    await navigateApp(page, "/admin");

    await expect(page).toHaveURL(/\/access-denied\?redirect=\/admin$/);
    await expect(
      page.getByRole("heading", { name: "You don’t have access to this page." }),
    ).toBeVisible();
  });

  test("super admin can reach dashboard", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);

    await navigateApp(page, "/super-admin");
    await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
    await page.getByRole("link", {name:"Control center",exact:true}).click();
    await expect(page.getByRole("heading", { name: "Control center" })).toBeVisible();
  });

  test("Workspace Admin remains signed in after the verification timestamp is old", async ({ page }) => {
    await page.goto("/");
    await setWorkspaceAdminSession(page);
    await page.evaluate(async () => {
      const { setAuthStateFromBackend } = await import("/src/store/authState.ts");
      setAuthStateFromBackend({
        role: "workspace_admin",
        adminVerifiedAt: new Date(Date.now() - 15 * 60_000 - 1).toISOString(),
      });
    });

    await navigateApp(page, "/admin");

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Workspace overview", exact: true })).toBeVisible();
  });

  test("Workspace Admin verification survives a same-session bootstrap", async ({ page }) => {
    await page.goto("/");
    await setWorkspaceAdminSession(page);
    await page.evaluate(async () => {
      const { applyHttpSessionSummary } = await import("/src/services/auth/sessionBootstrap.ts");
      await applyHttpSessionSummary({
        authenticated: true,
        user: {
          id: "user-e2e-admin",
          email: "tenant.admin@example.com",
          last_sign_in_at: new Date().toISOString(),
        },
        profile: {
          role: "workspace_admin",
          workspace_id: "tenant-e2e",
          auth_email: "tenant.admin@example.com",
          is_active: true,
        },
      });
    });

    await navigateApp(page, "/admin");

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Workspace overview", exact: true })).toBeVisible();
  });

  test("super-admin session remains available after the verification timestamp is old", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await page.evaluate(async () => {
      const { setAuthStateFromBackend } = await import("/src/store/authState.ts");
      setAuthStateFromBackend({
        role: "super_admin",
        hasSecondaryAuth: true,
        superVerifiedAt: new Date(Date.now() - 15 * 60_000 - 1).toISOString(),
      });
    });

    await navigateApp(page, "/super-admin");

    await expect(page).toHaveURL(/\/super-admin$/);
    await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  });
});
