import { expect, test } from "@playwright/test";
import {
  mockAdminOps,
  mockSuperDashboard,
  mockSuperItemMutate,
  mockSuperLogsQuery,
  mockSuperWorkspaceMutate,
  mockSystemStatus,
  mockUnauthenticatedSession,
  navigateApp,
  setSuperAdminSession,
  setWorkspaceAdminSession,
} from "./helpers/testHarness";

test.describe("global CSS ownership contracts", () => {
  test.beforeEach(async ({ page }) => {
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
    await mockAdminOps(page);
    await mockSuperDashboard(page);
    await mockSuperWorkspaceMutate(page);
    await mockSuperItemMutate(page);
    await mockSuperLogsQuery(page);
  });

  test("authenticated CSS is absent from public startup and resolves before protected UI", async ({
    page,
  }) => {
    const authenticatedCssRequests: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.endsWith("/src/styles/authenticated.css")) {
        authenticatedCssRequests.push(request.url());
      }
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Inventory Tracking Made Simple", exact: true })).toBeVisible();
    expect(authenticatedCssRequests).toEqual([]);

    await setWorkspaceAdminSession(page);
    await navigateApp(page, "/admin");
    await expect(page.getByRole("heading", { name: "Workspace overview", exact: true })).toBeVisible();
    await expect.poll(() => authenticatedCssRequests.length).toBe(1);
    expect(
      await page.locator(".tiles").evaluate((element) => getComputedStyle(element).display),
    ).toBe("grid");
  });

  test("protected tables retain horizontal overflow and mobile navigation stays fixed", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/logs");

    const tableWrap = page.locator(".sa-table-wrap");
    await expect(tableWrap).toBeVisible();
    await expect
      .poll(() =>
        tableWrap.evaluate((element) => ({
          clientWidth: element.clientWidth,
          overflowX: getComputedStyle(element).overflowX,
          scrollWidth: element.scrollWidth,
        })),
      )
      .toMatchObject({ overflowX: "auto" });
    const tableMetrics = await tableWrap.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(tableMetrics.scrollWidth).toBeGreaterThan(tableMetrics.clientWidth);

    // The global .top-menu dropdown is intentionally hidden on /super-admin/*
    // routes (App.vue's showTopMenu) — the sidebar's own profile menu is the
    // equivalent protected-area nav control here, and carries the same
    // role="menu" popover contract the old dropdown did.
    const menuButton = page.getByRole("button", {name:"Open navigation"});
    if (await menuButton.isVisible()) await menuButton.click();
    const sidebar = page.locator(".sa-side");
    await expect(sidebar).toBeVisible();
    expect(await sidebar.evaluate((element) => getComputedStyle(element).position)).toBe("fixed");

    // Unlike the old top-right menu, the profile trigger sits at the bottom
    // of the sidebar, under where the cookie consent banner renders.
    const consent = page.getByRole("dialog", { name: "Cookie preferences" });
    if (await consent.isVisible()) await consent.getByRole("button", { name: "Essential only" }).click();

    await page.locator(".sa-profile-trigger").click();
    const popover = page.getByRole("menu");
    await expect(popover).toBeVisible();
    const popoverBox = await popover.boundingBox();
    expect(popoverBox).not.toBeNull();
    expect(popoverBox!.x).toBeGreaterThanOrEqual(0);
    expect(popoverBox!.x + popoverBox!.width).toBeLessThanOrEqual(390);
  });

  test("reduced motion disables authenticated skeleton shimmer", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    let releaseItems!: () => void;
    const itemsReady = new Promise<void>((resolve) => { releaseItems = resolve; });
    await page.route(/\/functions(?:\/v1)?\/super-item-mutate(?:\?.*)?$/, async (route) => {
      const body = (route.request().postDataJSON() as { action?: string }) ?? {};
      if (body.action !== "list" && body.action !== "list_metadata") {
        await route.fallback();
        return;
      }
      await itemsReady;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [] }),
      });
    });

    await page.goto("/");
    await setSuperAdminSession(page);
    await navigateApp(page, "/super-admin/items");

    try {
      const skeleton = page.getByRole("rowgroup", { name: "Loading records" });
      const bone = skeleton.locator(".bone").first();
      await expect(bone).toBeVisible();
      await expect(bone).toHaveCSS("animation-name", "none");
    } finally {
      releaseItems();
    }
  });

  test("single-route admin styles retain their scoped visual contracts", async ({ page }) => {
    const hasScopedRule = (className: string) =>
      page.evaluate((targetClass) => {
        for (const sheet of document.styleSheets) {
          let rules: CSSRuleList;
          try {
            rules = sheet.cssRules;
          } catch {
            continue;
          }
          for (const rule of Array.from(rules)) {
            if (
              rule instanceof CSSStyleRule &&
              rule.selectorText.includes(`.${targetClass}[data-v-`)
            ) {
              return true;
            }
          }
        }
        return false;
      }, className);

    await page.route("**/rest/v1/**", async (route) => {
      const request = route.request();
      if (request.method() === "HEAD") {
        await route.fulfill({ status: 200, headers: { "content-range": "0-0/7" } });
        return;
      }
      if (new URL(request.url()).pathname.endsWith("/rest/v1/items")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([
            {
              id: "item-css-owner",
              workspace_id: "tenant-e2e",
              name: "CSS owner camera",
              barcode: "CSS-OWNER-1",
              serial_number: "SERIAL-1",
              status: "available",
              notes: "Route-owned note",
            },
          ]),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });
    await page.route(/\/functions(?:\/v1)?\/admin-item-mutate(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [] }),
      });
    });

    await page.goto("/");
    await page.evaluate(() => {
      window.localStorage.setItem("itemtraxx:onboarding:v1:workspace_admin", new Date().toISOString());
      window.localStorage.setItem(
        "itemtraxx-cookie-consent",
        JSON.stringify({
          version: 2,
          preferences: { analytics: false, diagnostics: false },
          updatedAt: new Date().toISOString(),
        }),
      );
    });
    await setWorkspaceAdminSession(page);

    await navigateApp(page, "/admin");
    const adminCard = page.getByRole("button", { name:"Add item", exact:true });
    await expect(adminCard).toBeVisible();
    expect(
      await adminCard.evaluate((element) => {
        const style = getComputedStyle(element);
        return { display: style.display, borderRadius: style.borderRadius };
      }),
    ).toEqual({ display: "flex", borderRadius: "9px" });
    expect(await hasScopedRule("tiles")).toBe(true);

    await navigateApp(page, "/admin/items");
    await page.getByRole("button",{name:"+ Add item"}).click();
    const formHelp = page.locator(".form-help-row").first();
    await expect(formHelp).toBeVisible();
    expect(
      await formHelp.evaluate((element) => {
        const style = getComputedStyle(element);
        return { display: style.display, justifyContent: style.justifyContent };
      }),
    ).toEqual({ display: "flex", justifyContent: "space-between" });
    expect(await hasScopedRule("form-help-row")).toBe(true);

    await page.getByRole("dialog").getByRole("button",{name:"Close"}).click();
    const notesCell = page.locator(".item-notes-cell");
    await expect(notesCell).toHaveText("Route-owned note");
    expect(await notesCell.evaluate((element) => getComputedStyle(element).minWidth)).toBe("220px");
    expect(await hasScopedRule("item-notes-cell")).toBe(true);

    await notesCell.click();
    const notesReadOnly = page.locator(".item-notes-readonly");
    await expect(notesReadOnly).toHaveText("Route-owned note");
    expect(await hasScopedRule("item-notes-readonly")).toBe(true);

    await page.getByRole("button", { name: "Edit item" }).click();
    const notesInput = page.locator(".item-notes-input");
    await expect(notesInput).toBeVisible();
    expect(await notesInput.evaluate((element) => Math.round(parseFloat(getComputedStyle(element).width))+"px")).toBe(
      `${await notesInput.evaluate((element) => element.parentElement?.clientWidth ?? 0)}px`,
    );
    expect(await hasScopedRule("item-notes-input")).toBe(true);
  });
});
