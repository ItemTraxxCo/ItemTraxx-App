import { expect, test } from "@playwright/test";
import { mockSystemStatus, mockUnauthenticatedSession } from "./helpers/testHarness";

test.describe("Public contact forms", () => {
  test.beforeEach(async ({ page }) => {
    await mockSystemStatus(page);
    await mockUnauthenticatedSession(page);
  });

  test("contact sales submits the expected edge payload and shows confirmation", async ({ page }) => {
    let capturedPayload: Record<string, unknown> | null = null;

    await page.route(/\/functions(?:\/v1)?\/contact-sales-submit(?:\?.*)?$/, async (route) => {
      capturedPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, data: { lead_id: "lead-e2e-1" } }),
      });
    });

    await page.goto("/contact-sales");
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("Taylor Smith");
    await page.getByLabel("Reply email address").fill("taylor@example.edu");
    await page.getByLabel("Please Select Plan").selectOption("workspace_core");
    await page
      .getByLabel("School, district or organization name (leave blank for individual plans)")
      .fill("Example School");
    await page.getByLabel("Additional information").fill("We need help evaluating ItemTraxx.");
    await page.getByRole("button", { name: "Submit Sales Request" }).click();

    await expect(page.getByRole("heading", { name: "Thanks for reaching out." })).toBeVisible();
    await expect(page).toHaveURL(/\/submitconfirmation$/);
    expect(capturedPayload).toMatchObject({
      plan: "workspace_core",
      name: "Taylor Smith",
      organization: "Example School",
      reply_email: "taylor@example.edu",
      details: "We need help evaluating ItemTraxx.",
      intent: "sales",
      turnstile_token: "",
      website: "",
    });

    await page.reload();
    await expect(page.getByRole("heading", { name: "Thanks for reaching out." })).toBeVisible();
  });

  test("contact support submits the expected edge payload and shows confirmation", async ({ page }) => {
    let capturedPayload: Record<string, unknown> | null = null;

    await page.route(/\/functions(?:\/v1)?\/contact-support-submit(?:\?.*)?$/, async (route) => {
      capturedPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, data: { accepted: true, request_id: "support-e2e-1" } }),
      });
    });

    await page.goto("/contact-support");
    await page.getByLabel("Name").fill("Jordan Lee");
    await page.getByLabel("Reply email address").fill("jordan@example.edu");
    await page.getByLabel("Category").selectOption("bug");
    await page.getByLabel("Subject").fill("Checkout issue");
    await page.getByLabel("Message").fill("The checkout page showed an unexpected error.");
    await page.getByRole("button", { name: "Submit Support Request" }).click();

    await expect(page.getByRole("heading", { name: "Thanks for reaching out." })).toBeVisible();
    await expect(page).toHaveURL(/\/submitconfirmation$/);
    expect(capturedPayload).toMatchObject({
      name: "Jordan Lee",
      reply_email: "jordan@example.edu",
      category: "bug",
      subject: "Checkout issue",
      message: "The checkout page showed an unexpected error.",
      turnstile_token: "",
      website: "",
      attachments: [],
    });
  });

  test("direct visits do not claim a submission succeeded", async ({ page }) => {
    await page.goto("/submitconfirmation");

    await expect(page.getByRole("heading", { name: "No recent submission" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Thanks for reaching out." })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Choose a contact option" })).toHaveAttribute("href", "/contact");
  });

  test("stale submission confirmations fall back to the contact page", async ({ page }) => {
    await page.addInitScript(() => {
      window.sessionStorage.setItem("itemtraxx.submit-confirmation", JSON.stringify({
        kind: "support",
        submissionRef: "support-old",
        submittedAt: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
      }));
    });
    await page.goto("/submitconfirmation");

    await expect(page.getByRole("heading", { name: "No recent submission" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Thanks for reaching out." })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Choose a contact option" })).toHaveAttribute("href", "/contact");
  });

  test("confirmation content fills the viewport at desktop and mobile sizes without hiding consent UI", async ({ page }) => {
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.goto("/");
      await page.evaluate(() => window.sessionStorage.removeItem("itemtraxx.submit-confirmation"));
      await page.setViewportSize(viewport);
      await page.goto("/submitconfirmation");
      await expect(page.getByRole("heading", { name: "No recent submission" })).toBeVisible();
      await expect(page.getByRole("dialog", { name: "Cookie preferences" })).toBeVisible();

      const expectFullViewportShell = async () => {
        const bounds = await page.locator(".submit-confirmation-page-shell").evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return {
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            documentWidth: document.documentElement.scrollWidth,
          };
        });
        expect(bounds.top).toBeCloseTo(0, 0);
        expect(bounds.right).toBeCloseTo(viewport.width, 0);
        expect(bounds.bottom).toBeCloseTo(viewport.height, 0);
        expect(bounds.documentWidth).toBe(viewport.width);
      };

      await expectFullViewportShell();

      await page.evaluate(() => {
        window.sessionStorage.setItem("itemtraxx.submit-confirmation", JSON.stringify({
          kind: "support",
          submissionRef: "support-old",
          submittedAt: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
        }));
      });
      await page.reload();
      await expect(page.getByRole("heading", { name: "No recent submission" })).toBeVisible();
      await expect(page.getByRole("dialog", { name: "Cookie preferences" })).toBeVisible();
      await expectFullViewportShell();

      await page.evaluate(() => {
        window.sessionStorage.setItem("itemtraxx.submit-confirmation", JSON.stringify({
          kind: "support",
          submissionRef: "support-current",
          submittedAt: new Date().toISOString(),
        }));
      });
      await page.reload();
      await expect(page.getByRole("heading", { name: "Thanks for reaching out." })).toBeVisible();
      await expect(page.getByRole("dialog", { name: "Cookie preferences" })).toBeVisible();
      await expectFullViewportShell();
    }
  });
});
