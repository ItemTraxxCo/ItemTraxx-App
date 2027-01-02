import { expect, test, type Page } from "@playwright/test";
import {
  mockSuperAdminMutate,
  mockSuperDashboard,
  seedCookieConsent,
  mockSuperItemMutate,
  mockSuperLogsQuery,
  mockSuperBorrowerMutate,
  mockSuperWorkspaceMutate,
  mockSystemStatus,
  mockUnauthenticatedSession,
  navigateApp,
  setSuperAdminSession,
} from "./helpers/testHarness";

type SuperOpsRequest = {
  action: string;
  payload: Record<string, unknown>;
};

const captureSuperOpsRequests = async (page: Page) => {
  const requests: SuperOpsRequest[] = [];
  await page.route(/\/functions(?:\/v1)?\/super-ops(?:\?.*)?$/, async (route) => {
    const request = route.request().postDataJSON() as SuperOpsRequest;
    requests.push(request);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data:
          request.action === "list_sessions"
            ? {
                sessions: [
                  {
                    id: "session-e2e",
                    device_id: "device-e2e",
                    device_label: "Test device",
                    user_agent: "Playwright",
                    login_method: "password",
                    login_location: "super_settings",
                    general_location: "Test Lab",
                    created_at: "2026-07-13T00:00:00.000Z",
                    last_seen_at: "2026-07-13T00:01:00.000Z",
                    is_current: true,
                  },
                  {
                    id: "session-remote-e2e",
                    device_id: "device-remote-e2e",
                    device_label: "Remote device",
                    user_agent: "Playwright",
                    login_method: "passkey",
                    login_location: "super_auth",
                    general_location: "Test Lab",
                    created_at: "2026-07-12T00:00:00.000Z",
                    last_seen_at: "2026-07-12T00:01:00.000Z",
                    is_current: false,
                  },
                ],
              }
            : {},
      }),
    });
  });
  return requests;
};

test.describe("Super admin flows and export actions", () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await seedCookieConsent(page, baseURL, { analytics: false, diagnostics: false });
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
    await mockSuperDashboard(page);
    await mockSuperWorkspaceMutate(page);
    await mockSuperAdminMutate(page);
    await mockSuperItemMutate(page);
    await mockSuperBorrowerMutate(page);
    await mockSuperLogsQuery(page);
  });

  for (const width of [390, 1440]) {
    test("platform pages and dialogs fit at " + width + "px", async ({ page }, info) => {
      test.setTimeout(60000);
      const exceptions: string[] = [];
      page.on("pageerror", (e) => exceptions.push(e.message));
      await page.setViewportSize({ width, height: 850 });
      await page.goto("/");
      await setSuperAdminSession(page);
      const check = async (name: string) => {
        await expect.soft
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: name, timeout: 800 })
          .toBeLessThanOrEqual(width);
        await expect
          .soft(page.getByText("Unexpected error", { exact: true }), name)
          .toHaveCount(0, { timeout: 300 });
        if (process.env.CAPTURE_PLATFORM)
          await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled" });
      };
      for (const key of [
        "",
        "review",
        "control",
        "workspaces",
        "individual-accounts",
        "admins",
        "tenant-accounts",
        "super-admins",
        "items",
        "borrowers",
        "logs",
        "broadcasts",
        "support-requests",
        "sales-leads",
        "customers",
        "ops",
        "settings",
        "settings/sso",
      ]) {
        await navigateApp(page, "/super-admin" + (key ? "/" + key : ""));
        await expect(page.locator(".sa-content h1").first()).toBeVisible();
        await page.locator(".sa-loading").first().waitFor({ state: "hidden" });
        const name = key.replace("/", "-") || "overview";
        await check(name);
        const create = page
          .locator(".sa-content")
          .getByRole("button", {
            name: /^New (workspace|workspace admin|individual account|tenant account|item|borrower|rule|super admin|broadcast)$/i,
          })
          .first();
        if (await create.isVisible()) {
          await create.click();
          const modal = page.locator(".platform-dialog");
          await expect(modal).toBeVisible();
          await expect.soft
            .poll(() => modal.evaluate((el) => el.scrollWidth - el.clientWidth))
            .toBeLessThanOrEqual(1);
          await check(name + "-new");
          await page.keyboard.press("Escape");
          await expect(modal).toHaveCount(0);
        }
      }
      expect(exceptions).toEqual([]);
    });
  }

  test("paper DPA coverage is explicit on creation and editable in workspace settings", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    let workspace: Record<string, unknown> | undefined;
    const writes: SuperOpsRequest[] = [];
    await page.route("**/super-workspace-mutate**", async route => {
      const { action, payload } = route.request().postDataJSON() as SuperOpsRequest;
      if (action === "list_workspaces") {
        return route.fulfill({ json: { data: workspace ? [workspace] : [] } });
      }
      if (action !== "create_workspace" && action !== "update_workspace") return route.fallback();
      writes.push({ action, payload });
      const { password, auth_email, ...settings } = payload;
      workspace = { id: "school", status: "active", ...workspace, ...settings };
      await route.fulfill({ json: { data: workspace } });
    });
    await navigateApp(page, "/super-admin/workspaces?create=1");
    const checkbox = page.getByRole("checkbox", { name: "Signed paper DPA on file" });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const edit = async () => {
      await button("Manage").click();
      await button("Edit workspace").click();
    };
    await expect(checkbox).not.toBeChecked();
    await checkbox.check();
    await page.getByLabel("Workspace name", { exact: true }).fill("School");
    await page.getByLabel("Workspace slug").fill("school");
    await page.getByLabel("Primary admin email").fill("admin@example.test");
    await page.getByLabel("Temporary password").fill("Test-only-password-1!");
    await page.getByLabel("Account category").selectOption("education");
    await button("Create workspace").click();
    await edit();
    expect(writes[0]).toMatchObject({ action: "create_workspace", payload: { signed_paper_dpa: true } });
    await expect(checkbox).toBeChecked();
    await page.getByLabel("Contact name").fill("Office");
    await button("Save changes").click();
    await edit();
    expect(writes[1].payload).not.toHaveProperty("signed_paper_dpa");
    await expect(checkbox).toBeChecked();
    await checkbox.uncheck();
    await button("Save changes").click();
    await edit();
    expect(writes[2]).toEqual({ action: "update_workspace", payload: { id: "school", signed_paper_dpa: false } });
    await expect(checkbox).not.toBeChecked();
    await checkbox.check();
    await button("Save changes").click();
    await edit();
    expect(writes[3]).toEqual({ action: "update_workspace", payload: { id: "school", signed_paper_dpa: true } });
    await expect(checkbox).toBeChecked();
    await button("Cancel").click();
    await button("New workspace").click();
    await expect(checkbox).not.toBeChecked();
    await button("Cancel").click();
    await navigateApp(page, "/super-admin/individual-accounts?create=1");
    await expect(page.getByRole("heading", { name: "New individual account" })).toBeVisible();
    await expect(checkbox).toHaveCount(0);
  });

  test("paper DPA edits isolate legacy fields, handle a failed save and validate combined changes", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const workspace = {
      id: "school", name: "School", slug: "school", status: "active",
      billing_email: "old invalid address", signed_paper_dpa: false,
    };
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const writes: Record<string, unknown>[] = [];
    await page.route("**/super-workspace-mutate**", async route => {
      const { action, payload } = route.request().postDataJSON() as SuperOpsRequest;
      if (action === "list_workspaces") return route.fulfill({ json: { data: [workspace] } });
      if (action !== "update_workspace") return route.fallback();
      writes.push(payload);
      if (writes.length === 1) {
        await hold;
        return route.fulfill({ status: 400, json: { error: "Unable to update workspace settings." } });
      }
      Object.assign(workspace, payload);
      await route.fulfill({ json: { data: workspace } });
    });
    await navigateApp(page, "/super-admin/workspaces?workspace=school");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const edit = async () => {
      await button("Manage").click();
      await button("Edit workspace").click();
    };
    const checkbox = page.getByRole("checkbox", { name: "Signed paper DPA on file" });
    const save = button("Save changes");
    await edit();
    await checkbox.check();
    await save.click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toEqual({ id: "school", signed_paper_dpa: true });
    await page.keyboard.press("Escape");
    await expect(save).toBeDisabled();
    release();
    await expect(save).toBeEnabled();
    await expect(checkbox).toBeChecked();
    await save.click();
    await edit();
    await expect(checkbox).toBeChecked();
    await checkbox.uncheck();
    await page.getByLabel("Contact name").fill("Office");
    await save.click();
    await expect(page.getByLabel("Billing email")).toBeFocused();
    expect(writes).toHaveLength(2);
    await page.getByLabel("Billing email").fill("office@example.test");
    await save.click();
    await edit();
    expect(writes[2]).toMatchObject({ signed_paper_dpa: false, contact_name: "Office", billing_email: "office@example.test" });
    await expect(checkbox).not.toBeChecked();
  });

  test("missing or unconfirmed paper DPA status never looks like a successful edit", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    const school = { id: "school", name: "School", slug: "school", status: "active" };
    await page.route("**/super-workspace-mutate**", async route => {
      const { action } = route.request().postDataJSON() as SuperOpsRequest;
      if (action === "list_workspaces") return route.fulfill({ json: { data: [
        { ...school, signed_paper_dpa: false }, { ...school, id: "other", name: "Other school" },
      ] } });
      if (action === "update_workspace") return route.fulfill({ json: { data: { ...school, signed_paper_dpa: false } } });
      return route.fallback();
    });
    await navigateApp(page, "/super-admin/workspaces?workspace=school");
    const checkbox = page.getByRole("checkbox", { name: "Signed paper DPA on file" });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Manage").click();
    await button("Edit workspace").click();
    await checkbox.check();
    await button("Save changes").click();
    await expect(page.locator(".toast").filter({ hasText: "Paper DPA change was not confirmed" }).first()).toBeVisible();
    await expect(checkbox).toBeChecked();
    await button("Cancel").click();
    await page.getByText("Other school", { exact: true }).click();
    await button("Manage").click();
    await button("Edit workspace").click();
    await expect(checkbox).toBeDisabled();
    await expect(page.getByText(/Paper DPA status unavailable/)).toBeVisible();
  });

  test("workspace creation never opens embedded creation dialogs and SSO follows workspace id", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await page.route("**/api/itemtraxx/sso/providers", route => route.fulfill({json:{oversight:[{id:"a",name:"School",connections:[{protocol:"SAML",verified:true}]}]}}));
    await page.route("**/super-workspace-mutate**", route => route.fulfill({json:{data:["a","b"].map(id => ({id,slug:id,name:"School",status:"active"}))}}));
    await navigateApp(page,"/super-admin/workspaces?create=1");
    await expect(page.locator(".platform-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    for (const name of ["Accounts","Items","Borrowers","Billing & features"]) {
      await page.locator(".tabs").getByText(name,{exact:true}).click();
      await expect(page.locator(".platform-dialog")).toHaveCount(0);
    }
    const link = page.getByRole("link",{name:"Enterprise SSO oversight"});
    await expect(link).toHaveAttribute("href",/workspace=a/);
    await page.locator(".directory .line").nth(1).click();
    await page.locator(".tabs").getByText("Billing & features").click();
    await expect(link).toHaveCount(0);
  });

  test("individual account detail scopes inventory and keeps table headers stable", async ({page}) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/super-workspace-mutate**",async route => {
      await ready;
      await route.fulfill({json:{data:[{id:"tenant-1",name:"Example individual",primary_admin_email:"test@example.org",plan_code:"individual_monthly",status:"active",checkout_due_hours:48,renewal_date:"2027-03-01"}]}});
    });
    await navigateApp(page,"/super-admin/individual-accounts");
    const headers = page.locator(".sa-table th");
    await expect(headers).toHaveCount(5);
    await expect(page.locator("tbody.sa-loading tr").first().locator("td")).toHaveCount(5);
    const widths = () => headers.evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().width));
    const before = await widths();
    release();
    await expect(page.getByText("Example individual")).toBeVisible();
    expect(await widths()).toEqual(before);
    await page.getByText("Example individual").click();
    const reader = page.locator(".reader");
    await expect(reader.getByText("48 hours")).toBeVisible();
    await expect(reader.getByText("Accounts",{exact:true})).toHaveCount(0);
    for (const tab of ["Items","Borrowers","Logs"]) {
      await reader.locator(".tabs").getByText(tab).click();
      await expect(reader.getByText("Metadata only",{exact:true})).toBeVisible();
      await expect(reader.getByLabel("Workspace",{exact:true}).first()).toBeDisabled();
    }
    await reader.locator(".tabs").getByText("Billing & features").click();
    await expect(reader.getByText("2027-03-01")).toBeVisible();
    await expect(reader.getByText(/SSO/)).toHaveCount(0);
    await reader.getByText("All accounts").click();
    await expect(headers).toHaveCount(5);
  });

  test("editing and archiving tenant updates preserves their identity", async ({page}) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    const entry = {id:"notice",title:"Original",message:"Message",level:"info",created_at:"2026-01-01"};
    let value = {enabled:true,items:[entry],archived:[] as typeof entry[]};
    await page.route("**/super-ops**",async route => {
      const {action,payload} = route.request().postDataJSON();
      if (action === "set_runtime_config") value = payload.value;
      await route.fulfill({json:{ok:true,data:action === "set_runtime_config" ? payload : {jobs:[],approvals:[],alert_rules:[],runtime_config:{workspace_updates:value}}}});
    });
    await navigateApp(page,"/super-admin/broadcasts");
    const row = page.locator(".line").filter({hasText:"Original"});
    await row.getByText("Edit").click();
    await page.getByPlaceholder("What changed?").fill("Revised");
    await page.getByText("Save changes",{exact:true}).click();
    await page.locator(".line").filter({hasText:"Revised"}).getByText("Archive").click();
    await page.getByRole("dialog").getByText("Archive",{exact:true}).click();
    await expect(page.getByText("No active updates.")).toBeVisible();
    expect(value.enabled).toBe(false);
    expect(value.items).toEqual([]);
    expect(value.archived[0]).toMatchObject({...entry,title:"Revised"});
  });

  test("log loading keeps the real headers and export toolbar in place", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/super-logs-query**", async route => {
      await ready;
      await route.fallback();
    });
    await navigateApp(page, "/super-admin/logs");
    const exportButton = page.getByRole("button", {name:"Export CSV"});
    const headers = page.locator(".sa-table th");
    await expect(page.locator("tbody.sa-loading")).toBeVisible();
    await expect(exportButton).toBeDisabled();
    const bounds = () => headers.evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().toJSON()));
    const before = await bounds();
    release();
    await expect(exportButton).toBeEnabled();
    expect(await bounds()).toEqual(before);
  });

  test("Internal Ops slash shortcut focuses local search and preserves typing", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/ops");
    const input = page.getByRole("searchbox", { name: "Search Internal Ops" });
    await expect(input).toBeVisible();
    await page.keyboard.press("/");
    await expect(input).toBeFocused();
    await page.keyboard.type("a/b");
    await expect(input).toHaveValue("a/b");
    await page.keyboard.press("Escape");
    await expect(input).toHaveValue("");
  });

  test("directory geometry, profile hover and create dialog match the desktop layout", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 850 });
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/admins");
    const profile = page.locator(".mgr-profile");
    const divider = await profile.evaluate(el => getComputedStyle(el).borderTopColor);
    await profile.hover();
    await expect(profile).toHaveCSS("border-top-color", divider);
    await expect(page.locator(".compact-filters input")).toHaveCSS("width", "340px");
    const create = page.getByRole("button", { name: "New workspace admin" });
    await expect(create).toHaveCSS("height", "35px");
    await expect(page.locator(".sa-table th").first()).toHaveCSS("height", "36px");
    await create.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveCSS("width", "462px");
    await expect(dialog.getByLabel("Email")).toHaveCSS("height", "36px");
    await dialog.getByRole("button", { name: /Cancel/ }).click();
    await expect(create).toBeFocused();
  });

  test("workspace tabs keep straight underlines and switch to filled tabs on phones", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/workspaces?workspace=tenant-1");
    const tabs = page.locator(".reader .tabs");
    for (const name of ["Overview", "Accounts", "Items", "Borrowers", "Logs", "Billing & features"]) {
      const tab = tabs.getByRole("button", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveClass(/on/);
      await expect(tab).toHaveCSS("border-bottom-width", "2px");
      await expect(tab).toHaveCSS("border-radius", "0px");
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(tabs.locator(".on")).toHaveCSS("border-bottom-width", "0px");
    await expect(tabs.locator(".on")).toHaveCSS("border-radius", "6px");
  });

  test("archived workspaces appear only in the archived view", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await page.route("**/super-workspace-mutate**", route => route.fulfill({ json: { data: [
      { id: "a", name: "Archived school", slug: "old", status: "suspended", archived_at: "2026-12-23" },
      { id: "b", name: "Current school", slug: "new", status: "active", archived_at: null },
      { id: "c", name: "Paused school", slug: "paused", status: "suspended", archived_at: null },
    ] } }));
    await navigateApp(page, "/super-admin/workspaces");
    const status = page.getByLabel("Workspace status");
    const rows = page.locator(".directory .line");
    await expect(rows).toHaveCount(2);
    await expect(page.locator(".reader h1")).toHaveText("Current school");
    await status.selectOption("suspended");
    await expect(rows).toHaveCount(1);
    await expect(page.locator(".reader h1")).toHaveText("Paused school");
    await status.selectOption("archived");
    await expect(page.locator(".reader h1")).toHaveText("Archived school");
    await status.selectOption("all");
    await expect(page.getByText("Archived school")).toHaveCount(0);
  });

  test("workspace logs retain scope and recover from a failed query", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/workspaces");
    await expect(page.locator(".reader h1")).toHaveText("Demo Tenant");
    await page.route("**/super-logs-query**", route => route.fulfill({ status: 500, json: { error: "Unavailable" } }), { times: 1 });
    await page.getByRole("button", { name: "Logs", exact: true }).click();
    await expect(page.locator(".reader .sa-filters select").first()).toHaveValue("tenant-1");
    await expect(page.getByText("No matching records.")).toHaveCount(0);
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.locator(".reader tbody")).toContainText("Checkout");
    await expect(page.locator(".reader tbody")).toContainText("Redacted (JIT required)");
    await expect(page.locator(".reader tbody")).not.toContainText("Camera A");
  });

  test("workspace Logs requests re-verification instead of showing zero records", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/workspaces");
    await expect(page.locator(".reader h1")).toHaveText("Demo Tenant");
    await page.route("**/super-logs-query**", route => route.fulfill({
      status: 403, json: { error: "Super admin verification required." },
    }));
    await page.getByRole("button", { name: "Logs", exact: true }).click();
    await expect(page.getByText(/Your verification expired/)).toBeVisible();
  });

  test("expired super verification during workspace lookup opens verification", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    const errors: string[] = [];
    page.on("pageerror", err => errors.push(err.message));
    await page.route("**/super-workspace-mutate**", route => route.fulfill({
      status: 403, json: { error: "Super admin verification required." },
    }));
    await navigateApp(page, "/super-admin/logs");
    await expect(page).toHaveURL(/super-auth\?reason=verification-required/);
    await expect(page.getByText(/Your verification expired/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("hovering the collapsed rail keeps every navigation icon in place", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/control");
    const side = page.locator(".sa-side");
    const icons = side.locator(".mgr-row > svg:first-child");
    const positions = () => icons.evaluateAll(nodes => nodes.map(node => {
      const { x, y } = node.getBoundingClientRect();
      return [x, y];
    }));
    await page.evaluate(() => document.fonts.ready);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await page.mouse.move(700, 400);
    await expect(side).toHaveCSS("width", "64px");
    const before = await positions();
    const overview = side.getByRole("link", { name: "Overview", exact: true });
    await overview.hover();
    await expect(side).toHaveCSS("width", "242px");
    expect(await positions()).toEqual(before);
    expect(await overview.evaluate(el => el.matches(":hover"))).toBe(true);
    await page.mouse.move(700, 400);
    await expect(side).toHaveCSS("width", "64px");
    expect(await positions()).toEqual(before);
  });

  test("collapsed navigation searches workspaces and returns to the rail", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await page.mouse.move(740, 400);
    await page.keyboard.press("Control+k");
    await page.getByRole("searchbox").fill("Demo");
    const result = page.getByRole("link", { name: "Demo Tenant" });
    await expect(result).toBeVisible();
    await result.click();
    await expect(page.locator(".reader h1")).toHaveText("Demo Tenant");
    await expect(page.locator(".sa-side")).toHaveClass(/collapsed/);
    await page.getByRole("button", { name: "Items", exact: true }).click();
    await expect(page.locator(".reader .sa-filters select").first()).toHaveValue("tenant-1");
    await expect(page.locator(".reader .sa-filters select").first()).toBeDisabled();
  });

  test("quick access persists and workspace forms keep compact checkboxes", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin");
    const shortcut = page.locator(".shortcuts button").first();
    await expect(shortcut).toHaveCSS("border-radius", "9px");
    const border = await shortcut.evaluate(el => getComputedStyle(el).borderTopColor);
    await shortcut.hover();
    await expect(shortcut).toHaveCSS("border-top-color", border);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const popup = page.getByRole("dialog", { name: "Edit quick access" });
    await popup.getByLabel("View logs").uncheck();
    await popup.getByLabel("New admin").check();
    await popup.getByRole("button", { name: "Save" }).click();
    await page.getByRole("button", { name: "New workspace", exact: true }).click();
    const checkbox = page.getByRole("checkbox", { name: "Notifications" });
    await expect(checkbox).toHaveCSS("width", "16px");
    await checkbox.uncheck();
    await page.getByRole("button", { name: "Create workspace", exact: true }).click();
    await expect(page.getByLabel("Workspace name", { exact: true })).toBeFocused();
    await expect(page.locator("#workspace-policy.attempted input:invalid")).toHaveCount(4);
    await page.keyboard.press("Escape");
    await expect(checkbox).toHaveCount(0);
    await page.getByRole("link", { name: "Overview" }).click();
    await expect(page.locator(".shortcuts")).toContainText("New admin");
    await expect(page.locator(".shortcuts")).not.toContainText("View logs");
  });

  test("review inbox keyboard selection and approval cancellation", async ({ page }) => {
    await page.route(/\/functions(?:\/v1)?\/super-dashboard(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          data: {
            alert_events: [
              {
                id: "one",
                name: "Overdue limit",
                metric_key: "overdue_items",
                current: 3,
                threshold: 2,
                severity: "warn",
              },
            ],
            pending_approvals: [
              {
                id: "two",
                status: "pending",
                action_type: "update_workspace",
                requested_by: "Operator",
                created_at: "2026-01-01",
              },
            ],
          },
        },
      }),
    );
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/review");
    await expect(page.locator(".reader h1")).toHaveText("Overdue limit");
    await page.keyboard.press("j");
    await expect(page.locator(".reader")).toContainText("Operator");
    await page
      .locator(".reader")
      .getByRole("button", { name: /Approve/ })
      .click();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.keyboard.press("k");
    await expect(page.locator(".reader h1")).toHaveText("Overdue limit");
  });

  test("JIT forms, metadata and log details stay scoped without a ticket", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/items");
    await page.getByRole("button", { name: /Request JIT access/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Target Workspace")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".sa-table tbody tr").first().press("Enter");
    await expect(dialog).toContainText("item-1");
    await page.keyboard.press("Escape");
    await navigateApp(page, "/super-admin/logs");
    await page.locator(".sa-table tbody tr").first().click();
    await expect(dialog.getByText("Redacted (JIT required)", { exact: true })).toHaveCount(2);
    await expect(dialog).not.toContainText("Camera");
  });

  test("can navigate super pages and sees export actions", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);

    await navigateApp(page, "/super-admin/workspaces");
    await expect(page.getByRole("heading", { name: "Workspaces", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "New workspace", exact: true }).click();
    await expect(page.getByLabel("Account category").first()).toBeVisible();
    await expect(page.getByLabel("Checkout due limit (hours)").first()).toBeVisible();
    await expect(page.getByLabel("Billing status").first()).toBeVisible();
    await expect(page.getByRole("group", { name: "Feature flags" }).first()).toBeVisible();

    await navigateApp(page, "/super-admin/individual-accounts");
    await expect(page.getByRole("heading", { name: "Individual accounts", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "New individual account", exact: true }).click();
    await expect(page.getByLabel("Account name").first()).toBeVisible();
    await expect(page.getByLabel("Sign-in email").first()).toBeVisible();
    await expect(page.getByText("Workspace slug", { exact: true })).toHaveCount(0);

    await navigateApp(page, "/super-admin/admins");
    await expect(page.getByRole("heading", { name: "Workspace Admins" })).toBeVisible();
    await page.getByRole("button", { name: "New workspace admin", exact: true }).click();
    await expect(page.getByRole("heading", { name: "New workspace admin" })).toBeVisible();

    await navigateApp(page, "/super-admin/items");
    await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Export PDF" })).toBeVisible();

    await navigateApp(page, "/super-admin/borrowers");
    await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Export PDF" })).toBeVisible();

    await navigateApp(page, "/super-admin/logs");
    await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Export PDF" })).toBeVisible();
  });

  test("super-admin sidebar profile menu preserves role actions", async ({ page }) => {
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin");

    // The global top-right menu is hidden on /super-admin/* routes; the
    // sidebar's own profile menu (bottom-left) is the equivalent control.
    const consent = page.getByRole("dialog", { name: "Cookie preferences" });
    if (await consent.isVisible()) await consent.getByRole("button", { name: "Essential only" }).click();

    await page.locator(".sa-profile-trigger").click();
    await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
  });

  test("super-admin settings displays a recorded passkey last-used timestamp", async ({ page }) => {
    await page.route(/\/functions(?:\/v1)?\/super-ops(?:\?.*)?$/, async (route) => {
      const request = route.request().postDataJSON() as SuperOpsRequest;
      const data =
        request.action === "list_passkeys"
          ? {
              passkeys: [
                {
                  id: "passkey-e2e",
                  name: "MacBook",
                  created_at: "2026-07-22T00:00:00.000Z",
                  last_used_at: "2026-09-12T12:00:00.000Z",
                },
              ],
            }
          : request.action === "list_sessions"
            ? { sessions: [] }
            : { ok: true };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data }),
      });
    });

    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/settings");

    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    const passkeyRow = page.getByRole("row").filter({ hasText: "MacBook" });
    await expect(passkeyRow).toContainText("2026");
    await expect(passkeyRow).not.toContainText("Not recorded");
  });

  test("super-admin account security signs out other devices without losing the current session", async ({
    page,
  }) => {
    const requests = await captureSuperOpsRequests(page);
    let genericRevokeCalls = 0;
    await page.route("**/api/auth/revoke-other-sessions", async (route) => {
      genericRevokeCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ status: true }),
      });
    });

    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/account/security");

    await page.getByRole("button", { name: "Sign out other sessions" }).click();
    const statusToast = page.locator(".app-toast-outlet[role=status]");
    await expect(statusToast.getByText("Other sessions signed out.", { exact: true })).toBeVisible();
    await expect.poll(() => requests.filter(({ action }) => action === "revoke_all_sessions")).toHaveLength(1);
    expect(genericRevokeCalls).toBe(0);
    expect(requests.find(({ action }) => action === "revoke_all_sessions")).toEqual({
      action: "revoke_all_sessions",
      payload: expect.objectContaining({
        sign_out_current: false,
        device_id: expect.any(String),
        device_label: expect.any(String),
      }),
    });

    await navigateApp(page, "/");
    await expect(page).toHaveURL(/\/super-admin$/);
    await expect(page).not.toHaveURL(/\/super-auth$/);
  });

  test("super-admin settings bulk revocation keeps the current device active", async ({ page }) => {
    const requests: SuperOpsRequest[] = [];
    let remoteRevoked = false;
    await page.route(/\/functions(?:\/v1)?\/super-ops(?:\?.*)?$/, async (route) => {
      const request = route.request().postDataJSON() as SuperOpsRequest;
      requests.push(request);
      const data =
        request.action === "list_sessions"
          ? {
              sessions: [
                {
                  id: "session-current",
                  device_id: "device-current",
                  device_label: "Current device",
                  user_agent: "Playwright",
                  login_method: "password",
                  login_location: "super_settings",
                  general_location: "Test Lab",
                  created_at: "2026-07-13T00:00:00.000Z",
                  last_seen_at: "2026-07-13T00:01:00.000Z",
                  is_current: true,
                },
                ...(remoteRevoked
                  ? []
                  : [
                      {
                        id: "session-remote",
                        device_id: "device-remote",
                        device_label: "Remote device",
                        user_agent: "Playwright",
                        login_method: "passkey",
                        login_location: "super_auth",
                        general_location: "Test Lab",
                        created_at: "2026-07-12T00:00:00.000Z",
                        last_seen_at: "2026-07-12T00:01:00.000Z",
                        is_current: false,
                      },
                    ]),
              ],
            }
          : request.action === "revoke_all_sessions"
            ? ((remoteRevoked = true), { revoked: 1 })
            : {};
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data }),
      });
    });

    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/settings");

    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Remote device" })).toBeVisible();
    await page.getByRole("button", { name: "Sign out all other sessions" }).click();
    const statusToast = page.locator(".app-toast-outlet[role=status]");
    await expect(statusToast.getByText("1 session(s) revoked.", { exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Current device" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Remote device" })).toHaveCount(0);

    const revokeRequest = requests.find(({ action }) => action === "revoke_all_sessions");
    expect(revokeRequest).toEqual({
      action: "revoke_all_sessions",
      payload: expect.objectContaining({ sign_out_current: false }),
    });
    await navigateApp(page, "/");
    await expect(page).toHaveURL(/\/super-admin$/);
    await expect(page).not.toHaveURL(/\/super-auth$/);
  });

  test("control-center actions preserve their exact request envelopes", async ({ page }) => {
    const requests = await captureSuperOpsRequests(page);
    await page.goto("/");

    await page.evaluate(async () => {
      const controlCenter = await import("/src/services/superOps/controlCenter.ts");
      await controlCenter.getControlCenter();
      await controlCenter.setRuntimeConfig({
        key: "maintenance",
        value: { enabled: true, message: "Scheduled maintenance" },
      });
      await controlCenter.upsertAlertRule({
        id: "alert-e2e",
        name: "Overdue items",
        metric_key: "overdue_items",
        threshold: 5,
        is_enabled: true,
      });
      await controlCenter.forceWorkspaceReauth({ workspace_id: "tenant-e2e" });
      await controlCenter.setWorkspacePolicy({
        workspace_id: "tenant-e2e",
        checkout_due_hours: 48,
        feature_flags: {
          enable_notifications: true,
          enable_bulk_item_import: false,
          enable_bulk_borrower_tools: true,
          enable_status_tracking: false,
          enable_barcode_generator: true,
        },
      });
      await controlCenter.approveRequest({ id: "approval-e2e" });
    });

    expect(requests).toEqual([
      { action: "get_control_center", payload: {} },
      {
        action: "set_runtime_config",
        payload: {
          key: "maintenance",
          value: { enabled: true, message: "Scheduled maintenance" },
        },
      },
      {
        action: "upsert_alert_rule",
        payload: {
          id: "alert-e2e",
          name: "Overdue items",
          metric_key: "overdue_items",
          threshold: 5,
          is_enabled: true,
        },
      },
      { action: "set_workspace_force_reauth", payload: { workspace_id: "tenant-e2e" } },
      {
        action: "set_workspace_policy",
        payload: {
          workspace_id: "tenant-e2e",
          checkout_due_hours: 48,
          feature_flags: {
            enable_notifications: true,
            enable_bulk_item_import: false,
            enable_bulk_borrower_tools: true,
            enable_status_tracking: false,
            enable_barcode_generator: true,
          },
        },
      },
      { action: "approve_request", payload: { id: "approval-e2e" } },
    ]);
  });

  test("support actions preserve their exact request envelopes", async ({ page }) => {
    const requests = await captureSuperOpsRequests(page);
    await page.goto("/");

    await page.evaluate(async () => {
      const support = await import("/src/services/superOps/support.ts");
      await support.listSupportRequests();
      await support.getSupportRequest({ support_request_id: "support-e2e" });
      await support.updateSupportRequest({
        support_request_id: "support-e2e",
        status: "in_progress",
        internal_notes: "Investigating",
        assign_to_me: true,
        clear_assignment: false,
      });
    });

    expect(requests).toEqual([
      { action: "list_support_requests", payload: {} },
      { action: "get_support_request", payload: { support_request_id: "support-e2e" } },
      {
        action: "update_support_request",
        payload: {
          support_request_id: "support-e2e",
          status: "in_progress",
          internal_notes: "Investigating",
          assign_to_me: true,
          clear_assignment: false,
        },
      },
    ]);
  });

  test("sales and customer actions preserve their exact request envelopes", async ({ page }) => {
    const requests = await captureSuperOpsRequests(page);
    await page.goto("/");

    await page.evaluate(async () => {
      const salesCustomers = await import("/src/services/superOps/salesCustomers.ts");
      await salesCustomers.listSalesLeads();
      await salesCustomers.setSalesLeadStage({
        lead_id: "lead-e2e",
        stage: "quote_converted_to_invoice",
      });
      await salesCustomers.closeSalesLead({ lead_id: "lead-e2e" });
      await salesCustomers.moveSalesLeadToCustomer({ lead_id: "lead-e2e" });
      await salesCustomers.listCustomers({ search: "Acme", limit: 200 });
      await salesCustomers.addCustomerStatusEntry({
        lead_id: "lead-e2e",
        invoice_id: "invoice-e2e",
        status: "awaiting_payment",
      });
    });

    expect(requests).toEqual([
      { action: "list_sales_leads", payload: {} },
      {
        action: "set_sales_lead_stage",
        payload: { lead_id: "lead-e2e", stage: "quote_converted_to_invoice" },
      },
      { action: "close_sales_lead", payload: { lead_id: "lead-e2e" } },
      { action: "move_sales_lead_to_customer", payload: { lead_id: "lead-e2e" } },
      { action: "list_customers", payload: { search: "Acme", limit: 200 } },
      {
        action: "add_customer_status_entry",
        payload: {
          lead_id: "lead-e2e",
          invoice_id: "invoice-e2e",
          status: "awaiting_payment",
        },
      },
    ]);
  });

  test("internal snapshot action preserves its exact request envelope", async ({ page }) => {
    const requests = await captureSuperOpsRequests(page);
    await page.goto("/");

    await page.evaluate(async () => {
      const internalOps = await import("/src/services/superOps/internalOps.ts");
      await internalOps.getInternalOpsSnapshot();
    });

    expect(requests).toEqual([{ action: "get_internal_ops_snapshot", payload: {} }]);
  });

  test("session actions preserve device and default payload transformations", async ({ page }) => {
    const requests = await captureSuperOpsRequests(page);
    await page.goto("/");
    await page.evaluate(() => {
      localStorage.setItem("itemtraxx-device-id", "device-e2e");
      localStorage.setItem("itemtraxx-device-label", "Test device");
    });

    const sessions = await page.evaluate(async () => {
      const sessionOps = await import("/src/services/superOps/sessions.ts");
      await sessionOps.touchSuperAdminSession();
      await sessionOps.touchSuperAdminSession({
        loginMethod: "passkey",
        loginLocation: "super_settings",
      });
      const listed = await sessionOps.listSuperAdminSessions();
      await sessionOps.revokeSuperAdminSession("session-e2e");
      await sessionOps.revokeAllSuperAdminSessions();
      return listed;
    });

    expect(sessions).toEqual([
      expect.objectContaining({ id: "session-e2e", device_id: "device-e2e", is_current: true }),
      expect.objectContaining({ id: "session-remote-e2e", device_id: "device-remote-e2e", is_current: false }),
    ]);
    expect(requests).toEqual([
      {
        action: "touch_session",
        payload: {
          device_id: "device-e2e",
          device_label: "Test device",
          login_method: null,
          login_location: null,
        },
      },
      {
        action: "touch_session",
        payload: {
          device_id: "device-e2e",
          device_label: "Test device",
          login_method: "passkey",
          login_location: "super_settings",
        },
      },
      {
        action: "list_sessions",
        payload: { device_id: "device-e2e", device_label: "Test device" },
      },
      {
        action: "revoke_session",
        payload: {
          session_id: "session-e2e",
          device_id: "device-e2e",
          device_label: "Test device",
        },
      },
      {
        action: "revoke_all_sessions",
        payload: {
          sign_out_current: false,
          device_id: "device-e2e",
          device_label: "Test device",
        },
      },
    ]);
  });
});
