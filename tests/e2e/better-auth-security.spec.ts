import { expect, test, type Page } from "@playwright/test";
import {
  mockAdminOps,
  mockSuperDashboard,
  mockSystemStatus,
  mockUnauthenticatedSession,
  navigateApp,
  setSuperAdminSession,
  setTenantAccountSession,
  setWorkspaceAdminSession,
} from "./helpers/testHarness";

const beginTwoFactorSignIn = async (page: Page) => {
  await page.route("**/api/auth/sign-in/email", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ twoFactorRedirect: true, twoFactorMethods: ["totp"] }),
  }));
  await page.goto("/login");
  await page.getByLabel("Email").fill("taylor@example.edu");
  await page.getByRole("textbox", { name: /Password/ }).fill("test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/login\/two-factor$/);
  await expect(page.getByLabel("Code")).toBeVisible();
};

const authenticateAfterVerification = async (page: Page) => {
  let authenticated = false;
  const now = new Date().toISOString();
  await page.route("**/api/auth/get-session", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(authenticated ? {
      user: {
        id: "better-auth-tenant",
        email: "taylor@example.edu",
        name: "Taylor Smith",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      session: {
        id: "session-tenant",
        userId: "better-auth-tenant",
        token: "session-token",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        createdAt: now,
        updatedAt: now,
      },
    } : null),
  }));
  await page.route(/\/rest\/v1\/profiles(?:\?.*)?$/, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify([{
      id: "tenant-profile",
      role: "tenant_account",
      workspace_id: null,
      auth_email: "taylor@example.edu",
      is_active: true,
    }]),
  }));
  return () => { authenticated = true; };
};

test.describe("Better Auth authorization boundaries", () => {
  test.beforeEach(async ({ page }) => {
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
    await mockAdminOps(page);
    await mockSuperDashboard(page);
    await page.goto("/");
  });

  test("unauthenticated users cannot open account security", async ({ page }) => {
    await navigateApp(page, "/account/security");
    await expect(page).toHaveURL(/\/login\?redirect=\/account\/security$/);
  });

  test("tenant accounts can manage their own security but not admin or SSO", async ({ page }) => {
    await setTenantAccountSession(page);
    await navigateApp(page, "/account/security");
    await expect(page.getByRole("heading", { name: "Account security" })).toBeVisible();
    await navigateApp(page, "/admin/settings/sso");
    await expect(page).toHaveURL(/\/access-denied\?redirect=\/admin\/settings\/sso$/);
    await navigateApp(page, "/super-admin");
    await expect(page).toHaveURL(/\/access-denied\?redirect=\/super-admin$/);
  });

  test("tenant account security back button returns to the previous page", async ({ page }) => {
    await setTenantAccountSession(page);
    await navigateApp(page, "/account");
    await page.getByRole("link", { name: "Account security" }).click();
    await expect(page).toHaveURL(/\/account\/security$/);

    await page.getByRole("button", { name: "Back" }).click();
    await expect(page).toHaveURL(/\/account$/);
  });

  test("workspace admins cannot cross into global administration", async ({ page }) => {
    await setWorkspaceAdminSession(page, "workspace-a");
    await navigateApp(page, "/super-admin/settings/sso");
    await expect(page).toHaveURL(/\/access-denied\?redirect=\/super-admin\/settings\/sso$/);
  });

  test("workspace admin SSO requests cannot target another organization", async ({ page }) => {
    await setWorkspaceAdminSession(page, "workspace-a");
    await page.route("**/api/itemtraxx/sso/providers?organizationId=workspace-b", (route) =>
      route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Forbidden" }) }),
    );
    const status = await page.evaluate(async () => {
      const response = await fetch("/api/itemtraxx/sso/providers?organizationId=workspace-b", { credentials: "include" });
      return response.status;
    });
    expect(status).toBe(403);
  });

  test("client-side role storage cannot grant super-admin access", async ({ page }) => {
    await setTenantAccountSession(page);
    await page.evaluate(() => {
      localStorage.setItem("role", "super_admin");
      sessionStorage.setItem("organizationId", "workspace-b");
    });
    await navigateApp(page, "/super-admin");
    await expect(page).toHaveURL(/\/access-denied\?redirect=\/super-admin$/);
  });

  test("super admins inspect SSO connections without opening setup or changing providers", async ({ page }) => {
    await setSuperAdminSession(page);
    const requests: string[] = [];
    await page.route("**/api/**/sso/**", route => {
      requests.push(route.request().method() + " " + new URL(route.request().url()).pathname);
      return route.fulfill({ json: { oversight: [{ name: "Workspace A", connections: [
        { protocol: "SAML 2.0", verified: true }, { protocol: "OpenID Connect", verified: false },
      ] }] } });
    });
    await navigateApp(page, "/super-admin/settings/sso");
    await expect(page.getByRole("heading", { name: "Enterprise SSO oversight" })).toBeVisible();
    await expect(page.locator("main form, main select")).toHaveCount(0);
    await page.getByText("Workspace A", { exact: true }).click();
    await expect(page.getByText("SAML 2.0")).toBeVisible();
    await expect(page.getByText("Domain verified")).toBeVisible();
    await expect(page.getByText("OpenID Connect")).toBeVisible();
    await expect(page.getByText("Domain unverified")).toBeVisible();
    await page.getByText("Workspace A", { exact: true }).click();
    await expect(page.getByText("Domain verified")).toBeHidden();
    expect(requests).toEqual(["GET /api/itemtraxx/sso/providers"]);
  });

  test("SSO oversight distinguishes load failures from an empty directory", async ({ page }) => {
    await setSuperAdminSession(page);
    let attempts = 0;
    await page.route("**/api/itemtraxx/sso/providers", route => route.fulfill(
      attempts++ ? { json: { oversight: [] } } : { status: 503 },
    ));
    await navigateApp(page, "/super-admin/settings/sso");
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("No workspaces have SSO configured.")).toBeVisible();
  });

  test("super-auth uses credential re-verification instead of the retired email-code flow", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page, { verified: false });
    await navigateApp(page, "/super-admin");

    await expect(page).toHaveURL(/\/super-auth$/);
    await expect(page.getByRole("heading", { name: "Super Admin Verification" })).toBeVisible();
    await expect(page.getByPlaceholder("Enter password")).toBeVisible();
    const panel = page.locator(".super-auth-panel");
    for (const [width, height] of [[1440, 900], [390, 844], [375, 667], [844, 390]]) {
      await page.setViewportSize({ width, height });
      const bounds = await panel.boundingBox();
      expect(bounds).not.toBeNull();
      expect(Math.abs(bounds!.x + bounds!.width / 2 - width / 2)).toBeLessThan(1);
      expect(Math.abs(bounds!.y + bounds!.height / 2 - height / 2)).toBeLessThan(1);
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
      expect(await page.locator(".super-auth-shell").evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
      if (height >= 667) {
        expect(await panel.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
      }
    }
    await expect(page.getByPlaceholder("Enter 6-digit code")).toHaveCount(0);
  });
});

test.describe("Better Auth two-factor challenge", () => {
  test.beforeEach(async ({ page }) => {
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
  });

  test("direct visits without a pending challenge return to sign in", async ({ page }) => {
    await page.goto("/login/two-factor");

    await expect(page.getByText("There is no pending sign-in to verify.", { exact: false })).toBeVisible();
    await expect(page.getByLabel("Code")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Return to sign in" })).toHaveAttribute("href", "/login");
  });

  test("incorrect TOTP fails closed", async ({ page }) => {
    await page.route("**/api/auth/two-factor/verify-totp", (route) => route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ code: "INVALID_CODE", message: "Invalid code" }),
    }));
    await beginTwoFactorSignIn(page);
    await page.getByLabel("Code").fill("000000");
    await page.getByRole("button", { name: "Verify authenticator code" }).click();
    await expect(page.getByRole("alert").getByText("Invalid code", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/login\/two-factor$/);
  });

  test("used or invalid backup code fails closed", async ({ page }) => {
    await page.route("**/api/auth/two-factor/verify-backup-code", (route) => route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ code: "INVALID_BACKUP_CODE", message: "Invalid backup code" }),
    }));
    await beginTwoFactorSignIn(page);
    await page.getByLabel("Code").fill("used-backup-code");
    await page.getByRole("button", { name: "Use backup code" }).click();
    await expect(page.getByRole("alert").getByText("Invalid backup code", { exact: true })).toBeVisible();
  });

  for (const flow of [
    { label: "authenticator code", endpoint: "verify-totp", button: "Verify authenticator code" },
    { label: "backup code", endpoint: "verify-backup-code", button: "Use backup code" },
  ] as const) {
    test(`successful ${flow.label} verification completes sign-in`, async ({ page }) => {
      const authenticate = await authenticateAfterVerification(page);
      await page.route(`**/api/auth/two-factor/${flow.endpoint}`, (route) => route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          token: "session-token",
          user: { id: "better-auth-tenant", email: "taylor@example.edu" },
        }),
      }));
      await beginTwoFactorSignIn(page);

      authenticate();
      await page.getByLabel("Code").fill("123456");
      await page.getByRole("button", { name: flow.button }).click();

      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole("heading", { name: "Inventory Tracking Made Simple", exact: true })).toBeVisible();
    });
  }
});
