import type { BrowserContext, Page } from "@playwright/test";

export const readCookieConsentPreferences = (page: Page) =>
  page.evaluate(() => {
    const match = document.cookie.match(/(?:^|; )itemtraxx-cookie-consent=([^;]*)/);
    if (!match) return undefined;
    return JSON.parse(decodeURIComponent(match[1]))?.preferences;
  });

/**
 * Record a consent choice the way the app stores it (a cookie) before the app
 * boots, so the cookie banner never renders over the UI under test. Writing it
 * after load is racy: the banner can appear and intercept clicks.
 */
export const seedCookieConsent = (
  page: Page,
  baseURL: string | undefined,
  preferences: { analytics: boolean; diagnostics: boolean } = { analytics: true, diagnostics: true },
) =>
  page.context().addCookies([
    {
      name: "itemtraxx-cookie-consent",
      value: encodeURIComponent(
        JSON.stringify({ version: 2, preferences, updatedAt: new Date().toISOString() }),
      ),
      url: baseURL ?? "http://127.0.0.1:4173",
    },
  ]);

export const clearCookieConsentCookie = (page: Page) =>
  page.evaluate(() => {
    document.cookie = "itemtraxx-cookie-consent=; Max-Age=0; Path=/; SameSite=Lax";
  });

export const mockAcceptedTerms = async (target: Page | BrowserContext) => {
  await target.route(/\/functions(?:\/v1)?\/legal-acceptance(?:\?.*)?$/, route =>
    route.fulfill({ json: { data: { pending: [] } } }));
};

export const mockSystemStatus = async (page: Page) => {
  await mockAcceptedTerms(page);
  await page.route(/\/functions(?:\/v1)?\/system-status(?:\?.*)?$/, async (route) => {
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

export const mockManagerLayout = async (page: Page) => {
  await page.route(/\/functions(?:\/v1)?\/crypto-broker(?:\?.*)?$/, async (route) => {
    if (route.request().postDataJSON()?.action !== "layout_get") return route.fallback();
    await route.fulfill({ json: { data: {} } });
  });
};

export const mockBorrowerEncryptionMode = async (page: Page, encrypted = false) => {
  await page.route(/\/functions(?:\/v1)?\/crypto-broker(?:\?.*)?$/, async (route) => {
    const body = route.request().postDataJSON() as { action?: string };
    if (body.action !== 'mode') return await route.fallback();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { encrypted } }) });
  });
};

export const mockUnauthenticatedSession = async (
  target: Page | BrowserContext,
  options: { delayMs?: number } = {}
) => {
  await target.route("**/api/auth/get-session", async (route) => {
    if (options.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(null),
    });
  });
};

export const waitForPublicAuthBootstrap = async (page: Page) => {
  await page.waitForFunction(
    () => document.documentElement.dataset.itemtraxxPublicAuth === "settled"
  );
};

export const mockAdminOps = async (page: Page) => {
  await page.route(/\/functions(?:\/v1)?\/admin-ops(?:\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      await route.fulfill({
        status: 405,
        contentType: "application/json",
        body: JSON.stringify({ error: "Method not allowed" }),
      });
      return;
    }
    const body = request.postDataJSON() as
      | { action?: string }
      | undefined;
    const action = body?.action || "";

    if (action === "touch_session") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { ok: true } }),
      });
      return;
    }

    if (action === "validate_session") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { valid: true } }),
      });
      return;
    }

    if (action === "list_sessions") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { sessions: [] } }),
      });
      return;
    }

    if (action === "get_workspace_settings") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            checkout_due_hours: 48,
            feature_flags: {
              enable_notifications: true,
              enable_bulk_item_import: true,
              enable_bulk_borrower_tools: true,
              enable_status_tracking: true,
              enable_barcode_generator: true,
            },
          },
        }),
      });
      return;
    }

    if (action === "get_status_tracking") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            flagged_items: [],
            history: [],
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: {} }),
    });
  });
};

export const mockSuperDashboard = async (page: Page) => {
  await page.route(/\/functions(?:\/v1)?\/super-ops(?:\?.*)?$/, async route => {
    const {action}=route.request().postDataJSON();
    if (action==="get_control_center") return route.fulfill({json:{data:{jobs:[],approvals:[],alert_rules:[],runtime_config:{}}}});
    if (action==="list_support_requests") return route.fulfill({json:{data:{requests:[]}}});
    return route.fallback();
  });
  await page.route(/\/functions(?:\/v1)?\/super-dashboard(?:\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        data: {
          total_workspaces: 12,
          active_workspaces: 11,
          suspended_workspaces: 1,
          workspace_admins_count: 14,
          alert_events: [],
          pending_approvals: [],
          runtime_config: {},
          workspace_metrics: [],
          recent_actions: [],
          jobs: [],
        },
      }),
    });
  });
};

export const mockSuperWorkspaceMutate = async (page: Page) => {
  await page.route(/\/functions(?:\/v1)?\/super-workspace-mutate(?:\?.*)?$/, async (route) => {
    const body = (route.request().postDataJSON() as { action?: string }) ?? {};
    if (body.action === "list_workspaces") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          data: [
            {
              id: "tenant-1",
              name: "Demo Tenant",
              slug: "demo",
              access_code: "DEMO1",
              status: "active",
              created_at: new Date().toISOString(),
              primary_admin_email: "admin@demo.test",
            },
          ],
        }),
      });
      return;
    }
    if (body.action === "list_individual_accounts") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, data: [] }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, data: {} }),
    });
  });
};

export const mockSuperAdminMutate = async (page: Page) => {
  await page.route(/\/functions(?:\/v1)?\/super-admin-mutate(?:\?.*)?$/, async (route) => {
    const body = (route.request().postDataJSON() as { action?: string }) ?? {};
    if(body.action==="list_super_admins" || body.action==="list_tenant_accounts")return route.fulfill({json:{data:[]}});
    if (body.action === "list_workspace_admins") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          data: [
            {
              id: "admin-1",
              workspace_id: "tenant-1",
              auth_email: "admin@demo.test",
              role: "workspace_admin",
              is_active: true,
              created_at: new Date().toISOString(),
              workspace_name: "Demo Tenant",
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, data: {} }),
    });
  });
};

export const mockSuperItemMutate = async (page: Page) => {
  await page.route(/\/functions(?:\/v1)?\/super-item-mutate(?:\?.*)?$/, async (route) => {
    const body = (route.request().postDataJSON() as { action?: string }) ?? {};
    if (body.action === "list_metadata") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [
            {
              id: "item-1",
              workspace_id: "tenant-1",
              status: "available",
              created_at: new Date().toISOString(),
            },
          ],
          payload_mode: "metadata",
        }),
      });
      return;
    }
    if (body.action === "list") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [
            {
              id: "item-1",
              workspace_id: "tenant-1",
              name: "Camera A",
              barcode: "111",
              serial_number: "SN-111",
              status: "available",
              notes: null,
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: {} }),
    });
  });
};

export const mockSuperBorrowerMutate = async (page: Page) => {
  await page.route(/\/functions(?:\/v1)?\/super-borrower-mutate(?:\?.*)?$/, async (route) => {
    const body = (route.request().postDataJSON() as { action?: string }) ?? {};
    if (body.action === "list_metadata") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [
            {
              id: "borrower-1",
              workspace_id: "tenant-1",
              access_mode: "all",
              key_version: 1,
              created_at: new Date().toISOString(),
              deleted_at: null,
            },
          ],
          payload_mode: "metadata",
        }),
      });
      return;
    }
    if (body.action === "list") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [
            {
              id: "borrower-1",
              workspace_id: "tenant-1",
              username: "BlueFalcon12",
              borrower_id: "1234AB",
              created_at: new Date().toISOString(),
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: {} }),
    });
  });
};

export const mockSuperLogsQuery = async (page: Page) => {
  await page.route(/\/functions(?:\/v1)?\/super-logs-query(?:\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [
          {
            id: "log-1",
            workspace_id: "tenant-1",
            action_type: "checkout",
            action_time: new Date().toISOString(),
            checked_out_by: "borrower-1",
            performed_by: "admin-1",
            item: { id: "item-1", name: "Camera A", barcode: "111" },
            borrower: { id: "borrower-1", username: "BlueFalcon12", borrower_id: "1234AB" },
            tenant: { id: "tenant-1", name: "Demo Tenant" },
          },
        ],
        page: 1,
        page_size: 50,
        count: 1,
      }),
    });
  });
};

export const mockSuspendedWorkspaceAdminOps = async (page: Page) => {
  await page.route(/\/functions(?:\/v1)?\/admin-ops(?:\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      await route.fulfill({
        status: 405,
        contentType: "application/json",
        body: JSON.stringify({ error: "Method not allowed" }),
      });
      return;
    }
    const body = request.postDataJSON() as { action?: string } | undefined;
    if (body?.action === "update_workspace_settings" || body?.action === "bulk_import_items") {
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: "Tenant disabled" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: {} }),
    });
  });
};

export const setWorkspaceAdminSession = async (page: Page, workspaceId = "tenant-e2e") => {
  await page.waitForFunction(() => typeof window.__itemtraxxTest?.setWorkspaceAdminSession === "function");
  await waitForPublicAuthBootstrap(page);
  await page.evaluate((id) => {
    window.__itemtraxxTest?.setWorkspaceAdminSession(id);
  }, workspaceId);
};

export const setIndividualAccountSession = async (page: Page, workspaceId = "individual-e2e") => {
  await page.waitForFunction(() => typeof window.__itemtraxxTest?.setIndividualAccountSession === "function");
  await waitForPublicAuthBootstrap(page);
  await page.evaluate((id) => window.__itemtraxxTest?.setIndividualAccountSession(id), workspaceId);
};

export const setTenantAccountSession = async (page: Page, workspaceId = "tenant-e2e") => {
  await page.waitForFunction(() => typeof window.__itemtraxxTest?.setTenantAccountSession === "function");
  await waitForPublicAuthBootstrap(page);
  await page.evaluate((id) => window.__itemtraxxTest?.setTenantAccountSession(id), workspaceId);
};

export const setSuperAdminSession = async (page: Page, options: { verified?: boolean } = {}) => {
  await page.waitForFunction(() => typeof window.__itemtraxxTest?.setSuperAdminSession === "function");
  await waitForPublicAuthBootstrap(page);
  await page.evaluate((sessionOptions) => {
    window.__itemtraxxTest?.setSuperAdminSession(sessionOptions);
  }, options);
};

export const navigateApp = async (page: Page, path: string) => {
  await page.waitForFunction(() => typeof window.__itemtraxxTest?.navigate === "function");
  await page.evaluate(async (to) => {
    await window.__itemtraxxTest?.navigate(to);
  }, path);
};
