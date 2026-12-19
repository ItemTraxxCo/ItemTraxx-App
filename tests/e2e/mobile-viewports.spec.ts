import { expect, test } from "@playwright/test";
import { mockSystemStatus, mockUnauthenticatedSession } from "./helpers/testHarness";

test.describe("Mobile viewport coverage", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
  });

  test("landing CTA buttons stay visible on mobile", async ({ page }) => {
    await page.goto("/");
    const heroActions = page.locator(".hero-actions");
    await expect(heroActions.getByRole("link", { name: "Pricing", exact: true })).toBeVisible();
    await expect(heroActions.getByRole("link", { name: "Try demo", exact: true })).toBeVisible();
  });

  test("landing lookup opens item history without horizontal overflow", async ({ page }) => {
    await page.goto("/#workflow");
    const lookup = page.getByRole("region", { name: "Keep every item in view." });
    await lookup.getByRole("searchbox").fill("macbook");
    await lookup.getByRole("button", { name: /MacBook Pro/ }).click();
    await expect(lookup.getByText("MBP-57")).toBeVisible();
    await expect(lookup.getByText("Returned by Robin Diaz")).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: document.documentElement.clientWidth,
    }));
    expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
  });
});
