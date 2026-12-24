import { expect, test, type Page } from "@playwright/test";
import {
  mockAdminOps,
  mockSystemStatus,
  mockUnauthenticatedSession,
  navigateApp,
  setWorkspaceAdminSession,
} from "./helpers/testHarness";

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
      }),
    );
  });
};

const prepareWorkspaceAdminPage = async (page: Page) => {
  await mockSystemStatus(page);
  await mockUnauthenticatedSession(page);
  await mockAdminOps(page);
  await page.goto("/");
  await dismissFirstRunSurfaces(page);
  await setWorkspaceAdminSession(page);
};

test.describe("core user flows", () => {
  test("tenant account sign-in returns to the requested checkout workflow", async ({ page }) => {
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
    await page.goto("/");
    await dismissFirstRunSurfaces(page);

    const loginRequests: Array<Record<string, unknown>> = [];
    await page.route("**/api/auth/sign-in/email", async (route) => {
      loginRequests.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ user: { id: "better-auth-tenant", email: "tenant.user@example.com" }, token: "session-token" }),
      });
    });
    await page.route("**/api/auth/get-session", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: { id: "better-auth-tenant", email: "tenant.user@example.com", name: "Tenant User", emailVerified: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
          session: { id: "session-tenant", userId: "better-auth-tenant", token: "session-token", expiresAt: new Date(Date.now()+3600000).toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        }),
      });
    });
    await page.route(/\/rest\/v1\/profiles(?:\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: "user-e2e-tenant", role: "tenant_account", workspace_id: "tenant-e2e", auth_email: "tenant.user@example.com", is_active: true }]) }));
    await page.route(/\/rest\/v1\/workspaces(?:\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: "tenant-e2e", slug: "", status: "active" }]) }));
    await page.route("**/api/auth/organization/set-active", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) }));
    await page.route(/\/functions(?:\/v1)?\/login-notify(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    });

    await page.goto("/checkout?source=email");
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();

    await page.getByLabel("Email").fill(" Tenant.User@Example.COM ");
    await page.getByRole("textbox", { name: /Password/ }).fill("correct horse battery staple");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(page).toHaveURL(/\/checkout\?source=email$/);
    await expect(page.getByText("Checkout and return", { exact: true })).toBeVisible();
    expect(loginRequests).toEqual([
      {
        email: "tenant.user@example.com",
        password: "correct horse battery staple",
      },
    ]);
  });

  test("workspace admin sign-in uses the unified login page and lands on admin", async ({ page }) => {
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
    await mockAdminOps(page);
    await page.route("**/rest/v1/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({}),
      });
    });
    await page.goto("/");
    await dismissFirstRunSurfaces(page);

    await page.route("**/api/auth/sign-in/email", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ user: { id: "better-auth-admin", email: "tenant.admin@example.com" }, token: "admin-session-token" }),
      });
    });
    await page.route("**/api/auth/get-session", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: { id: "better-auth-admin", email: "tenant.admin@example.com", name: "Admin", emailVerified: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
          session: { id: "session-admin", userId: "better-auth-admin", token: "admin-session-token", expiresAt: new Date(Date.now()+3600000).toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        }),
      });
    });
    await page.route(/\/rest\/v1\/profiles(?:\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: "user-e2e-admin", role: "workspace_admin", workspace_id: "tenant-e2e", auth_email: "tenant.admin@example.com", is_active: true }]) }));
    await page.route("**/api/auth/organization/set-active", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) }));
    await page.route(/\/functions(?:\/v1)?\/login-notify(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    });
    await page.route(/\/functions(?:\/v1)?\/privileged-step-up(?:\?.*)?$/, (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: { verified: true } }),
    }));

    await page.goto("/admin/login");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByText("Go to admin sign in", { exact: true })).toHaveCount(0);

    await page.getByLabel("Email").fill("tenant.admin@example.com");
    await page.getByRole("textbox", { name: /Password/ }).fill("correct horse battery staple");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Workspace overview", exact: true })).toBeVisible();
  });

  test("workspace admin can add an item and see it in the inventory list", async ({ page }) => {
    const items: Array<Record<string, unknown>> = [];
    const createRequests: Array<Record<string, unknown>> = [];

    await prepareWorkspaceAdminPage(page);
    await page.route("**/rest/v1/**", async (route) => {
      const request = route.request();
      const table = new URL(request.url()).pathname.split("/").at(-1);
      if (request.method() === "GET" && table === "items") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(items) });
        return;
      }
      if (request.method() === "GET" && table === "profiles") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([{ id: "account-1", auth_email: "desk@demo.test" }]),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
    });
    await page.route(/\/functions(?:\/v1)?\/admin-item-mutate(?:\?.*)?$/, async (route) => {
      const body = route.request().postDataJSON() as {
        action?: string;
        payload?: Record<string, unknown>;
      };
      if (body.action === "list_deleted") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [] }) });
        return;
      }
      if (body.action === "create") {
        const payload = body.payload ?? {};
        createRequests.push(payload);
        const created = {
          id: "item-created",
          workspace_id: "tenant-e2e",
          name: payload.name,
          barcode: payload.barcode,
          serial_number: payload.serial_number,
          status: payload.status,
          notes: payload.notes,
          access_mode: payload.access_mode,
        };
        items.unshift(created);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: created }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: {} }) });
    });

    await navigateApp(page, "/admin/items");
    await expect(page.getByRole("heading", { name: "Items", exact: true })).toBeVisible();
    await page.getByRole("button", {name:"+ Add item",exact:true}).click();
    await page.getByPlaceholder("Item name").fill("Camera A");
    await page.getByPlaceholder("Barcode", { exact: true }).fill("CAM-001");
    await page.getByPlaceholder("Serial number").fill("SN-001");
    await page.getByPlaceholder("Optional notes").fill("Front desk camera");
    await page.getByRole("button", { name: "All Tenant Accounts", exact: true }).click();
    await page.getByRole("button", { name: "Add item", exact: true }).click();

    const statusToast = page.locator(".app-toast-outlet[role=status]");
    await expect(statusToast.getByText("Item added.", { exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Camera A", exact: true })).toBeVisible();
    expect(createRequests).toHaveLength(1);
    expect(createRequests[0]).toMatchObject({
      workspace_id: "tenant-e2e",
      name: "Camera A",
      barcode: "CAM-001",
      serial_number: "SN-001",
      status: "available",
      notes: "Front desk camera",
      access_mode: "all",
      profile_ids: [],
    });
    expect(createRequests[0].device_id).toEqual(expect.any(String));

    await page.keyboard.press("Control+k");
    await page.getByRole("textbox", { name: "Search", exact: true }).fill("CAM-001");
    await page.locator(".mgr-scroll").getByText("Camera A").click();
    await page.getByRole("link", { name: /Open in Items/ }).click();
    await expect(page.locator('tr[data-record="item-created"]')).toHaveClass(/spotlight/);
    await expect(page.getByRole("heading", { name: "Item details" })).toHaveCount(0);
    await page.getByRole("cell", { name: "Camera A", exact: true }).click();
    await page.getByRole("button", { name: "Archive item", exact: true }).click();
    const confirmation = page.getByRole("dialog", { name: "Archive?" });
    await expect(confirmation).toContainText("Camera A");
    await page.keyboard.press("Escape");
    await expect(confirmation).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Item details" })).toBeVisible();
  });

  test("workspace admin can add a borrower and see it in the borrower list", async ({ page }) => {
    const createRequests: Array<Record<string, unknown>> = [];
    await prepareWorkspaceAdminPage(page);
    await page.route("**/rest/v1/**", async (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) }));
    await page.route(/\/functions(?:\/v1)?\/admin-borrower-mutate(?:\?.*)?$/, async (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [] }) }));
    await page.route(/\/functions(?:\/v1)?\/crypto-broker(?:\?.*)?$/, async (route) => {
      const body = route.request().postDataJSON() as { action: string; payload: Record<string, unknown> };
      if (body.action === "mode") return await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { encrypted: false } }) });
      if (body.action === "layout_get") return route.fulfill({json:{data:{}}});
      createRequests.push(body.payload);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { id: `borrower-${createRequests.length}`, workspace_id: "tenant-e2e", username: [body.payload.first_name, body.payload.last_name].filter(Boolean).join(" "), ...body.payload } }) });
    });
    await navigateApp(page, "/admin/borrowers");
    await expect(page.getByRole("heading", { name: "Borrowers", exact: true })).toBeVisible();
    await page.getByRole("button", {name:"+ Add borrower",exact:true}).click();
    await page.getByLabel("First Name", { exact: true }).fill(" Ada ");
    await page.getByLabel("Last Name", { exact: true }).fill(" Lovelace ");
    await page.getByLabel("Borrower ID", { exact: true }).fill("ABC123");
    await page.getByLabel("Email", { exact: true }).fill("ada@example.test");
    await page.getByRole("button", { name: "All Tenant Accounts", exact: true }).click();
    await page.getByRole("button", { name: "Add borrower", exact: true }).click();
    await expect(page.getByRole("cell", { name: "Ada Lovelace", exact: true })).toBeVisible();
    expect(createRequests).toEqual([{ first_name: "Ada", last_name: "Lovelace", borrower_id: "ABC123", email: "ada@example.test", access_mode: "all", profile_ids: [] }]);
    await page.getByRole("button", {name:"+ Add borrower",exact:true}).click();
    await expect(page.getByLabel("First Name", { exact: true })).toHaveValue("");
    await page.getByText("Single name", { exact: true }).click();
    await expect(page.getByLabel("Name / Identifier")).toBeVisible();
    await expect(page.getByLabel("Last Name", { exact: true })).toBeHidden();
    await page.getByLabel("Name / Identifier").fill("  Team cart  ");
    await page.getByLabel("Name / Identifier").press("Tab");
    await expect(page.getByLabel("Borrower ID", { exact: true })).toBeFocused();
    await page.getByLabel("Borrower ID", { exact: true }).fill("CART1");
    await page.getByRole("button", { name: "All Tenant Accounts", exact: true }).click();
    await page.getByRole("button", { name: "Add borrower", exact: true }).click();
    await expect(page.getByRole("cell", { name: "Team cart", exact: true })).toBeVisible();
    expect(createRequests[1]).toEqual({ first_name: "Team cart", last_name: null, borrower_id: "CART1", email: null, access_mode: "all", profile_ids: [] });
    await page.getByRole("button", {name:"+ Add borrower",exact:true}).click();
    await expect(page.getByLabel("Name / Identifier")).toHaveValue("");
    await page.getByLabel("Name / Identifier").fill("   ");
    await page.getByLabel("Borrower ID", { exact: true }).fill("VALID1");
    await page.getByRole("button", { name: "All Tenant Accounts", exact: true }).click();
    await page.getByRole("button", { name: "Add borrower", exact: true }).click();
    await expect(page.locator(".toast-body").filter({ hasText: "Enter a borrower name." })).toBeVisible();
    expect(createRequests).toHaveLength(2);
  });
});
