import { expect, test } from "@playwright/test";
import type { BrowserContext, Page, Route } from "@playwright/test";
import {
  mockUnauthenticatedSession,
  mockAcceptedTerms,
  navigateApp,
  waitForPublicAuthBootstrap,
} from "./helpers/testHarness";

type SessionRow = {
  id: string;
  device_id: string;
  device_label: string | null;
  user_agent: string | null;
  created_at: string;
  last_seen_at: string;
};

type AdminOpsState = {
  sessions: SessionRow[];
  revoked: Set<string>;
  revokedAuthLineage: boolean;
  nextId: number;
};

const DEVICE_ID_KEY = "itemtraxx-device-id";
const DEVICE_LABEL_KEY = "itemtraxx-device-label";

const createState = (): AdminOpsState => ({
  sessions: [],
  revoked: new Set<string>(),
  revokedAuthLineage: false,
  nextId: 1,
});

const installSystemStatusMock = async (context: BrowserContext) => {
  await mockAcceptedTerms(context);
  await context.route(/\/functions(?:\/v1)?\/system-status(?:\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "operational",
        checks: { config: "ok", db: "ok", incident_io: "ok" },
        incident_summary: "All systems operational.",
        checked_at: new Date().toISOString(),
        maintenance: { enabled: false, message: "" },
      }),
    });
  });
};

const installAdminOpsMock = async (context: BrowserContext, state: AdminOpsState) => {
  await context.route(/\/functions(?:\/v1)?\/admin-ops(?:\?.*)?$/, async (route: Route) => {
    if (route.request().method() !== "POST") {
      await route.fulfill({
        status: 405,
        contentType: "application/json",
        body: JSON.stringify({ error: "Method not allowed" }),
      });
      return;
    }

    const body = (route.request().postDataJSON() as
      | { action?: string; payload?: Record<string, unknown> }
      | undefined) ?? { action: "", payload: {} };
    const action = body.action ?? "";
    const payload = body.payload ?? {};
    const deviceId = typeof payload.device_id === "string" ? payload.device_id : "";
    const deviceLabel = typeof payload.device_label === "string" ? payload.device_label : null;
    const now = new Date().toISOString();

    const ok = async (data: unknown) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data }),
      });
    };

    if (action === "touch_session") {
      if (!deviceId) {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ error: "Device session is required." }),
        });
        return;
      }
      if (state.revoked.has(deviceId)) {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: "Session revoked" }),
        });
        return;
      }
      if (state.revokedAuthLineage && !state.sessions.some((session) => session.device_id === deviceId)) {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: "Session revoked" }),
        });
        return;
      }
      const existing = state.sessions.find((session) => session.device_id === deviceId);
      if (existing) {
        existing.last_seen_at = now;
        existing.device_label = deviceLabel;
      } else {
        state.sessions.push({
          id: `session-${state.nextId++}`,
          device_id: deviceId,
          device_label: deviceLabel,
          user_agent: null,
          created_at: now,
          last_seen_at: now,
        });
      }
      await ok({ ok: true });
      return;
    }

    if (action === "validate_session") {
      await ok({ valid: !!deviceId && state.sessions.some((session) => session.device_id === deviceId) });
      return;
    }

    if (action === "list_sessions") {
      await ok({
        sessions: state.sessions.map((session) => ({
          ...session,
          is_current: !!deviceId && session.device_id === deviceId,
        })),
      });
      return;
    }

    if (action === "revoke_session") {
      const sessionId = typeof payload.session_id === "string" ? payload.session_id : "";
      const match = state.sessions.find((session) => session.id === sessionId);
      if (!match) {
        await route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ error: "Session not found." }),
        });
        return;
      }
      state.revoked.add(match.device_id);
      state.revokedAuthLineage = true;
      state.sessions = state.sessions.filter((session) => session.id !== sessionId);
      await ok({ revoked: true });
      return;
    }

    await ok({});
  });
};

const seedWorkspaceAdminState = async (page: Page, deviceId: string, deviceLabel: string) => {
  await page.goto("/");
  await page.waitForFunction(() => typeof window.__itemtraxxTest?.setWorkspaceAdminSession === "function");
  await waitForPublicAuthBootstrap(page);
  await page.evaluate(
    ({ workspaceId, deviceId: id, deviceLabel: label, deviceIdKey, deviceLabelKey }) => {
      localStorage.setItem(deviceIdKey, id);
      localStorage.setItem(deviceLabelKey, label);
      window.__itemtraxxTest?.setWorkspaceAdminSession(workspaceId);
    },
    {
      workspaceId: "tenant-e2e",
      deviceId,
      deviceLabel,
      deviceIdKey: DEVICE_ID_KEY,
      deviceLabelKey: DEVICE_LABEL_KEY,
    }
  );
};

const callAdminOps = async <T>(page: Page, action: string, payload: Record<string, unknown> = {}) => {
  return await page.evaluate(async ({ action, payload }) => {
    const response = await fetch("/functions/admin-ops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, payload }),
    });
    const body = await response.json();
    return { status: response.status, body };
  }, { action, payload }) as { status: number; body: { data?: T; error?: string } };
};

test.describe("Workspace Admin device revocation", () => {

  test("HTTP session heartbeat repeats after start and handles server-side termination", async ({ page }) => {
    let authenticatedPhase = false;
    let heartbeatRequests = 0;
    await installSystemStatusMock(page.context());
    await page.route("**/api/auth/get-session", async (route) => {
      if (!authenticatedPhase) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(null),
        });
        return;
      }
      heartbeatRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(heartbeatRequests === 1 ? {
          user: { id: "better-auth-heartbeat", email: "heartbeat@example.com", name: "Heartbeat", emailVerified: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
          session: { id: "session-heartbeat", userId: "better-auth-heartbeat", token: "token", expiresAt: new Date(Date.now()+3600000).toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        } : null),
      });
    });
    await page.route(/\/rest\/v1\/profiles(?:\?.*)?$/, (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([{ id: "user-heartbeat", role: "workspace_admin", workspace_id: "tenant-e2e", auth_email: "heartbeat@example.com", is_active: true }]),
    }));
    await page.route(/\/functions(?:\/v1)?\/admin-ops(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { ok: true, valid: true } }),
      });
    });

    await page.goto("/?e2e-session-heartbeat=1");
    await page.waitForFunction(() => typeof window.__itemtraxxTest?.setWorkspaceAdminSession === "function");
    await waitForPublicAuthBootstrap(page);
    authenticatedPhase = true;
    await page.evaluate(
      ({ deviceIdKey, deviceLabelKey }) => {
        localStorage.setItem(deviceIdKey, "device-heartbeat");
        localStorage.setItem(deviceLabelKey, "Heartbeat browser");
        window.__itemtraxxTest?.setWorkspaceAdminSession("tenant-e2e");
      },
      { deviceIdKey: DEVICE_ID_KEY, deviceLabelKey: DEVICE_LABEL_KEY },
    );
    await navigateApp(page, "/admin");

    await expect.poll(() => heartbeatRequests).toBe(2);
    const overlay = page.getByRole("alertdialog").filter({ hasText: "Session Ended" });
    await expect(overlay).toBeVisible({ timeout: 4_000 });
    await page.waitForTimeout(1_100);
    expect(heartbeatRequests).toBe(2);
  });

  test("invalid Workspace Admin validation shows the session-ended recovery overlay", async ({ page }) => {
    await installSystemStatusMock(page.context());
    await mockUnauthenticatedSession(page);
    await page.route(/\/functions(?:\/v1)?\/admin-ops(?:\?.*)?$/, async (route) => {
      const body = (route.request().postDataJSON() as { action?: string }) ?? {};
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: body.action === "validate_session" ? { valid: false } : { ok: true },
        }),
      });
    });

    await seedWorkspaceAdminState(page, "device-invalid", "Test browser");
    await navigateApp(page, "/admin");

    const overlay = page.getByRole("alertdialog").filter({ hasText: "Session Ended" });
    await expect(overlay).toBeVisible();
    await expect(overlay.getByRole("button", { name: "Sign in again" })).toBeVisible();
  });

  test("revoked auth lineage cannot register a rotated device without reauth", async ({ browser }) => {
    const state = createState();
    const contextA = await browser.newContext();
    await installSystemStatusMock(contextA);
    await mockUnauthenticatedSession(contextA, { delayMs: 750 });
    await installAdminOpsMock(contextA, state);

    const pageA = await contextA.newPage();

    await seedWorkspaceAdminState(pageA, "device-a", "Mac");
    await waitForPublicAuthBootstrap(pageA);
    await navigateApp(pageA, "/admin");
    await expect(pageA).toHaveURL(/\/admin$/);

    const touchA = await callAdminOps<{ ok: boolean }>(pageA, "touch_session", {
      device_id: "device-a",
      device_label: "Mac",
    });
    expect(touchA.status).toBe(200);

    const listBefore = await callAdminOps<{ sessions: SessionRow[] }>(pageA, "list_sessions", {
      device_id: "device-a",
      device_label: "Mac",
    });
    expect(listBefore.status).toBe(200);
    const deviceASession = listBefore.body.data?.sessions.find((session) => session.device_id === "device-a");
    expect(deviceASession?.id).toBeTruthy();

    const revoke = await callAdminOps<{ revoked: boolean }>(pageA, "revoke_session", {
      session_id: deviceASession?.id,
      device_id: "device-a",
      device_label: "Mac",
    });
    expect(revoke.status).toBe(200);

    const touchRevoked = await callAdminOps(pageA, "touch_session", {
      device_id: "device-a",
      device_label: "Mac",
    });
    expect(touchRevoked.status).toBe(401);
    expect(touchRevoked.body.error).toBe("Session revoked");

    await pageA.evaluate(
      ({ deviceIdKey, deviceLabelKey }) => {
        localStorage.setItem(deviceIdKey, "device-a-rotated");
        localStorage.setItem(deviceLabelKey, "Mac");
      },
      { deviceIdKey: DEVICE_ID_KEY, deviceLabelKey: DEVICE_LABEL_KEY }
    );

    const touchRotated = await callAdminOps<{ ok: boolean }>(pageA, "touch_session", {
      device_id: "device-a-rotated",
      device_label: "Mac",
    });
    expect(touchRotated.status).toBe(401);
    expect(touchRotated.body.error).toBe("Session revoked");

    await contextA.close();
  });
});
