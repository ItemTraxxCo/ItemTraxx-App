import { defineConfig, devices } from "@playwright/test";

const isCI = !!process.env.CI;
const port = Number(process.env.E2E_PORT || 4173);
const baseURL = `http://127.0.0.1:${port}`;
const e2eSupabaseUrl =
  process.env.VITE_SUPABASE_URL || "https://example.supabase.co";
const e2eSupabasePublishableKey =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  "sb_publishable_dummy_for_e2e_tests_only";
const e2eEdgeProxyUrl = process.env.VITE_EDGE_PROXY_URL || baseURL;
const chromeExecutablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  // GitHub-hosted ubuntu-24.04 runners for public repos have 4 vCPUs; E2E now
  // runs in its own CI job, so use them all. Local runs keep the old default.
  // E2E_WORKERS overrides both (for example to reproduce CI contention).
  workers: Number(process.env.E2E_WORKERS) || (isCI ? 4 : 2),
  // CI runs E2E as sharded matrix jobs; each shard writes a blob report and
  // the e2e-report job merges them into a single HTML report.
  reporter: isCI ? [["github"], ["blob"]] : [["list"]],
  use: {
    ...(chromeExecutablePath
      ? { launchOptions: { executablePath: chromeExecutablePath } }
      : { channel: "chrome" as const }),
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port}`,
    env: {
      ...process.env,
      VITE_E2E_TEST_UTILS: "true",
      VITE_SUPABASE_URL: e2eSupabaseUrl,
      VITE_SUPABASE_PUBLISHABLE_KEY: e2eSupabasePublishableKey,
      VITE_EDGE_PROXY_URL: e2eEdgeProxyUrl,
      VITE_TURNSTILE_SITE_KEY: "",
      VITE_ADMIN_IDLE_TIMEOUT_MINUTES: "0.02",
      VITE_E2E_SESSION_HEARTBEAT_INTERVAL_MS: "500",
    },
    url: baseURL,
    timeout: 120_000,
    reuseExistingServer: !isCI,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
