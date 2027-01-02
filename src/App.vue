<template>
  <div
    class="app-shell"
    :class="{
      'with-top-banners': hasTopBanners,
      'route-shell-auth': isFullBleedRoute,
      'route-shell-marketing': isMarketingFullBleedRoute,
      'route-shell-confirmation': isSubmitConfirmationRoute,
      'route-shell-unavailable': isUnavailableRoute,
      'route-shell-banner-bleed': isBannerBleedRoute,
    }"
    :style="appShellStyle"
  >
    <div v-if="isRouteNavigating" class="route-progress" aria-hidden="true"></div>
    <div
      v-if="showPageLoading"
      class="page-loading-overlay"
      role="status"
      aria-live="polite"
      aria-label="Loading page"
    >
      <div class="page-loading-mark" aria-hidden="true"></div>
      <div class="page-loading-copy">
        <strong>Loading...</strong>
        <span>Hold tight, we're preparing your tracking experience.</span>
      </div>
    </div>
    <AppTopBanners
      :maintenance-visible="showMaintenanceBanner"
      :maintenance-message="maintenanceMessage"
      :status-page-url="statusPageUrl"
      :broadcast="activeBroadcast"
      :broadcast-visible="showBroadcast"
      :incident="incidentBanner"
      :incident-visible="showIncidentBanner"
      :incident-title="incidentBannerTitle"
      :incident-sla-line="incidentSlaLine"
      @dismiss-broadcast="dismissBroadcast"
      @dismiss-incident="dismissIncidentBanner"
      @elements="setTopBannerElements"
    >
      <AppBlockingOverlays
        :kill-switch-visible="showKillSwitchOverlay"
        :kill-switch-message="killSwitchMessage"
        :brand-logo-url="brandLogoUrl"
        :theme="theme"
        :maintenance-visible="showMaintenanceOverlay"
        :maintenance-message="maintenanceMessage"
        :status-page-url="statusPageUrl"
        :version-visible="showVersionOverlay && !showMaintenanceOverlay && !showKillSwitchOverlay && !isUnavailableRoute"
        :current-version="appVersion"
        :latest-version="latestVersion"
        :session-visible="sessionTermination.visible && !showMaintenanceOverlay && !showKillSwitchOverlay && !isUnavailableRoute"
        :session-title="sessionTermination.title"
        :session-message="sessionTermination.message"
        @reload="reloadApp"
        @toggle-theme="toggleTheme"
        @sign-in-again="signInAgain"
      />
    </AppTopBanners>
    <template v-if="legalSession && !legalCleared">
      <LegalAcceptanceGate
        v-if="!showMaintenanceOverlay && !showKillSwitchOverlay && !showVersionOverlay && !sessionTermination.visible"
        :key="legalKey"
        :session="legalSession"
        :workspace-name="district.workspaceId === auth.sessionWorkspaceId ? district.workspaceName : null"
        @clear="legalCleared = true"
      />
    </template>
    <!-- A logout or revocation clears auth before the router leaves the page. -->
    <template v-else-if="!route.meta.requiresSession || !auth.isInitialized || auth.isAuthenticated">
      <AuthenticatedNavigation
        v-if="showTopMenu && !manager"
        :visible="showTopMenu"
        :show-notification-bell="showNotificationBell"
        :menu-open="menuOpen"
        :theme-label="themeLabel"
        :show-account-panel="showAccountPanel"
        :show-logout-user-action="showLogoutUserAction"
        @toggle-menu="toggleMenu"
        @toggle-theme="toggleTheme"
        @logout="logoutTenant"
        @close-menu="menuOpen = false"
      />
      <div v-if="route.path === '/checkout'" id="checkout-offline-notice"></div>
      <div v-if="!auth.isInitialized" class="page auth-loading-page">
        <div class="auth-loading-card">
          <h1>Loading ItemTraxx</h1>
          <p>Loading your session. Please wait...</p>
        </div>
      </div>
      <ManagerShell v-else-if="manager" :key="auth.workspaceContextId + ':' + auth.userId"
        :logo="brandLogoUrl" :notifications="showNotificationBell" :theme-label="themeLabel"
        @theme="toggleTheme" @logout="logoutTenant"><router-view /></ManagerShell>
      <!-- Avoid remounting a protected manager page outside its shell during revocation. -->
      <router-view v-else-if="!managerRoute" />
      <OfflineWorkflowStatus
        :defer-download-prompt="route.path === '/checkout' && (onboarding.visible.value || consent.showCookieConsentBanner.value)"
      />
      <OfflineWorkflowOverlays v-if="isWorkspaceScopedRoute" :enabled="true" />
      <OnboardingModal
        v-if="onboarding.visible.value"
        :visible="onboarding.visible.value"
        :variant="onboarding.variant.value"
        @close="onboarding.complete"
        @complete="onboarding.complete"
      />
      <CookieConsentBanner
        v-if="consent.showCookieConsentBanner.value && !showMaintenanceOverlay && !showKillSwitchOverlay && !isUnavailableRoute"
        @essential-only="consent.acceptEssentialOnly"
        @accept-all="consent.acceptAll"
        @save-preferences="consent.savePreferences"
      />
    </template>
    <AppToastOutlet v-if="!fatalErrorToast.visible" />
    <FatalErrorToast v-if="fatalErrorToast.visible" />
    <OfflineQueueToast :enabled="showOfflineQueueToast" :count="offlineQueue.count.value" :syncing-count="offlineQueue.syncingCount.value" :review-count="offlineQueue.reviewCount.value" :tooltip="offlineQueue.tooltip.value" />
    <ConsentAnalytics v-if="consent.showTelemetry.value" />
    <SpeedInsights v-if="consent.showTelemetry.value" />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, h, onMounted, onScopeDispose, ref, watch, watchEffect } from "vue";
import { useRoute, useRouter } from "vue-router";
import AppBlockingOverlays from "./components/app/AppBlockingOverlays.vue";
import AppTopBanners from "./components/app/AppTopBanners.vue";
import AppToastOutlet from "./components/AppToastOutlet.vue";
import { useAdminSessionLifecycle } from "./composables/useAdminSessionLifecycle";
import { useAppVersionStatus } from "./composables/useAppVersionStatus";
import { isUnavailableBypassHost } from "./utils/unavailableBypass";
import { useCookieConsentTelemetry } from "./composables/useCookieConsentTelemetry";
import { useIntercom } from "./composables/useIntercom";
import { useLogout } from "./composables/useLogout";
import { useOfflineQueueCount } from "./composables/useOfflineQueueCount";
import { useOnboarding } from "./composables/useOnboarding";
import { useSystemStatus } from "./composables/useSystemStatus";
import { useTheme } from "./composables/useTheme";
import { useTopBannerLayout } from "./composables/useTopBannerLayout";
import { buildWorkspaceAppUrl, lookupWorkspaceById, resolveWorkspaceHost } from "./services/workspaceService";
import type { LegalSession } from "./services/legalAcceptanceService";
import { getAuthState } from "./store/authState";
import { getWorkspaceState } from "./store/workspaceState";
import { getFatalErrorToastState } from "./store/fatalErrorToast";
import { getRouteLoadingState } from "./store/routeLoading";
import { getSessionTerminationState } from "./store/sessionTermination";
import { clearEdgeDowntimeState, edgeDowntimeState } from "./store/edgeDowntime";
import { STATUS_PAGE_URL } from "./utils/statusPageMessage";

const CookieConsentBanner = defineAsyncComponent(() => import("./components/CookieConsentBanner.vue"));
const LegalAcceptanceGate = defineAsyncComponent({
  loader: () => import("./components/app/LegalAcceptanceGate.vue"),
  timeout: 15000,
  errorComponent: () => h("div", { class: "auth-loading-page" }, [
    h("div", { class: "auth-loading-card" }, [
      h("p", { role: "alert" }, "Unable to load the agreement."),
      h("button", { onClick: reloadApp }, "Reload page"),
      h("button", { onClick: logoutTenant }, "Sign out"),
    ]),
  ]),
});
const OnboardingModal = defineAsyncComponent(() => import("./components/OnboardingModal.vue"));
const AuthenticatedNavigation = defineAsyncComponent(() => import("./components/app/AuthenticatedNavigation.vue"));
const OfflineWorkflowOverlays = defineAsyncComponent(() => import("./components/OfflineWorkflowOverlays.vue"));
const OfflineWorkflowStatus = defineAsyncComponent(() => import("./components/OfflineWorkflowStatus.vue"));
const ConsentAnalytics = defineAsyncComponent(() => import("./components/ConsentAnalytics.vue"));
const FatalErrorToast = defineAsyncComponent(async () => (await import("./components/FatalErrorToast.vue")).default);
const OfflineQueueToast = defineAsyncComponent(async () => (await import("./components/OfflineQueueToast.vue")).default);
const SpeedInsights = defineAsyncComponent(async () => (await import("@vercel/speed-insights/vue")).SpeedInsights);

const auth = getAuthState();
const district = getWorkspaceState();
const routeLoading = getRouteLoadingState();
const fatalErrorToast = getFatalErrorToastState();
const sessionTermination = getSessionTerminationState();
const { state: systemStatus } = useSystemStatus();
const router = useRouter();
const route = useRoute();
// Withhold protected pages, navigation, onboarding and offline controls until
// the server clears this sign-in. Public documents remain readable in a new tab.
const legalSession = computed<LegalSession | null>(() => {
  if (!route.meta.requiresSession || !auth.isInitialized || !auth.isAuthenticated ||
      (auth.role !== "workspace_admin" && auth.role !== "individual_account")) return null;
  return {
    expected_profile_id: auth.userId,
    expected_workspace_id: auth.sessionWorkspaceId,
    expected_role: auth.role,
  };
});
const legalKey = computed(() => JSON.stringify([legalSession.value, auth.signedInAt, auth.workspaceContextId]));
const legalCleared = ref(false);
watch(legalKey, () => { legalCleared.value = false; }, { flush: "sync" });
const ManagerShell = defineAsyncComponent(() => import("./components/manager/ManagerShell.vue"));
const managerRoute = computed(() =>
  route.meta.requiresRole === "workspace_admin" ||
  (route.path === "/account" && auth.role === "individual_account") ||
  String(route.name).startsWith("individual-account-")
);
const manager = computed(() => managerRoute.value && auth.isAuthenticated &&
  (auth.role === "workspace_admin" || auth.role === "individual_account"));
const menuOpen = ref(false);
const { theme, themeLabel, setTheme } = useTheme();
const appVersion = import.meta.env.VITE_GIT_COMMIT || "n/a";
const appBranch = (import.meta.env.VITE_GIT_BRANCH || "n/a").trim();
const isNonMainBuild = appBranch !== "" && appBranch !== "n/a" && appBranch !== "main";
const lightBrandLogoUrl = import.meta.env.VITE_BRAND_LOGO_LIGHT_URL as string | undefined;
const darkBrandLogoUrl = import.meta.env.VITE_BRAND_LOGO_DARK_URL as string | undefined;
type BroadcastPayload = { id: string; message: string; level: "info" | "warning" | "critical" };
type IncidentBanner = { id: string; message: string; level: "degraded" | "down"; checkedAt?: string };
const activeBroadcast = ref<BroadcastPayload | null>(null);
const incidentBanner = ref<IncidentBanner | null>(null);
const dismissedBroadcastId = ref(localStorage.getItem("itemtraxx-broadcast-dismissed") || "");
const dismissedIncidentId = ref(localStorage.getItem("itemtraxx-incident-dismissed") || "");
const maintenanceEnabled = ref(false);
const maintenanceMessage = ref("Maintenance is currently in progress. Please see the status page for more information.");
const killSwitchEnabled = ref(false);
const killSwitchMessage = ref("Unfortunately ItemTraxx is currently unavailable. We apologize for any inconvenience and are working to restore access as soon as possible. Please see the status page for more information.");
const statusPageUrl = computed(() => edgeDowntimeState.value?.statusPageUrl || STATUS_PAGE_URL);
const backendUnavailable = ref(false);
const showPageLoading = ref(false);
let pageLoadingTimer: number | null = null;

const isDevSubdomainHost = computed(() => {
  const hostname = window.location.hostname.toLowerCase();
  if (hostname === "dev.itemtraxx.com" || hostname.endsWith(".dev.itemtraxx.com")) return true;
  if (["localhost", "127.0.0.1", "0.0.0.0"].includes(hostname) || hostname.endsWith(".localhost")) return true;
  if (hostname.startsWith("192.168.") || hostname.startsWith("10.")) return true;
  const match172 = hostname.match(/^172\.(\d{1,3})\./);
  const secondOctet = Number(match172?.[1]);
  return !!match172 && Number.isFinite(secondOctet) && secondOctet >= 16 && secondOctet <= 31;
});
const isFullBleedRoute = computed(() => ["/login", "/super-auth", "/internal-auth", "/reset-password"].includes(route.path));
const isIndexRoute = computed(() => route.path === "/index" || route.path.startsWith("/index/"));
const isMarketingFullBleedRoute = computed(() => ["/", "/landing-new", "/itemscanner", "/demo"].includes(route.path) || isIndexRoute.value);
const isSubmitConfirmationRoute = computed(() => route.path === "/submitconfirmation");
const isBannerBleedRoute = computed(() => ["/legal", "/security", "/trust", "/compliance", "/faq", "/contact", "/privacy", "/cookies", "/accessibility", "/about", "/pricing", "/forgot-password", "/contact-sales", "/request-demo", "/contact-support", "/report-security-issue", "/getting-started"].includes(route.path) || route.path.startsWith("/legal/"));
const isDarkChromeRoute = computed(() => ["/", "/landing-new", "/pricing", "/itemscanner", "/demo"].includes(route.path) || isIndexRoute.value);
const isLandingRoute = computed(() => route.path === "/" || route.path === "/landing-new");
const isUnavailableRoute = computed(() => route.path === "/unavailable" || route.name === "public-unavailable");
const isSuperAdminShellRoute = computed(() => String(route.name || "").startsWith("super-admin-"));
const isKillSwitchAllowedRoute = computed(() => isUnavailableRoute.value);
const hiddenMenuRoutes = new Set(["public-demo", "public-home", "public-unavailable", "public-access-denied", "public-pricing", "public-about", "public-security", "public-report-security-issue", "public-index", "public-index-about", "public-index-article", "public-compliance", "public-privacy", "public-cookies", "public-contact", "public-trust", "public-faq", "public-accessibility", "public-getting-started", "public-itemscanner", "public-legal", "public-forgot-password", "public-reset-password", "public-request-demo", "public-contact-sales", "public-contact-support", "public-submit-confirmation"]);
const showTopMenu = computed(() => !hiddenMenuRoutes.has(String(route.name)) && !String(route.name || "").startsWith("super-admin-"));
const showLogoutUserAction = computed(() => auth.isAuthenticated && !Boolean(route.meta.public) && route.path !== "/login");
const isWorkspaceScopedRoute = computed(() =>
  auth.isAuthenticated &&
  !!auth.workspaceContextId &&
  ["/checkout", "/items", "/borrowers", "/settings", "/account", "/admin"].some(
    (prefix) => route.path === prefix || route.path.startsWith(`${prefix}/`),
  ),
);
const showOfflineQueueToast = computed(() =>
  isWorkspaceScopedRoute.value && !["/checkout", "/admin/return", "/account/return"].includes(route.path),
);
const shouldTrackAccountSession = computed(() => {
  if (!auth.isAuthenticated) return false;
  if (auth.role === "workspace_admin") {
    return route.path.startsWith("/admin") || route.path.startsWith("/settings/");
  }
  if (auth.role === "individual_account") return route.path === "/checkout" || route.path.startsWith("/account");
  if (auth.role === "tenant_account") return isWorkspaceScopedRoute.value;
  return false;
});
const showNotificationBell = computed(() =>
  auth.isAuthenticated &&
  auth.role === "workspace_admin" &&
  (route.path.startsWith("/admin") || route.path.startsWith("/settings/")),
);
const isUnavailableBypass = computed(() => isUnavailableBypassHost(window.location.hostname));

const showBroadcast = computed(() => !!activeBroadcast.value && dismissedBroadcastId.value !== activeBroadcast.value.id);
const showIncidentBanner = computed(() => auth.isAuthenticated && !!incidentBanner.value && dismissedIncidentId.value !== incidentBanner.value.id);
const showMaintenanceBanner = computed(() => maintenanceEnabled.value && !isUnavailableBypass.value && !isUnavailableRoute.value);
const showMaintenanceOverlay = computed(() => {
  if (isUnavailableBypass.value || !maintenanceEnabled.value) return false;
  const name = String(route.name || "");
  return !["public-unavailable", "public-access-denied", "not-found"].includes(name);
});
const showKillSwitchOverlay = computed(() => !isUnavailableBypass.value && !isKillSwitchAllowedRoute.value && killSwitchEnabled.value);
const hasTopBanners = computed(() => showMaintenanceBanner.value || showBroadcast.value || showIncidentBanner.value);
const incidentBannerTitle = computed(() => incidentBanner.value?.level === "down" ? "System Outage" : "System Degraded");
const incidentSlaLine = computed(() => {
  if (!incidentBanner.value) return "";
  const target = "SLA target: status update within 6 hours on status page.";
  if (!incidentBanner.value.checkedAt) return target;
  const checked = new Date(incidentBanner.value.checkedAt);
  return Number.isNaN(checked.getTime()) ? target : `${target} Last checked ${checked.toLocaleTimeString()}.`;
});

const consent = useCookieConsentTelemetry(auth);
useIntercom(auth);
const version = useAppVersionStatus({ appVersion, isDevHost: isDevSubdomainHost, isNonMainBuild });
const { isOutdated, latestVersion, forceUpdateOverlay } = version;
const showVersionOverlay = computed(() => forceUpdateOverlay.value || (!isDevSubdomainHost.value && !isNonMainBuild && isOutdated.value));
const offlineQueue = useOfflineQueueCount(isWorkspaceScopedRoute);
const onboarding = useOnboarding(auth, route);
const { appShellStyle, setElements: setTopBannerElements } = useTopBannerLayout();
const adminSession = useAdminSessionLifecycle({ auth, route, router, sessionTermination, shouldTrackAccountSession, closeMenu: () => { menuOpen.value = false; } });
const { signInAgain } = adminSession;
const isRouteNavigating = computed(() => routeLoading.isLoading);
const brandLogoUrl = computed(() => theme.value === "light" ? lightBrandLogoUrl || darkBrandLogoUrl || "" : darkBrandLogoUrl || lightBrandLogoUrl || "");

const updateBrowserChromeColor = () => {
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const appleStatus = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (!themeColor) return;
  let color = theme.value === "dark" ? "#0c1016" : "#f9f9f7";
  let appleStyle = theme.value === "dark" ? "black-translucent" : "default";
  if (isFullBleedRoute.value) color = theme.value === "dark" ? "#090c12" : "#f9f9f7";
  else if (isSubmitConfirmationRoute.value) color = theme.value === "dark" ? "#090c12" : "#eef5f8";
  else if (isUnavailableRoute.value) color = theme.value === "dark" ? "#101010" : "#f7f7f5";
  else if (isLandingRoute.value) { color = "#ffffff"; appleStyle = "default"; }
  else if (isDarkChromeRoute.value) { color = "#090d14"; appleStyle = "black-translucent"; }
  themeColor.setAttribute("content", color);
  appleStatus?.setAttribute("content", appleStyle);
};
const applyTheme = (next: "light" | "dark") => {
  setTheme(next);
  document.documentElement.setAttribute("data-theme", isLandingRoute.value ? "light" : next);
  updateBrowserChromeColor();
};
const toggleTheme = () => { applyTheme(theme.value === "dark" ? "light" : "dark"); menuOpen.value = false; };
const toggleMenu = () => { menuOpen.value = !menuOpen.value; };
const reloadApp = () => window.location.reload();
const showAccountPanel = computed(() => auth.role === "tenant_account" || auth.role === "individual_account");
const { logout } = useLogout();
const logoutTenant = async () => {
  if (await logout()) menuOpen.value = false;
};
const dismissBroadcast = () => {
  if (!activeBroadcast.value) return;
  dismissedBroadcastId.value = activeBroadcast.value.id;
  localStorage.setItem("itemtraxx-broadcast-dismissed", activeBroadcast.value.id);
};
const dismissIncidentBanner = () => {
  if (!incidentBanner.value) return;
  dismissedIncidentId.value = incidentBanner.value.id;
  localStorage.setItem("itemtraxx-incident-dismissed", incidentBanner.value.id);
};

const applySystemStatus = () => {
  if (!systemStatus.hasResult) { backendUnavailable.value = false; return; }
  const payload = systemStatus.payload;
  const statusName = typeof payload.status === "string" ? payload.status.toLowerCase() : "";
  killSwitchEnabled.value = payload.kill_switch?.enabled === true ||
    statusName === "major_outage" || statusName === "unavailable";
  if (killSwitchEnabled.value) {
    killSwitchMessage.value = typeof payload.kill_switch?.message === "string" && payload.kill_switch.message.trim()
      ? payload.kill_switch.message.trim()
      : typeof payload.incident_summary === "string" && payload.incident_summary.trim()
      ? payload.incident_summary.trim()
      : "Unfortunately ItemTraxx is currently unavailable. We apologize for any inconvenience and are working to restore access as soon as possible. Please see the status page for more information.";
  }
  const broadcast = payload.broadcast;
  activeBroadcast.value = broadcast?.enabled && typeof broadcast.message === "string" && broadcast.message.trim() ? {
    id: typeof broadcast.updated_at === "string" && broadcast.updated_at ? broadcast.updated_at : broadcast.message.trim(),
    message: broadcast.message.trim(),
    level: broadcast.level === "warning" || broadcast.level === "critical" ? broadcast.level : "info",
  } : null;
  if (payload.maintenance && typeof payload.maintenance === "object") {
    const enabled = payload.maintenance.enabled === true;
    const message = typeof payload.maintenance.message === "string" && payload.maintenance.message.trim()
      ? payload.maintenance.message.trim()
      : "Maintenance is currently in progress. Please see the status page for more information.";
    maintenanceEnabled.value = enabled;
    maintenanceMessage.value = message;
  } else if (statusName === "maintenance") {
    maintenanceEnabled.value = true;
    maintenanceMessage.value = typeof payload.incident_summary === "string" && payload.incident_summary.trim()
      ? payload.incident_summary.trim()
      : "Maintenance is currently in progress. Please see the status page for more information.";
  } else {
    maintenanceEnabled.value = false;
  }
  if (systemStatus.responseOk && !killSwitchEnabled.value && !maintenanceEnabled.value) {
    clearEdgeDowntimeState();
  }
  if (systemStatus.responseOk && payload.status === "operational") { incidentBanner.value = null; backendUnavailable.value = false; return; }
  const down = systemStatus.responseStatus >= 500 ||
    ["down", "major_outage", "unavailable"].includes(statusName);
  backendUnavailable.value = down && !maintenanceEnabled.value;
  incidentBanner.value = {
    id: payload.checked_at ? String(payload.checked_at) : `${payload.status}-${payload.incident_summary || (down ? "down" : "degraded")}`,
    message: typeof payload.incident_summary === "string" && payload.incident_summary ? payload.incident_summary : down ? "A system outage has been detected." : "A system incident or maintenance event is active.",
    level: down ? "down" : "degraded",
    checkedAt: payload.checked_at,
  };
};

watch(edgeDowntimeState, (downtime) => {
  if (!downtime) return;
  backendUnavailable.value = false;
  if (downtime.mode === "killswitch") {
    killSwitchEnabled.value = true;
    killSwitchMessage.value = downtime.message;
    maintenanceEnabled.value = false;
    return;
  }
  killSwitchEnabled.value = false;
  maintenanceEnabled.value = true;
  maintenanceMessage.value = downtime.message;
}, { immediate: true });

let publicHomeRedirectInFlight = false;
const maybeRedirectAuthenticatedPublicHome = async () => {
  if (publicHomeRedirectInFlight || !["/", "/landing-new", "/about"].includes(route.path) || (killSwitchEnabled.value && route.path === "/") || !auth.isInitialized || !auth.isAuthenticated) return;
  if (district.isWorkspaceHost && district.workspaceId && auth.workspaceContextId && auth.workspaceContextId !== district.workspaceId) return;
  let targetPath: string | null = null;
  if (auth.role === "super_admin") targetPath = auth.hasSecondaryAuth ? "/super-admin" : "/super-auth";
  else if (auth.role === "workspace_admin") targetPath = "/admin";
  else if (auth.role === "individual_account") targetPath = "/checkout";
  else if (auth.role === "tenant_account" && auth.workspaceContextId) targetPath = "/checkout";
  if (!targetPath) return;
  publicHomeRedirectInFlight = true;
  try {
    const currentHost = resolveWorkspaceHost(window.location.hostname);
    if (!currentHost.isWorkspaceHost && auth.role !== "super_admin" && auth.role !== "individual_account" && auth.workspaceContextId) {
      const districtSlug = (await lookupWorkspaceById(auth.workspaceContextId))?.slug?.trim().toLowerCase();
      if (districtSlug) window.location.replace(buildWorkspaceAppUrl(districtSlug, targetPath));
    }
  } finally { publicHomeRedirectInFlight = false; }
};

watchEffect(() => {
  document.documentElement.classList.toggle("demo-route-active", route.path === "/demo");
  document.documentElement.classList.toggle("auth-route-active", isFullBleedRoute.value);
  document.body.classList.toggle("auth-route-active", isFullBleedRoute.value);
  document.documentElement.classList.toggle("marketing-route-active", isDarkChromeRoute.value);
  document.body.classList.toggle("marketing-route-active", isDarkChromeRoute.value);
  document.documentElement.classList.toggle("landing-route-active", isLandingRoute.value);
  document.body.classList.toggle("landing-route-active", isLandingRoute.value);
  document.documentElement.classList.toggle("confirmation-route-active", isSubmitConfirmationRoute.value);
  document.body.classList.toggle("confirmation-route-active", isSubmitConfirmationRoute.value);
  document.documentElement.classList.toggle("unavailable-route-active", isUnavailableRoute.value);
  document.body.classList.toggle("unavailable-route-active", isUnavailableRoute.value);
  document.documentElement.classList.toggle("super-admin-route-active", isSuperAdminShellRoute.value);
  document.body.classList.toggle("super-admin-route-active", isSuperAdminShellRoute.value);
  updateBrowserChromeColor();
});
watch(() => [systemStatus.hasResult, systemStatus.responseOk, systemStatus.responseStatus, systemStatus.payload] as const, applySystemStatus, { immediate: true });
watch(() => routeLoading.isLoading, (loading) => {
  if (pageLoadingTimer) window.clearTimeout(pageLoadingTimer);
  pageLoadingTimer = null;
  if (!loading) { showPageLoading.value = false; return; }
  pageLoadingTimer = window.setTimeout(() => { showPageLoading.value = true; pageLoadingTimer = null; }, 350);
});
watch(() => [killSwitchEnabled.value, route.path] as const, ([enabled, path]) => {
  if (enabled && !isUnavailableBypass.value && path !== "/unavailable") void router.replace("/unavailable");
});
watch(() => [backendUnavailable.value, route.path] as const, ([unavailable, path]) => {
  if (unavailable && !isUnavailableBypass.value && path !== "/unavailable") void router.replace("/unavailable");
});
watch(() => [route.name, auth.isInitialized, auth.isAuthenticated, auth.role, auth.workspaceContextId, auth.hasSecondaryAuth, district.isWorkspaceHost, district.workspaceId] as const, () => void maybeRedirectAuthenticatedPublicHome());
watch(isLandingRoute, () => {
  document.documentElement.setAttribute("data-theme", isLandingRoute.value ? "light" : theme.value);
  updateBrowserChromeColor();
});
onMounted(() => {
  // theme.value is already initialized from storage by useTheme()'s module-level
  // singleton; re-apply it here only to run this component's own side effects
  // (the landing-route override and the browser-chrome-color meta tags).
  applyTheme(theme.value);
  void maybeRedirectAuthenticatedPublicHome();
});
onScopeDispose(() => { if (pageLoadingTimer) window.clearTimeout(pageLoadingTimer); });
</script>
