import { createRouter, createWebHistory } from "vue-router";
import type { RouteLocationNormalized, RouteRecordRaw } from "vue-router";
import { LEGAL_ROUTE_TITLES } from "../legal/routeTitles";
import { getAuthState, type AuthState } from "../store/authState";
import { getWorkspaceState } from "../store/workspaceState";
import { buildWorkspaceAppUrl, lookupWorkspaceById } from "../services/workspaceService";
import { sanitizeReturnTo } from "./returnTo";

const LEGAL_ROUTE_SEO_OVERRIDES: Partial<Record<string, { title: string; description: string }>> = {
  privacy: {
    title: "ItemTraxx Privacy Policy | Data Use & Choices",
    description: "Learn what personal information ItemTraxx collects, why it is used, who receives it, how long it is kept and your choices.",
  },
  cookies: {
    title: "ItemTraxx Cookie Notice | Browser Storage Choices",
    description: "Learn about essential cookies, optional analytics, browser storage and the choices available on ItemTraxx.",
  },
};

const isInternalHostRuntime = () =>
  typeof window !== "undefined" &&
  window.location.hostname === "internal.itemtraxx.com";

let authenticatedStylesPromise: Promise<unknown> | null = null;
const loadAuthenticatedStyles = () => {
  authenticatedStylesPromise ??= import("../styles/authenticated.css");
  return authenticatedStylesPromise;
};

const routes: RouteRecordRaw[] = [
  {
    path: "/",
    name: "public-home",
    component: () =>
      isInternalHostRuntime()
        ? import("../pages/internal/InternalOps.vue")
        : import("../pages/LandingPageNew.vue"),
    meta: { public: true, title: "ItemTraxx Inventory Tracking" },
  },
  {
    path: "/login",
    name: "public-login",
    component: () => import("../pages/Login.vue"),
    meta: {
      public: true,
      title: "ItemTraxx Login | Sign In to Your Workspace",
      description: "Sign in to your ItemTraxx inventory workspace with your configured email, single sign-on or passkey method.",
      syncOpenGraph: true,
    },
  },
  {
    path: "/access-denied",
    name: "public-access-denied",
    component: () => import("../pages/AccessDenied.vue"),
    meta: { public: true, title: "Access denied | ItemTraxx" },
  },
  {
    path: "/landing-new",
    name: "public-home-new",
    component: () => import("../pages/LandingPageNew.vue"),
    meta: { public: true, title: "ItemTraxx Inventory Tracking" },
  },
  {
    path: "/landing-new2",
    redirect: { name: "public-home-new" },
  },
  {
    path: "/reset-password",
    name: "public-reset-password",
    component: () => import("../pages/ResetPassword.vue"),
    meta: { public: true, title: "Reset Password | ItemTraxx" },
  },
  {
    path: "/accept-invitation",
    name: "public-accept-invitation",
    component: () => import("../pages/AcceptAccountInvitation.vue"),
    meta: { public: true, title: "Accept Workspace Invitation | ItemTraxx" },
  },
  {
    path: "/account/email-change",
    name: "public-account-email-change",
    component: () => import("../pages/AccountEmailChange.vue"),
    meta: { public: true, title: "Verify Email Change | ItemTraxx" },
  },
  {
    path: "/forgot-password",
    name: "public-forgot-password",
    component: () => import("../pages/ForgotPassword.vue"),
    meta: {
      public: true,
      title: "Reset Your ItemTraxx Password | Account Help",
      description: "Request a password reset link for your ItemTraxx account. Contact support if the message does not arrive.",
    },
  },
  {
    path: "/legal",
    name: "public-legal",
    component: () => import("../pages/Legal.vue"),
    meta: {
      public: true,
      title: "ItemTraxx Legal Center | Policies & Agreements",
      description: "Find ItemTraxx terms, privacy policy, data processing addendum, student privacy notice, subprocessors and cookie policy.",
      syncOpenGraph: true,
    },
  },
  // One route per legal document, all rendered from docs/legal/*.md.
  ...Object.entries(LEGAL_ROUTE_TITLES).map(([slug, title]) => {
    const seo = LEGAL_ROUTE_SEO_OVERRIDES[slug];
    return {
      path: `/legal/${slug}`,
      name: `public-legal-${slug}`,
      component: () => import("../pages/LegalDocumentPage.vue"),
      props: { docSlug: slug },
      meta: {
        public: true,
        title: seo?.title ?? `${title} | ItemTraxx`,
        ...(seo ? { description: seo.description, syncOpenGraph: true } : {}),
      },
    };
  }),
  // Legacy aliases permanently redirect to their canonical legal documents.
  { path: "/privacy", redirect: "/legal/privacy" },
  { path: "/cookies", redirect: "/legal/cookies" },
  { path: "/terms", redirect: "/legal/terms" },
  {
    path: "/pricing",
    name: "public-pricing",
    component: () => import("../pages/Pricing.vue"),
    meta: {
      public: true,
      title: "ItemTraxx Pricing for Schools & Organizations",
      description: "Compare ItemTraxx plan categories for schools, districts, organizations and individuals, then contact sales for fit.",
      syncOpenGraph: true,
    },
  },
  {
    path: "/contact-sales",
    name: "public-contact-sales",
    component: () => import("../pages/ContactSales.vue"),
    meta: { public: true, title: "Contact Sales | ItemTraxx" },
  },
  {
    path: "/demo",
    name: "public-demo",
    component: () => import("../pages/demo/Demo.vue"),
    meta: { public: true, title: "Interactive Demo | ItemTraxx" },
  },
  {
    path: "/request-demo",
    name: "public-request-demo",
    component: () => import("../pages/RequestDemoPage.vue"),
    meta: { public: true, title: "Request Demo | ItemTraxx" },
  },
  {
    path: "/contact-support",
    name: "public-contact-support",
    component: () => import("../pages/ContactSupport.vue"),
    meta: { public: true, title: "Contact Support | ItemTraxx" },
  },
  {
    path: "/privacy-request",
    name: "public-privacy-request",
    component: () => import("../pages/ContactSupport.vue"),
    meta: {
      public: true,
      title: "Submit a Privacy Request | ItemTraxx",
      description: "Use the ItemTraxx support form to submit a privacy or data rights request and receive follow-up by email.",
    },
  },
  {
    path: "/contact",
    name: "public-contact",
    component: () => import("../pages/ContactPage.vue"),
    meta: {
      public: true,
      title: "Contact ItemTraxx | Sales, Support & Demos",
      description: "Choose the right path for a product demo, pricing, account support, privacy question or security report.",
      syncOpenGraph: true,
    },
  },
  {
    path: "/submitconfirmation",
    name: "public-submit-confirmation",
    component: () => import("../pages/SubmitConfirmation.vue"),
    meta: { public: true, title: "Submission Received | ItemTraxx" },
  },
  {
    path: "/status/:pathMatch(.*)*",
    name: "public-status-redirect",
    component: { template: "<div></div>" },
    beforeEnter: () => {
      if (typeof window !== "undefined") {
        window.location.replace("https://status.itemtraxx.com/");
      }
      return false;
    },
    meta: { public: true, title: "Redirecting to ItemTraxx Statuspage | ItemTraxx" },
  },
  {
    path: "/unavailable",
    name: "public-unavailable",
    component: () => import("../pages/Unavailable.vue"),
    meta: { public: true, title: "ItemTraxx Unavailable | ItemTraxx" },
  },
  {
    path: "/about",
    name: "public-about",
    component: () => import("../pages/About.vue"),
    meta: {
      public: true,
      title: "About ItemTraxx | Inventory Checkout for Teams",
      description: "See how ItemTraxx helps schools and organizations track shared equipment, checkouts, returns, borrowers and item history.",
      syncOpenGraph: true,
    },
  },
  {
    path: "/security",
    name: "public-security",
    component: () => import("../pages/SecurityPage.vue"),
    meta: { public: true, title: "Security | ItemTraxx" },
  },
  {
    path: "/report-security-issue",
    name: "public-report-security-issue",
    component: () => import("../pages/ReportSecurityIssuePage.vue"),
    meta: { public: true, title: "Report Security Issue | ItemTraxx" },
  },
  {
    path: "/changelog",
    name: "public-changelog-redirect",
    redirect: "/index/changelog",
  },
  {
    path: "/index",
    name: "public-index",
    component: () => import("../pages/IndexPage.vue"),
    meta: { public: true, title: "All | ItemTraxx Index" },
  },
  {
    path: "/index/about",
    name: "public-index-about",
    component: () => import("../pages/IndexAboutPage.vue"),
    meta: { public: true, title: "About the Index | ItemTraxx" },
  },
  {
    path: "/index/:articleSlug",
    name: "public-index-article",
    component: () => import("../pages/IndexArticlePage.vue"),
    meta: { public: true, title: "ItemTraxx Index" },
  },
  {
    path: "/trust",
    name: "public-trust",
    component: () => import("../pages/TrustPage.vue"),
    meta: { public: true, title: "Trust | ItemTraxx" },
  },
  {
    path: "/compliance",
    name: "public-compliance",
    component: () => import("../pages/CompliancePage.vue"),
    meta: { public: true, title: "Compliance | ItemTraxx" },
  },
  {
    path: "/faq",
    name: "public-faq",
    component: () => import("../pages/FaqPage.vue"),
    meta: {
      public: true,
      title: "ItemTraxx FAQ: Inventory Checkout & Returns",
      description: "Find answers about ItemTraxx setup, shared inventory, checkout and returns, access, support and plans.",
      syncOpenGraph: true,
    },
  },
  {
    path: "/getting-started",
    name: "public-getting-started",
    component: () => import("../pages/GettingStartedPage.vue"),
    meta: {
      public: true,
      title: "Getting Started with ItemTraxx Inventory Tracking",
      description: "Set up account access, choose your workspace, and follow a first item checkout and return with ItemTraxx.",
      syncOpenGraph: true,
    },
  },
  {
    path: "/itemscanner",
    name: "public-itemscanner",
    component: () => import("../pages/ItemScannerPage.vue"),
    meta: { public: true, title: "Item Scanner Lab | ItemTraxx" },
  },
  {
    path: "/accessibility",
    name: "public-accessibility",
    component: () => import("../pages/AccessibilityPage.vue"),
    meta: {
      public: true,
      title: "ItemTraxx Accessibility | Guidance & Feedback",
      description: "Read ItemTraxx accessibility guidance and report a barrier with the affected page, device, browser and steps.",
      syncOpenGraph: true,
    },
  },
  {
    path: "/checkout",
    name: "workspace-checkout",
    component: () => import("../pages/workspace/Checkout.vue"),
    meta: { requiresSession: true, requiresWorkspace: true, requiresRole: ["tenant_account", "individual_account"], title: "Checkout | ItemTraxx" },
  },
  {
    path: "/admin/login",
    redirect: (to) => ({ name: "public-login", query: to.query }),
  },
  {
    path: "/admin",
    name: "workspace-admin-home",
    component: () => import("../pages/workspace/admin/AdminHome.vue"),
    meta: {
      requiresSession: true,
      requiresWorkspace: true,
      requiresRole: "workspace_admin",
      requiresWorkspaceMatch: true,
    
      title: "Admin | ItemTraxx",
    },
  },
  { path: "/items", name: "workspace-items", component: () => import("../pages/workspace/Items.vue"), meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "tenant_account", title: "Items | ItemTraxx" } },
  { path: "/borrowers", name: "workspace-borrowers", component: () => import("../pages/workspace/Borrowers.vue"), meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "tenant_account", title: "Borrowers | ItemTraxx" } },
  { path: "/settings", name: "workspace-settings", component: () => import("../pages/workspace/Settings.vue"), meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "tenant_account", title: "Settings | ItemTraxx" } },
  { path: "/account/security", name: "account-security", component: () => import("../pages/AccountSecurity.vue"), meta: { requiresSession: true, title: "Account Security | ItemTraxx" } },
  { path: "/login/two-factor", name: "two-factor-challenge", component: () => import("../pages/TwoFactorChallenge.vue"), meta: { public: true, title: "Two-factor verification | ItemTraxx" } },
  { path: "/account", name: "workspace-account", component: () => import("../pages/workspace/AccountHome.vue"), meta: { requiresSession: true, requiresWorkspace: true, requiresRole: ["tenant_account", "individual_account"], requiresWorkspaceMatch: true, title: "My Account | ItemTraxx" } },
  {
    path: "/admin/students",
    redirect: "/admin/borrowers",
  },
  {
    path: "/admin/borrowers",
    name: "workspace-admin-borrowers",
    component: () => import("../pages/workspace/admin/Borrowers.vue"),
    meta: {
      requiresSession: true,
      requiresWorkspace: true,
      requiresRole: "workspace_admin",
      requiresWorkspaceMatch: true,
    
      title: "Borrower Management | ItemTraxx",
    },
  },
  {
    path: "/admin/gear",
    redirect: "/admin/items",
  },
  {
    path: "/admin/items",
    name: "workspace-admin-items",
    component: () => import("../pages/workspace/admin/Items.vue"),
    meta: {
      requiresSession: true,
      requiresWorkspace: true,
      requiresRole: "workspace_admin",
      requiresWorkspaceMatch: true,
    
      title: "Admin Item | ItemTraxx",
    },
  },
  {
    path: "/admin/logs",
    name: "workspace-admin-logs",
    component: () => import("../pages/workspace/admin/Logs.vue"),
    meta: {
      requiresSession: true,
      requiresWorkspace: true,
      requiresRole: "workspace_admin",
      requiresWorkspaceMatch: true,
    
      title: "Admin Logs | ItemTraxx",
    },
  },
  {
    path: "/admin/return",
    name: "workspace-admin-return",
    component: () => import("../pages/workspace/admin/QuickReturn.vue"),
    meta: {
      requiresSession: true,
      requiresWorkspace: true,
      requiresRole: "workspace_admin",
      requiresWorkspaceMatch: true,
    
      title: "Quick Return | ItemTraxx",
    },
  },
  {
    path: "/admin/item-status",
    name: "workspace-admin-item-status",
    component: () => import("../pages/workspace/admin/ItemStatusTracking.vue"),
    meta: {
      requiresSession: true,
      requiresWorkspace: true,
      requiresRole: "workspace_admin",
      requiresWorkspaceMatch: true,
    
      title: "Item Status | ItemTraxx",
    },
  },
  {
    path: "/admin/barcodes",
    name: "workspace-admin-barcodes",
    component: () => import("../pages/workspace/admin/BarcodeGenerator.vue"),
    meta: {
      requiresSession: true,
      requiresWorkspace: true,
      requiresRole: "workspace_admin",
      requiresWorkspaceMatch: true,
    
      title: "Barcode Generator | ItemTraxx",
    },
  },
  {
    path: "/settings/account",
    name: "workspace-admin-account-settings",
    component: () => import("../pages/workspace/admin/AccountSettings.vue"),
    meta: {
      requiresSession: true,
      requiresWorkspace: true,
      requiresRole: "workspace_admin",
      requiresWorkspaceMatch: true,
      title: "Account Settings | ItemTraxx",
    },
  },
  {
    path: "/settings/organization",
    name: "workspace-organization-settings",
    component: () => import("../pages/workspace/admin/OrganizationSettings.vue"),
    meta: {
      requiresSession: true,
      requiresWorkspace: true,
      requiresRole: "workspace_admin",
      requiresWorkspaceMatch: true,
      title: "Workspace Settings | ItemTraxx",
    },
  },
  {
    path: "/admin/settings",
    redirect: "/settings/organization",
  },
  {
    path: "/admin/settings/sso",
    name: "workspace-admin-sso",
    component: () => import("../pages/EnterpriseSsoSettings.vue"),
    meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "workspace_admin", requiresWorkspaceMatch: true, title: "Enterprise SSO | ItemTraxx" },
  },
  { path: "/admin/admins", redirect: "/admin/accounts" },
  { path: "/admin/accounts", name: "workspace-admin-accounts", component: () => import("../pages/workspace/admin/Accounts.vue"), meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "workspace_admin", requiresWorkspaceMatch: true, title: "Workspace Accounts | ItemTraxx" } },
  {
    path: "/admin/item-import",
    name: "workspace-admin-item-import",
    component: () => import("../pages/workspace/admin/ItemImport.vue"),
    meta: {
      requiresSession: true,
      requiresWorkspace: true,
      requiresRole: "workspace_admin",
      requiresWorkspaceMatch: true,
    
      title: "Item Import | ItemTraxx",
    },
  },
  {
    path: "/account/checkout",
    redirect: "/checkout",
  },
  {
    path: "/account/items",
    name: "individual-account-items",
    component: () => import("../pages/workspace/admin/Items.vue"),
    meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "individual_account", requiresWorkspaceMatch: true, title: "My Items | ItemTraxx" },
  },
  {
    path: "/account/borrowers",
    name: "individual-account-borrowers",
    component: () => import("../pages/workspace/admin/Borrowers.vue"),
    meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "individual_account", requiresWorkspaceMatch: true, title: "My Borrowers | ItemTraxx" },
  },
  {
    path: "/account/logs",
    name: "individual-account-logs",
    component: () => import("../pages/workspace/admin/Logs.vue"),
    meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "individual_account", requiresWorkspaceMatch: true, title: "Activity | ItemTraxx" },
  },
  {
    path: "/account/return",
    name: "individual-account-return",
    component: () => import("../pages/workspace/admin/QuickReturn.vue"),
    meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "individual_account", requiresWorkspaceMatch: true, title: "Quick Return | ItemTraxx" },
  },
  {
    path: "/account/item-status",
    name: "individual-account-item-status",
    component: () => import("../pages/workspace/admin/ItemStatusTracking.vue"),
    meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "individual_account", requiresWorkspaceMatch: true, title: "Item Status | ItemTraxx" },
  },
  {
    path: "/account/barcodes",
    name: "individual-account-barcodes",
    component: () => import("../pages/workspace/admin/BarcodeGenerator.vue"),
    meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "individual_account", requiresWorkspaceMatch: true, title: "Barcode Generator | ItemTraxx" },
  },
  {
    path: "/account/settings",
    name: "individual-account-settings",
    component: () => import("../pages/workspace/admin/Settings.vue"),
    meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "individual_account", requiresWorkspaceMatch: true, title: "Personal Settings | ItemTraxx" },
  },
  {
    path: "/account/item-import",
    name: "individual-account-item-import",
    component: () => import("../pages/workspace/admin/ItemImport.vue"),
    meta: { requiresSession: true, requiresWorkspace: true, requiresRole: "individual_account", requiresWorkspaceMatch: true, title: "Item Import | ItemTraxx" },
  },
  {
    path: "/personal/:pathMatch(.*)*",
    redirect: (to) => {
      const suffix = Array.isArray(to.params.pathMatch)
        ? to.params.pathMatch.join("/")
        : String(to.params.pathMatch || "");
      return suffix === "checkout" ? "/checkout" : suffix ? `/account/${suffix}` : "/account";
    },
  },

  {
    path: "/super-auth",
    name: "super-auth",
    component: () => import("../pages/super/SuperAuth.vue"),
    meta: { public: true, title: "Super Admin Login | ItemTraxx" },
  },
  {
    path: "/auth",
    name: "internal-auth",
    alias: ["/internal/auth"],
    component: () => import("../pages/internal/InternalAuth.vue"),
    meta: { public: true, title: "Internal Login | ItemTraxx" },
  },
  {
    path: "/internal",
    name: "internal-ops",
    component: () => import("../pages/internal/InternalOps.vue"),
    meta: {
      requiresSession: true,
      requiresRole: "super_admin",
      requiresSuperAuth: true,
    
      title: "Internal Ops | ItemTraxx",
    },
  },
  {
    path: "/super-admin",
    component: () => import("../components/superadmin/SuperAdminLayout.vue"),
    children: [
      {
        path: "",
        name: "super-admin-home",
        component: () => import("../pages/super/SuperAdminHome.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,

          title: "Super Admin | ItemTraxx",
        },
      },
      {
        path: "review",
        name: "super-admin-review",
        component: () => import("../pages/super/SuperAdminHome.vue"),
        meta: { requiresSession: true, requiresRole: "super_admin", requiresSuperAuth: true, title: "Review inbox | ItemTraxx" },
      },
      {
        path: "control",
        name: "super-admin-control",
        component: () => import("../pages/super/SuperAdminHome.vue"),
        meta: { requiresSession: true, requiresRole: "super_admin", requiresSuperAuth: true, title: "Control center | ItemTraxx" },
      },
      {
        path: "ops",
        name: "super-admin-ops",
        component: () => import("../pages/internal/InternalOps.vue"),
        meta: { requiresSession: true, requiresRole: "super_admin", requiresSuperAuth: true, title: "Internal Ops | ItemTraxx" },
      },
      {
        path: "settings",
        name: "super-admin-settings",
        component: () => import("../pages/super/Settings.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,
          title: "Super Admin Settings | ItemTraxx",
        },
      },
      {
        path: "settings/sso",
        name: "super-admin-sso",
        component: () => import("../pages/EnterpriseSsoSettings.vue"),
        meta: { requiresSession: true, requiresRole: "super_admin", requiresSuperAuth: true, title: "Enterprise SSO | ItemTraxx" },
      },
      {
        path: "workspaces",
        name: "super-admin-workspaces",
        component: () => import("../pages/super/Workspaces.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,

          title: "Super Admin Workspaces | ItemTraxx",
        },
      },
      {
        path: "individual-accounts",
        name: "super-admin-individual-accounts",
        component: () => import("../pages/super/IndividualAccounts.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,
          title: "Super Admin Individual Accounts | ItemTraxx",
        },
      },
      {
        path: "admins",
        name: "super-admin-admins",
        component: () => import("../pages/super/Admins.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,

          title: "Super Admin Admins | ItemTraxx",
        },
      },
      {
        path: "tenant-accounts",
        name: "super-admin-tenant-accounts",
        component: () => import("../pages/super/TenantAccounts.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,
          title: "Tenant Accounts | ItemTraxx",
        },
      },
      {
        path: "super-admins",
        name: "super-admin-super-admins",
        component: () => import("../pages/super/SuperAdmins.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,
          title: "Super Admins | ItemTraxx",
        },
      },
      {
        path: "gear",
        redirect: { name: "super-admin-items" },
      },
      {
        path: "items",
        name: "super-admin-items",
        component: () => import("../pages/super/SuperItems.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,

          title: "Super Admin Item | ItemTraxx",
        },
      },
      {
        path: "borrowers",
        name: "super-admin-borrowers",
        component: () => import("../pages/super/SuperBorrowers.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,

          title: "Super Admin Borrowers | ItemTraxx",
        },
      },
      {
        path: "students",
        redirect: { name: "super-admin-borrowers" },
      },
      {
        path: "logs",
        name: "super-admin-logs",
        component: () => import("../pages/super/SuperLogs.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,

          title: "Super Admin Logs | ItemTraxx",
        },
      },
      {
        path: "broadcasts",
        name: "super-admin-broadcasts",
        component: () => import("../pages/super/Broadcasts.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,

          title: "Broadcasts | ItemTraxx",
        },
      },
      {
        path: "sales-leads",
        name: "super-admin-sales-leads",
        component: () => import("../pages/super/SalesLeads.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,

          title: "Sales Leads | ItemTraxx",
        },
      },
      {
        path: "customers",
        name: "super-admin-customers",
        component: () => import("../pages/super/Customers.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,

          title: "Customers | ItemTraxx",
        },
      },
      {
        path: "support-requests",
        name: "super-admin-support-requests",
        component: () => import("../pages/super/SupportRequests.vue"),
        meta: {
          requiresSession: true,
          requiresRole: "super_admin",
          requiresSuperAuth: true,
          title: "Support Requests | ItemTraxx",
        },
      },
    ],
  },
  {
    path: "/:pathMatch(.*)*",
    name: "not-found",
    component: () => import("../pages/NotFound.vue"),
    meta: { public: true, title: "Not Found | ItemTraxx" },
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, _from, savedPosition) {
    if (savedPosition) {
      return savedPosition;
    }
    if (to.hash) {
      return {
        el: to.hash,
        top: 88,
        behavior: "smooth",
      };
    }
    return { top: 0, left: 0 };
  },
});

const notFoundFor = (path: string) => ({
  name: "not-found",
  params: {
    pathMatch: path.replace(/^\/+/, "").split("/").filter(Boolean),
  },
});

const loginFor = (to: RouteLocationNormalized) => {
  const redirect = sanitizeReturnTo(to.fullPath);
  return redirect
    ? { name: "public-login", query: { redirect } }
    : { name: "public-login" };
};

const accessDeniedRoute = () => ({ name: "public-access-denied" });

const accessDeniedFor = (to: RouteLocationNormalized) => {
  const redirect = sanitizeReturnTo(to.fullPath);
  return redirect
    ? { name: "public-access-denied", query: { redirect } }
    : accessDeniedRoute();
};

type AppRouteMeta = {
  public?: boolean;
  requiresSession?: boolean;
  requiresWorkspace?: boolean;
  requiresRole?: string | string[];
  requiresWorkspaceMatch?: boolean;
  requiresSuperAuth?: boolean;
  title?: string;
};

const resolveInternalHostRoute = async (
  to: RouteLocationNormalized,
  auth: AuthState,
  isInternalHost: boolean,
) => {
  if (!isInternalHost || to.name !== "public-home") return undefined;
  if (!auth.isInitialized) return false;
  if (!auth.isAuthenticated || auth.role !== "super_admin") {
    return { name: "internal-auth" };
  }
  if (!auth.hasSecondaryAuth) {
    return { name: "internal-auth" };
  }
  await loadAuthenticatedStyles();
  return true;
};

const resolveWorkspaceMismatchRoute = async (
  to: RouteLocationNormalized,
  workspace: ReturnType<typeof getWorkspaceState>,
  auth: AuthState,
) => {
  if (
    !workspace.isWorkspaceHost || !workspace.workspaceId || !auth.isInitialized ||
    !auth.isAuthenticated || !auth.workspaceContextId ||
    auth.workspaceContextId === workspace.workspaceId
  ) {
    return undefined;
  }

  const meta = to.meta as AppRouteMeta;
  if (meta.public && to.name !== "public-home") return undefined;
  if (to.name !== "public-home") return accessDeniedFor(to);

  if (auth.role === "individual_account") {
    window.location.replace("https://itemtraxx.com/checkout");
    return false;
  }

  const ownWorkspace = await lookupWorkspaceById(auth.workspaceContextId);
  if (ownWorkspace?.slug) {
    const destination = auth.role === "workspace_admin" ? "/admin" : "/checkout";
    window.location.replace(buildWorkspaceAppUrl(ownWorkspace.slug, destination));
    return false;
  }
  return { name: "public-login", query: { reason: "workspace-mismatch" } };
};

const resolveWorkspaceHostRoute = (
  to: RouteLocationNormalized,
  meta: AppRouteMeta,
  workspace: ReturnType<typeof getWorkspaceState>,
  auth: AuthState,
) => {
  if (
    !workspace.isWorkspaceHost ||
    to.name === "not-found" ||
    to.name === "public-access-denied"
  ) return undefined;
  if (!workspace.workspaceId) return notFoundFor(to.path);
  if (!auth.isInitialized) return false;
  if (!meta.public && !auth.isAuthenticated) {
    return loginFor(to);
  }
  if (!meta.public && auth.workspaceContextId !== workspace.workspaceId) {
    return accessDeniedFor(to);
  }
  return undefined;
};

const resolveProtectedRoute = (
  to: RouteLocationNormalized,
  meta: AppRouteMeta,
  workspace: ReturnType<typeof getWorkspaceState>,
  auth: AuthState,
) => {
  if (meta.public) return true;
  if (!auth.isInitialized) return true;
  if (meta.requiresSession && !auth.isAuthenticated) return loginFor(to);
  if (meta.requiresWorkspace && !auth.workspaceContextId) {
    return auth.isAuthenticated ? accessDeniedFor(to) : loginFor(to);
  }
  if (workspace.isWorkspaceHost && meta.requiresSession && !workspace.workspaceId) {
    return notFoundFor(to.path);
  }
  const requiredRoles = Array.isArray(meta.requiresRole)
    ? meta.requiresRole
    : meta.requiresRole
    ? [meta.requiresRole]
    : [];
  if (requiredRoles.length && (!auth.role || !requiredRoles.includes(auth.role))) return accessDeniedFor(to);
  if (
    meta.requiresWorkspaceMatch &&
    auth.sessionWorkspaceId &&
    auth.workspaceContextId &&
    auth.sessionWorkspaceId !== auth.workspaceContextId
  ) {
    return accessDeniedFor(to);
  }
  if (
    workspace.isWorkspaceHost &&
    workspace.workspaceId &&
    auth.isAuthenticated &&
    auth.workspaceContextId !== workspace.workspaceId
  ) {
    return accessDeniedFor(to);
  }
  if (meta.requiresSuperAuth && !auth.hasSecondaryAuth) {
    return to.path.startsWith("/internal")
      ? { name: "internal-auth" }
      : { name: "super-auth" };
  }
  return undefined;
};

router.beforeEach(async (to) => {
  const meta = to.meta as AppRouteMeta;
  const auth = getAuthState();
  const workspace = getWorkspaceState();

  const internalRoute = await resolveInternalHostRoute(to, auth, isInternalHostRuntime());
  if (internalRoute !== undefined) return internalRoute;

  const mismatchRoute = await resolveWorkspaceMismatchRoute(to, workspace, auth);
  if (mismatchRoute !== undefined) return mismatchRoute;

  const workspaceRoute = resolveWorkspaceHostRoute(to, meta, workspace, auth);
  if (workspaceRoute !== undefined) return workspaceRoute;

  if (to.name === "public-home" && auth.isInitialized && auth.isAuthenticated) {
    const { resolveAuthenticatedHomeRoute } = await import("./authenticatedHomeRoute");
    const homeRoute = resolveAuthenticatedHomeRoute(to, auth);
    if (homeRoute !== undefined) return homeRoute;
  }

  const protectedRoute = resolveProtectedRoute(to, meta, workspace, auth);
  if (protectedRoute !== undefined) return protectedRoute;

  if (meta.requiresSession) await loadAuthenticatedStyles();
  return true;
});

router.afterEach((to) => {
  const title = typeof to.meta.title === "string" ? to.meta.title : "ItemTraxx";
  if (typeof document !== "undefined") {
    document.title = title;
    const description = typeof to.meta.description === "string" ? to.meta.description : undefined;
    if (description) {
      document.querySelector<HTMLMetaElement>('meta[name="description"]')?.setAttribute("content", description);
      if (to.meta.syncOpenGraph === true) {
        document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.setAttribute("content", title);
        document.querySelector<HTMLMetaElement>('meta[property="og:description"]')?.setAttribute("content", description);
      }
    }
  }
});

export default router;
