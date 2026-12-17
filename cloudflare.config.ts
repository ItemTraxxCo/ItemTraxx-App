import { defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "itemtraxx-code",
    compatibilityDate: "2026-06-11",
    compatibilityFlags: ["nodejs_compat"],
    observability: { enabled: true },
    assets: { notFoundHandling: "single-page-application" },
  }),
});
