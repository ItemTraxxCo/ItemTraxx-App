import { expect, test } from "@playwright/test";
import {
  mockAdminOps, mockBorrowerEncryptionMode, mockManagerLayout, mockSystemStatus,
  mockUnauthenticatedSession, navigateApp, seedCookieConsent, setIndividualAccountSession,
  setTenantAccountSession, setWorkspaceAdminSession,
} from "./helpers/testHarness";

const endpoint = /\/functions(?:\/v1)?\/legal-acceptance(?:\?.*)?$/;
const terms = {
  document_type: "terms_of_service", document_version: "2026-12-31",
  document_hash: "5361cdfa5bc8f95c55e508de0944b15c004b187175a4385b846612107721780f",
  url_path: "/legal/terms", effective_at: "2026-12-31T00:00:00Z",
};
const dpa = {
  ...terms, document_type: "dpa", url_path: "/legal/dpa",
  document_hash: "3a1304cc9f84e3ba2a54fe72eaf42a8e4c332fc4404098474e153c504946b24c",
};
const receipt = { data: { accepted_at: "2027-01-01T00:00:00Z", already_accepted: false } };

test.beforeEach(async ({ page, baseURL }) => {
  await seedCookieConsent(page, baseURL, { analytics: false, diagnostics: false });
  await mockSystemStatus(page);
  await mockUnauthenticatedSession(page);
  await mockAdminOps(page);
  await mockManagerLayout(page);
  await mockBorrowerEncryptionMode(page);
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.goto("/");
  await page.evaluate(() => {
    for (const role of ["workspace_admin", "individual_account", "tenant_account"]) {
      localStorage.setItem("itemtraxx:onboarding:v1:" + role, new Date().toISOString());
    }
  });
});

test("individual agreement blocks deep links and repeats only on a new version", async ({ page }) => {
  let version = terms.document_version;
  let accepted = "";
  let writes = 0;
  await page.route(endpoint, route => {
    const body = route.request().postDataJSON();
    if (body.action === "accept") {
      expect(body.signatory).toBeUndefined();
      expect(body.documents).toEqual([{
        document_type: terms.document_type, document_version: version, document_hash: terms.document_hash,
      }]);
      writes++;
      accepted = version;
      return route.fulfill({ json: receipt });
    }
    return route.fulfill({ json: { data: { pending: accepted === version ? [] : [{ ...terms, document_version: version }] } } });
  });
  await setIndividualAccountSession(page);
  await navigateApp(page, "/account/items");
  const dialog = page.getByRole("dialog", { name: "Individual terms" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(dialog.getByRole("link")).toHaveAttribute("href", "/legal/terms");
  await expect(dialog).toContainText("December 31, 2026");
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await navigateApp(page, "/account");
  await expect(dialog).toBeVisible();
  await expect(page.locator(".mgr-side")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Agree and continue" })).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Agree and continue" }).click();
  await expect(page.getByRole("heading", { name: "My inventory" })).toBeVisible();
  await setIndividualAccountSession(page);
  await expect.poll(() => accepted).toBe(version);
  await expect(page.getByRole("heading", { name: "My inventory" })).toBeVisible();
  expect(writes).toBe(1);
  version = "2027-02-01";
  await setIndividualAccountSession(page);
  await expect(dialog).toContainText(version);
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
});

test("primary admin must supply both fields and affirm authority, failed submissions stay blocked", async ({ page }) => {
  let attempts = 0;
  await page.route(endpoint, route => {
    const body = route.request().postDataJSON();
    if (body.action === "status") {
      return route.fulfill({ json: { data: { pending: attempts < 2 ? [terms, dpa] : [] } } });
    }
    expect(body.signatory).toEqual({ authorized: true, full_name: "Sam Lee", work_email: "sam@example.org" });
    expect(body.documents.map((doc: typeof terms) => doc.document_type)).toEqual(["terms_of_service", "dpa"]);
    return ++attempts === 1 ? route.fulfill({ status: 503, json: { error: "Unable to save" } }) : route.fulfill({ json: receipt });
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await setWorkspaceAdminSession(page);
  await navigateApp(page, "/admin");
  const dialog = page.getByRole("dialog", { name: "Organization agreement" });
  await expect(dialog).toContainText("authorized to bind");
  await expect(dialog.getByRole("link")).toHaveCount(2);
  const agree = dialog.getByRole("button", { name: "Agree and continue" });
  await dialog.getByLabel("Full name").fill("Sam Lee");
  await dialog.getByLabel("Work email").fill("sam@example.org");
  await expect(agree).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await dialog.getByLabel("Work email").fill("invalid");
  await expect(agree).toBeDisabled();
  await expect(dialog.getByRole("alert")).toContainText("valid work email");
  await dialog.getByLabel("Work email").fill("sam@example..org");
  await expect(agree).toBeDisabled();
  await dialog.getByLabel("Work email").fill("sam@example.org");
  await dialog.getByLabel("Full name").fill("  ");
  await expect(agree).toBeDisabled();
  await dialog.getByLabel("Full name").fill("Sam\u200b Lee");
  await expect(agree).toBeDisabled();
  await expect(dialog.getByRole("alert")).toContainText("hidden characters");
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByLabel("Full name").fill("Sam Lee");
  await agree.click();
  await expect(dialog.getByRole("alert")).toContainText("Unable to save");
  await expect(dialog.getByLabel("Full name")).toHaveValue("Sam Lee");
  await expect(dialog.getByLabel("Work email")).toHaveValue("sam@example.org");
  await expect(page.locator(".mgr-side")).toHaveCount(0);
  await agree.click();
  await expect(page.getByRole("heading", { name: "Workspace overview" })).toBeVisible();
});

test("sign-out failure stays visible inside the dialog and retry never mounts checkout", async ({ page }) => {
  let attempts = 0;
  let writes = 0;
  await page.route(endpoint, route => {
    if (route.request().postDataJSON().action === "accept") writes++;
    return route.fulfill({ json: { data: { pending: [terms] } } });
  });
  await page.route("**/api/auth/sign-out", route => ++attempts === 1
    ? route.fulfill({ status: 503, json: { message: "Unavailable" } })
    : route.fulfill({ json: { success: true } }));
  await setIndividualAccountSession(page);
  await navigateApp(page, "/checkout");
  const dialog = page.getByRole("dialog", { name: "Individual terms" });
  const signOut = dialog.getByRole("button", { name: "Sign out" });
  await expect(signOut).toBeVisible();
  await page.evaluate(() => {
    new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes].some(node =>
        node instanceof Element && node.id === "checkout-offline-notice"))) {
        document.body.dataset.checkoutMounted = "true";
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  page.on("dialog", confirm => confirm.accept());
  await signOut.click();
  await expect(dialog.getByRole("alert")).toContainText("Unable to complete logout");
  await signOut.click();
  await expect(page).toHaveURL(/\/login$/);
  expect(await page.evaluate(() => document.body.dataset.checkoutMounted)).toBeUndefined();
  expect(writes).toBe(0);
});

test("status errors block until an explicit empty response and staff never get a prompt", async ({ page }) => {
  let checks = 0;
  await page.route(endpoint, route => ++checks === 1
    ? route.fulfill({ json: { data: {} } })
    : route.fulfill({ json: { data: { pending: [] } } }));
  await setWorkspaceAdminSession(page);
  await navigateApp(page, "/admin");
  await expect(page.getByRole("alert")).toContainText("Unable to check");
  await expect(page.locator(".mgr-side")).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Workspace overview" })).toBeVisible();
  await expect(page.locator("dialog")).toHaveCount(0);
  await setTenantAccountSession(page);
  await navigateApp(page, "/checkout");
  await expect(page.locator("#checkout-offline-notice")).toHaveCount(1);
  expect(checks).toBe(2);
});

test("a late empty status cannot clear a different workspace's agreement", async ({ page }) => {
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route(endpoint, async route => {
    const first = route.request().postDataJSON().expected_workspace_id === "first";
    if (first) await delayed;
    await route.fulfill({ json: { data: { pending: first ? [] : [dpa] } } });
  });
  await setWorkspaceAdminSession(page, "first");
  const request = page.waitForRequest(endpoint);
  await navigateApp(page, "/admin");
  await request;
  await expect(page.locator(".mgr-side")).toHaveCount(0);
  await setWorkspaceAdminSession(page, "second");
  const dialog = page.getByRole("dialog", { name: "Organization agreement" });
  await expect(dialog).toBeVisible();
  const late = page.waitForResponse(response => endpoint.test(response.url()) &&
    response.request().postDataJSON().expected_workspace_id === "first");
  release();
  await (await late).finished();
  await expect(dialog.getByRole("link")).toHaveAttribute("href", "/legal/dpa");
  await expect(page.locator(".mgr-side")).toHaveCount(0);
});

test("a stale agreement refreshes without reusing consent, then recognizes a concurrent acceptance", async ({ page }) => {
  let writes = 0;
  await page.route(endpoint, route => {
    if (route.request().postDataJSON().action === "accept") {
      writes++;
      return route.fulfill({ status: 409, json: { error: "Please refresh your acceptance status." } });
    }
    const pending = writes < 2 ? [{ ...terms, document_version: writes ? "v2" : "v1" }] : [];
    return route.fulfill({ json: { data: { pending } } });
  });
  await setIndividualAccountSession(page);
  await navigateApp(page, "/account");
  const dialog = page.getByRole("dialog", { name: "Individual terms" });
  const agree = dialog.getByRole("button", { name: "Agree and continue" });
  await expect(dialog).toContainText("v1");
  await dialog.getByRole("checkbox").check();
  await agree.click();
  await expect(dialog).toContainText("v2");
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await expect(agree).toBeDisabled();
  await expect(page.locator(".mgr-side")).toHaveCount(0);
  await dialog.getByRole("checkbox").check();
  await agree.click();
  await expect(page.getByRole("heading", { name: "My inventory" })).toBeVisible();
  expect(writes).toBe(2);
});

test("a lost receipt checks the server before asking for another signature", async ({ page }) => {
  let writes = 0;
  await page.route(endpoint, route => {
    if (route.request().postDataJSON().action === "status") {
      return route.fulfill({ json: { data: { pending: writes ? [] : [dpa] } } });
    }
    writes++;
    return route.abort("failed");
  });
  await setWorkspaceAdminSession(page);
  await navigateApp(page, "/admin");
  const dialog = page.getByRole("dialog", { name: "Organization agreement" });
  await dialog.getByLabel("Full name").fill("Sam Lee");
  await dialog.getByLabel("Work email").fill("sam@example.org");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Agree and continue" }).click();
  await expect(page.getByRole("heading", { name: "Workspace overview" })).toBeVisible();
  expect(writes).toBe(1);
});
