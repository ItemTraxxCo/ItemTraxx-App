import { expect, test, type Page } from "@playwright/test";
import {
  mockAdminOps,
  mockBorrowerEncryptionMode,
  mockSuperWorkspaceMutate,
  mockSystemStatus,
  mockUnauthenticatedSession,
  navigateApp,
  setSuperAdminSession,
  setWorkspaceAdminSession,
  waitForPublicAuthBootstrap,
} from "./helpers/testHarness";

const setTenantAccountSession = async (page: Page) => {
  await page.waitForFunction(() => typeof window.__itemtraxxTest?.setTenantAccountSession === "function");
  await waitForPublicAuthBootstrap(page);
  await page.evaluate(() => window.__itemtraxxTest?.setTenantAccountSession("tenant-e2e"));
};

const dismissFirstRunSurfaces = async (page: Page) => {
  await page.evaluate(() => {
    const completedAt = new Date().toISOString();
    window.localStorage.setItem("itemtraxx:onboarding:v1:tenant_account", completedAt);
    window.localStorage.setItem("itemtraxx:onboarding:v1:workspace_admin", completedAt);
    window.localStorage.setItem(
      "itemtraxx-cookie-consent",
      JSON.stringify({
        version: 2,
        preferences: { analytics: false, diagnostics: false },
        updatedAt: completedAt,
      })
    );
  });
};

test.describe("workspace model role surfaces", () => {
  test.beforeEach(async ({ page }) => {
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
    await mockAdminOps(page);
    await mockBorrowerEncryptionMode(page);
    await page.route("**/rest/v1/**", async (route) => {
      const url = new URL(route.request().url());
      const table = url.pathname.split("/").at(-1);
      const rows = table === "items"
        ? [{ id: "item-1", name: "Camera", barcode: "CAM-1", status: "available" }]
        : table === "borrowers"
        ? [{ id: "borrower-1", username: "Borrower One", borrower_id: "B-1" }]
        : [];
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rows) });
    });
  });

  test("Tenant Account receives flat reduced views and its own session controls", async ({ page }) => {
    const revokedSessionIds: string[] = [];
    const currentSession = {
      id: "session-1",
      device_id: "device-1",
      device_label: "Front desk",
      user_agent: null,
      login_method: "password",
      login_location: "regular_login",
      general_location: "Portland, OR",
      created_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
      is_current: true,
    };
    const remoteSession = {
      id: "session-2",
      device_id: "device-2",
      device_label: "Home laptop",
      user_agent: null,
      login_method: "magic_link",
      login_location: "regular_login",
      general_location: "Seattle, WA",
      created_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
      is_current: false,
    };
    await page.route(/\/functions(?:\/v1)?\/admin-ops(?:\?.*)?$/, async (route) => {
      const body = route.request().postDataJSON() as { action?: string; payload?: { session_id?: string } };
      if (body.action !== "list_sessions" && body.action !== "revoke_session") {
        await route.fallback();
        return;
      }
      if (body.action === "revoke_session" && body.payload?.session_id) {
        revokedSessionIds.push(body.payload.session_id);
      }
      const data = body.action === "list_sessions"
        ? { sessions: [currentSession, ...(revokedSessionIds.includes(remoteSession.id) ? [] : [remoteSession])] }
        : { revoked: true };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data }) });
    });
    await page.goto("/");
    await dismissFirstRunSurfaces(page);
    await setTenantAccountSession(page);

    await navigateApp(page, "/items");
    await expect(page.getByRole("heading", { name: "Items" })).toBeVisible();
    await expect(page.getByText("Camera")).toBeVisible();
    await expect(page.getByRole("columnheader")).toHaveCount(3);

    await navigateApp(page, "/borrowers");
    await expect(page.getByText("Borrower One")).toBeVisible();
    await expect(page.getByRole("columnheader")).toHaveCount(2);

    await navigateApp(page, "/settings");
    await expect(page.getByRole("heading", { name: "Device sessions" })).toBeVisible();
    await expect(page.getByText(/Front desk/)).toBeVisible();

    await navigateApp(page, "/account");
    const consent = page.getByRole("dialog", { name: "Cookie preferences" });
    if (await consent.isVisible()) await consent.getByRole("button", { name: "Essential only" }).click();
    await expect(page.getByRole("heading", { name: "Active Devices" })).toBeVisible();
    await expect(page.getByText("Select device")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Open actions for Front desk" })).toHaveCount(0);

    const remoteActions = page.getByRole("button", { name: "Open actions for Home laptop" });
    await expect(remoteActions).toBeVisible();
    await remoteActions.click();
    const revokeMenuItem = page.getByRole("menuitem", { name: "Revoke device" });
    await expect(revokeMenuItem).toBeVisible();
    expect(await revokeMenuItem.evaluate((element) => getComputedStyle(element).color)).toMatch(
      /rgb\((185, 28, 28|248, 113, 113)\)/,
    );
    await revokeMenuItem.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "artifacts/session-revocation-ui.png", fullPage: false });
    let confirmationSeen = false;
    page.once("dialog", async (dialog) => {
      confirmationSeen = true;
      expect(dialog.type()).toBe("confirm");
      expect(dialog.message()).toContain("Home laptop");
      await dialog.accept();
    });
    await revokeMenuItem.click();
    expect(confirmationSeen).toBe(true);
    await expect.poll(() => revokedSessionIds).toContain("session-2");
    await expect(page.getByText("Home laptop")).toHaveCount(0);
  });

  test("Workspace Admin item creation requires an explicit access choice", async ({ page }) => {
    await page.route(/\/functions(?:\/v1)?\/workspace-admin-mutate(?:\?.*)?$/, async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [] }) });
    });
    await page.goto("/");
    await dismissFirstRunSurfaces(page);
    await setWorkspaceAdminSession(page);
    await navigateApp(page, "/admin/items");

    await page.getByRole("button", { name: "+ Add item",exact:true }).click();
    const all = page.getByRole("button", { name: "All Tenant Accounts" });
    const restricted = page.getByRole("button", { name: "Specific Tenant Accounts" });
    await expect(all).toHaveAttribute("aria-pressed", "false");
    await expect(restricted).toHaveAttribute("aria-pressed", "false");
    await page.getByPlaceholder("Item name").fill("Explicit choice item");
    await page.getByPlaceholder("Barcode", { exact: true }).fill("EXPLICIT-1");
    await page.getByRole("button", { name: "Add item",exact:true }).click();
    await expect(page.getByRole("alert").getByText("Choose All Tenant Accounts or select at least one specific account.", { exact: true })).toBeVisible();
  });

  test("Super Admin can manage Tenant Accounts across workspaces", async ({ page }) => {
    const actions: string[] = [];
    const superOpsActions: string[] = [];
    await mockSuperWorkspaceMutate(page);
    await page.route(/\/functions(?:\/v1)?\/super-ops(?:\?.*)?$/, async (route) => {
      const body = route.request().postDataJSON() as { action?: string };
      superOpsActions.push(body.action ?? "");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: body.action === "verify_password" ? { verified: true } : {} }),
      });
    });
    await page.route(/\/functions(?:\/v1)?\/super-admin-mutate(?:\?.*)?$/, async (route) => {
      const body = route.request().postDataJSON() as { action?: string; payload?: Record<string, unknown> };
      actions.push(body.action ?? "");
      if (body.action === "list_tenant_accounts") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            data: [{
              id: "account-1",
              workspace_id: "tenant-1",
              workspace_name: "Demo Tenant",
              auth_email: "desk@demo.test",
              role: "tenant_account",
              is_active: true,
              deleted_at: null,
              created_at: new Date().toISOString(),
            }],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, data: { success: true } }),
      });
    });
    await page.goto("/");
    await dismissFirstRunSurfaces(page);
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/tenant-accounts");

    await expect(page.getByRole("heading", { name: "Tenant accounts" })).toBeVisible();
    await page.getByRole("row").filter({hasText:"desk@demo.test"}).click();
    const emailInput = page.getByRole("textbox", { name: "Email for Demo Tenant" });
    const saveEmail = page.getByRole("button", { name: "Save email" });
    await expect(emailInput).toHaveValue("desk@demo.test");
    await expect(saveEmail).toBeDisabled();
    await emailInput.fill("new-desk@demo.test");
    await expect(saveEmail).toBeEnabled();
    await page.getByRole("button", { name: "Suspend" }).click();
    const stepUpModal = page.locator(".stepup-modal");
    await expect(stepUpModal).toBeVisible();
    await stepUpModal.getByPlaceholder("Type CONFIRM").fill("CONFIRM");
    await stepUpModal.getByPlaceholder("Enter super admin password").fill("current-password");
    await stepUpModal.getByRole("button", { name: "Suspend", exact: true }).click();
    await expect.poll(() => superOpsActions).toContain("verify_password");
    await expect.poll(() => actions).toContain("set_tenant_account_status");
  });
});
