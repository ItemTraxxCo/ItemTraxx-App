import { expect, test } from "@playwright/test";
import {
  mockManagerLayout,
  mockAdminOps, mockBorrowerEncryptionMode, mockSystemStatus, mockUnauthenticatedSession,
  navigateApp, seedCookieConsent, setWorkspaceAdminSession,
} from "./helpers/testHarness";

test.beforeEach(async ({page, baseURL}) => {
  await seedCookieConsent(page, baseURL);
  await mockSystemStatus(page);
  await mockUnauthenticatedSession(page);
  await mockAdminOps(page);
  await mockManagerLayout(page);
  await mockBorrowerEncryptionMode(page);
  await page.route("**/rest/v1/**", route => route.fulfill({json:[]}));
  await page.route(/\/functions(?:\/v1)?\/admin-(?:item|borrower)-mutate/, route => route.fulfill({json:{data:[]}}));
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("itemtraxx:onboarding:v1:workspace_admin", new Date().toISOString()));
  await setWorkspaceAdminSession(page);
  await navigateApp(page, "/admin");
  await expect(page.getByRole("heading", {name:"Workspace overview"})).toBeVisible();
});

test("collapsed navigation keeps its position through hover, route changes and search", async ({page}) => {
  const sidebar = page.locator(".mgr-side");
  const items = sidebar.getByRole("link", {name:"Items", exact:true});
  const top = (await items.boundingBox())!.y;
  await sidebar.getByRole("button", {name:"Toggle sidebar"}).click();
  await page.mouse.move(600, 400);
  await expect(sidebar).toHaveCSS("width", "64px");
  expect((await items.boundingBox())!.y).toBeCloseTo(top, 0);
  await items.hover();
  await expect(sidebar).toHaveCSS("width", "242px");
  await items.click();
  await expect(page.getByRole("heading", {name:"Items", exact:true})).toBeVisible();
  await expect(sidebar).toHaveCSS("width", "242px");
  await page.mouse.move(600, 400);
  await expect(sidebar).toHaveCSS("width", "64px");
  await page.keyboard.press("Control+k");
  await expect(sidebar).toHaveCSS("width", "242px");
  await expect(sidebar.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("borrowers");
  await expect(sidebar.getByRole("link",{name:"Borrowers",exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sidebar).toHaveCSS("width", "64px");
});

test("quick access borrower fields and tools on a phone", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button", {name:"Add borrower",exact:true}).click();
  const dialog = page.getByRole("dialog", {name:"Add borrower"});
  await expect(dialog).toBeVisible();
  const first = await dialog.getByLabel("First Name").boundingBox();
  const last = await dialog.getByLabel("Last Name",{exact:true}).boundingBox();
  expect(first!.y).toEqual(last!.y);
  expect(last!.x).toBeGreaterThan(first!.x);
  const id = dialog.getByLabel("Borrower ID");
  const top = (await id.boundingBox())!.y;
  await dialog.getByText("Single name").click();
  await dialog.getByLabel("Name / Identifier").fill("Media cart");
  await dialog.getByRole("button",{name:/Specific Tenant Accounts/}).click();
  expect((await id.boundingBox())!.y).toEqual(top);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await dialog.getByRole("button",{name:"Cancel"}).click();
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByRole("button",{name:"Open navigation"}).click();
  await page.getByRole("navigation").getByRole("button",{name:"Export"}).click();
  await expect(page.getByRole("dialog").getByRole("link",{name:"Item logs"})).toBeVisible();
});

test("barcode previews deduplicate codes and clear on edit", async ({ page }) => {
  await page.getByRole("navigation").getByRole("link", { name: "Barcode generator" }).click();
  const input = page.getByLabel("Barcodes · one per line");
  const download = page.getByRole("button", {name:"Download PDF"});
  await expect(download).toBeDisabled();
  await input.fill("ITEM-1\nITEM-1\nITEM-2");
  await page.getByRole("button", {name:"Generate labels"}).click();
  await expect(page.locator(".label-preview figure svg")).toHaveCount(2);
  await expect(download).toBeEnabled();
  await input.fill("ITEM-3");
  await expect(download).toBeDisabled();
  await expect(page.locator(".label-preview figure")).toHaveCount(0);
});
