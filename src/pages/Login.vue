<template>
  <div class="login-page-shell" :class="themeClass">
    <div class="login-split-panel">
      <section class="login-story-panel">
        <header class="story-header">
          <img
            v-if="brandLogoUrl"
            class="story-brand-logo"
            :src="brandLogoUrl"
            alt="ItemTraxx Co"
          />
          <RouterLink class="story-back-link" to="/">Back</RouterLink>
        </header>

        <div class="story-copy-wrap">
          <transition name="story-fade" mode="out-in">
            <article :key="activeStoryIndex" class="story-copy-card">
              <p class="story-kicker">{{ storySlides[activeStoryIndex].kicker }}</p>
              <h2>{{ storySlides[activeStoryIndex].title }}</h2>
              <p class="story-body">{{ storySlides[activeStoryIndex].body }}</p>
            </article>
          </transition>
        </div>

        <div class="story-indicators" aria-label="Login highlights">
          <span
            v-for="(_, index) in storySlides"
            :key="index"
            class="story-indicator"
            :class="{ active: index === activeStoryIndex }"
          ></span>
        </div>
      </section>

      <section class="login-form-panel">
        <div class="login-form-wrap">
          <img
            v-if="brandLogoUrl"
            class="compact-brand-logo"
            :src="brandLogoUrl"
            alt="ItemTraxx Co"
          />
          <RouterLink class="story-back-link compact-back-link" to="/">Back</RouterLink>
          <div class="login-copy-stage" aria-live="polite">
            <h1>
              <span>Sign in </span><span class="login-sso-suffix" :aria-hidden="!isSsoMode">
                <span class="login-sso-suffix-reserve" aria-hidden="true"> with SSO</span>
                <Transition name="login-copy">
                  <span v-if="isSsoMode" class="login-sso-suffix-text"> with SSO</span>
                </Transition>
              </span>
            </h1>
            <div class="login-helper-stage">
              <Transition name="login-copy">
                <p :key="isSsoMode ? 'sso' : 'password'" class="login-panel-copy">
                  {{
                    isSsoMode
                      ? "Enter your email to continue with your workspace's single sign-on."
                      : "Use your email and password to sign in."
                  }}
                </p>
              </Transition>
            </div>
          </div>

          <form
            class="form login-form"
            @submit.prevent="isSsoMode ? handleSsoLogin() : handleLogin()"
          >
            <label class="login-email-field">
              <span>Email</span>
              <input
                v-model="email"
                type="email"
                placeholder=""
                autocomplete="email"
                autocapitalize="off"
                autocorrect="off"
                spellcheck="false"
              />
            </label>

            <div class="credential-field-stage">
              <Transition name="login-copy">
                <label v-if="!isSsoMode" key="password-field" class="password-field">
                  <span>Password</span>
                  <span class="password-input-wrap">
                    <input
                      v-model="password"
                      :type="showPassword ? 'text' : 'password'"
                      placeholder=""
                    />
                    <button
                      type="button"
                      class="password-visibility-toggle"
                      :aria-label="showPassword ? 'Hide password' : 'Show password'"
                      :aria-pressed="showPassword"
                      @click="showPassword = !showPassword"
                    >
                      <svg v-if="showPassword" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M3 3l18 18" />
                        <path d="M10.58 10.58a2 2 0 102.84 2.84" />
                        <path d="M9.88 5.09A10.94 10.94 0 0112 4c5 0 9.27 3.11 11 8-0.69 1.94-1.91 3.61-3.5 4.85" />
                        <path d="M6.61 6.61C4.62 7.9 3.06 9.76 2 12c1.73 4.89 6 8 10 8a9.88 9.88 0 004.23-.93" />
                      </svg>
                      <svg v-else viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M2 12s3.5-8 10-8 10 8 10 8-3.5 8-10 8-10-8-10-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    </button>
                  </span>
                  <RouterLink class="link-button password-help-link" to="/forgot-password">
                    Forgot password?
                  </RouterLink>
                </label>
                <div v-else key="sso-info" class="sso-info-field" role="status">
                  If your email is associated with an SSO-enabled workspace, we’ll redirect you to its sign-in provider.
                </div>
              </Transition>
            </div>

            <div v-if="turnstileSiteKey" class="security-check-field">
              <div :ref="setTurnstileContainerRef"></div>
              <p v-if="turnstileLoadError" role="status">{{ turnstileLoadError }}</p>
            </div>

            <div class="form-actions">
              <button
                type="submit"
                class="button-primary login-submit-button"
                :aria-label="isSsoMode ? 'Continue with SSO' : 'Sign in'"
                :disabled="isLoading || (isSsoMode ? !canSubmitSso : !canSubmit)"
              >
                <span class="login-submit-label-stage">
                  <Transition name="login-submit-label">
                    <span
                      :key="isSsoMode ? 'sso' : 'password'"
                      class="login-submit-label"
                    >
                      {{ isSsoMode ? "Continue with SSO" : "Sign in" }}
                    </span>
                  </Transition>
                </span>
              </button>
              <button
                class="login-mode-toggle"
                type="button"
                :disabled="isLoading"
                @click="isSsoMode ? exitSsoMode() : enterSsoMode()"
              >
                <span class="login-mode-toggle-label">
                  {{ isSsoMode ? "Use password" : "Sign in with SSO" }}
                </span>
                <span class="login-mode-toggle-reserve" aria-hidden="true">
                  Sign in with SSO
                </span>
              </button>
              <Transition name="passkey-action">
                <button
                  v-if="!isSsoMode"
                  type="button"
                  :disabled="isLoading"
                  @click="handlePasskeyLogin"
                >
                  Sign in with a passkey
                </button>
              </Transition>
            </div>
          </form>

        </div>

        <p class="muted legal-note">
          By using this software, you agree to our
          <SafeExternalLink :url="legalUrl">legal terms and policies</SafeExternalLink>.
        </p>
      </section>
    </div>

    <div v-if="isLoading" class="toast toast-persist">
      <div class="toast-title">Loading...</div>
      <div class="toast-body">Signing you in.</div>
    </div>
    <div v-if="toastMessage" class="toast" role="alert" aria-live="assertive">
      <div class="toast-title">{{ toastTitle }}</div>
      <div class="toast-body">{{ toastMessage }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import SafeExternalLink from "../components/SafeExternalLink.vue";
import { useTurnstile } from "../composables/useTurnstile";
import { clearAdminVerification, getAuthState } from "../store/authState";
import { safeExternalUrl } from "../utils/safeUrl";
import { authClient } from "../auth/client";
import { clearReplaySessionHandoff } from "../services/sessionReplayHandoff";
import { PasswordSignInRateLimitError } from "../services/auth/passwordSignInError";
import { buildWorkspaceAppUrl, resolveWorkspaceHost } from "../services/workspaceService";
import { addLoginContext, sanitizeReturnTo } from "../router/returnTo";

const router = useRouter();
const route = useRoute();
const email = ref("");
const password = ref("");
const isSsoMode = ref(false);
const showPassword = ref(false);
const isLoading = ref(false);
const toastTitle = ref("");
const toastMessage = ref("");
const lightBrandLogoUrl = import.meta.env.VITE_BRAND_LOGO_LIGHT_URL as string | undefined;
const darkBrandLogoUrl = import.meta.env.VITE_BRAND_LOGO_DARK_URL as string | undefined;
const legalUrl =
  safeExternalUrl(import.meta.env.VITE_LEGAL_URL) ||
  "https://www.itemtraxx.com/legal";
const storySlides = [
  {
    kicker: "Streamlined checkouts",
    title: "Track equipment without the spreadsheet scramble.",
    body: "Fast and secure sign-ins, clear checkout history, and secure routing that optimizes your inventory tracking."
  },
  {
    kicker: "Admin Controls",
    title: "Keep user activity, item, status, and more all in one place.",
    body: "ItemTraxx keeps returns, audits, and issue workflows organized without making admins fight the interface."
  },
  {
    kicker: "Built for anyone",
    title: "Seamlessly track your inventory regardless of team size.",
    body: "From administrative overview to daily checkouts, every flow stays scoped to your user, fully secure."
  },
  {
    kicker: "Designed for simplicity",
    title: "Manage items without complicated systems.",
    body: "Quick checkouts, clear logs, and simple dashboards help your team stay organized without slowing anyone down."
  },
  {
    kicker: "Support you can actually count on",
    title: "Our team is here to help whenever you need us.",
    body: "Whether you have a question about setup, need help with a workflow, or just want to share feedback, we're always ready to chat."
  },
  {
    kicker: "Made for busy teams",
    title: "Handle daily checkouts in seconds.",
    body: "Fast workflows keep lines moving while still recording every transaction and user."
  },
  {
    kicker: "Secure and reliable",
    title: "Your data is safe with us.",
    body: "We use industry best practices to keep your data secure, and we're always here to help if you need us."
  },
  {kicker: "Operational clarity",
  title: "Every checkout tracked. Every return recorded.",
  body: "Detailed logs give administrators full insight into inventory activity."
},
] as const;
const activeStoryIndex = ref(0);
const themeMode = ref<"light" | "dark">(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
const themeClass = computed(() =>
  themeMode.value === "light" ? "theme-light" : "theme-dark"
);
const brandLogoUrl = computed(() =>
  safeExternalUrl(
    themeMode.value === "light"
      ? lightBrandLogoUrl || darkBrandLogoUrl || ""
      : darkBrandLogoUrl || lightBrandLogoUrl || ""
  )
);
const turnstileSiteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY as
  | string
  | undefined;
const {
  containerRef: turnstileContainerRef,
  token: turnstileToken,
  loadError: turnstileLoadError,
  reset: resetTurnstile,
} = useTurnstile(turnstileSiteKey, themeMode, "auth");
const requestedReturnTo = computed(() => {
  const raw = route.query.redirect;
  return sanitizeReturnTo(Array.isArray(raw) ? raw[0] : raw);
});
const canSubmit = computed(() => {
  const hasEmail = email.value.trim().length > 0;
  const hasPassword = password.value.length > 0;
  const hasTurnstile = !turnstileSiteKey || Boolean(turnstileToken.value);
  return hasEmail && hasPassword && hasTurnstile;
});
const canSubmitSso = computed(() => {
  const hasEmail = email.value.trim().length > 0;
  const hasTurnstile = !turnstileSiteKey || Boolean(turnstileToken.value);
  return hasEmail && hasTurnstile;
});
const enterSsoMode = () => {
  password.value = "";
  isSsoMode.value = true;
};
const exitSsoMode = () => {
  isSsoMode.value = false;
};
const setTurnstileContainerRef = (
  el: Element | { $el?: Element } | null
) => {
  if (el instanceof HTMLElement) {
    turnstileContainerRef.value = el;
    return;
  }
  if (el && "$el" in el && el.$el instanceof HTMLElement) {
    turnstileContainerRef.value = el.$el;
    return;
  }
  turnstileContainerRef.value = null;
};
let toastTimer: number | null = null;
let storyTimer: number | null = null;
let themeObserver: MutationObserver | null = null;

const runPostHog = async (
  callback: (posthog: typeof import("../services/posthogService")) => void
) => {
  try {
    const posthog = await import("../services/posthogService");
    callback(posthog);
  } catch {
    // Analytics must never block login.
  }
};

const showToast = (title: string, message: string) => {
  toastTitle.value = title;
  toastMessage.value = message;
  if (toastTimer) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toastTitle.value = "";
    toastMessage.value = "";
    toastTimer = null;
  }, 4000);
};

const getSignInErrorMessage = (message: string) => {
  const normalized = message.trim().toLowerCase();
  if (
    normalized.includes("invalid tenant access code") ||
    normalized.includes("invalid access code") ||
    normalized.includes("invalid credentials") ||
    normalized.includes("invalid password") ||
    normalized.includes("invalid email") ||
    normalized === "unauthorized"
  ) {
    return "Invalid email or password.";
  }
  if (normalized.includes("timed out")) {
    return "Sign in timed out. Please try again.";
  }
  return null;
};

const getLoginErrorCode = (message: string) => {
  const normalized = message.trim().toLowerCase();
  if (normalized.includes("timed out")) return "timeout";
  if (getSignInErrorMessage(message)) return "invalid_credentials";
  return "authentication_failed";
};

const getDefaultDestination = (role: "workspace_admin" | "individual_account" | "tenant_account") =>
  role === "workspace_admin"
    ? { path: "/admin", loginContext: "admin_login" as const }
    : role === "individual_account"
    ? { path: "/checkout", loginContext: "admin_login" as const }
    : { path: "/checkout", loginContext: "regular_login" as const };

const completeLoginNavigation = async (session: {
  role: "workspace_admin" | "individual_account" | "tenant_account";
  workspaceSlug: string | null;
}, method: "password" | "passkey") => {
  const destination = getDefaultDestination(session.role);
  const requested = requestedReturnTo.value;
  const currentWorkspace = resolveWorkspaceHost(window.location.hostname);

  if (
    requested &&
    currentWorkspace.isWorkspaceHost &&
    currentWorkspace.slug !== session.workspaceSlug
  ) {
    await router.replace({ name: "public-access-denied", query: { redirect: requested } });
    return;
  }

  const targetPath = requested || destination.path;
  // login_ctx records a password login in the session lifecycle.
  const targetWithLoginContext = method === "password"
    ? addLoginContext(targetPath, destination.loginContext)
    : targetPath;

  if (session.role !== "individual_account" && session.workspaceSlug && !currentWorkspace.isWorkspaceHost) {
    window.location.replace(buildWorkspaceAppUrl(session.workspaceSlug, targetWithLoginContext));
    return;
  }

  if (
    session.role !== "individual_account" && session.workspaceSlug &&
    currentWorkspace.isWorkspaceHost &&
    currentWorkspace.slug !== session.workspaceSlug
  ) {
    window.location.replace(buildWorkspaceAppUrl(session.workspaceSlug, targetWithLoginContext));
    return;
  }

  await router.replace(targetWithLoginContext);
};

const handleLogin = async () => {
  isLoading.value = true;
  // Clear any legacy replay handoff before a new sign-in attempt.
  clearReplaySessionHandoff();
  try {
    if (turnstileSiteKey && !turnstileToken.value) {
      showToast("Security check required", "Complete the security check and try again.");
      return;
    }
    const { workspaceLogin } = await import("../services/authService");
    const session = await workspaceLogin(
      email.value.trim(),
      password.value,
      turnstileToken.value || undefined
    );
    const auth = getAuthState();
    if (auth.userId) {
      const userId = auth.userId;
      void runPostHog(({ identifyPostHogUser }) =>
        identifyPostHogUser(userId, { role: auth.role ?? undefined })
      );
    }

    const sessionRole = session.role;
    if (sessionRole === "workspace_admin") {
      void runPostHog(({ capturePostHogEvent }) =>
        capturePostHogEvent("admin_login_succeeded", { role: sessionRole })
      );
    } else if (sessionRole === "individual_account") {
      void runPostHog(({ capturePostHogEvent }) =>
        capturePostHogEvent("individual_login_succeeded", { login_method: "password" })
      );
    } else if (sessionRole === "tenant_account") {
      void runPostHog(({ capturePostHogEvent }) =>
        capturePostHogEvent("tenant_login_succeeded", { login_method: "password" })
      );
    } else {
      throw new Error("This account cannot sign in here.");
    }

    await completeLoginNavigation({
      role: sessionRole,
      workspaceSlug: session.workspaceSlug,
    }, "password");
  } catch (err) {
    if (err instanceof PasswordSignInRateLimitError) {
      showToast("Sign in temporarily limited", err.message);
      void runPostHog(({ capturePostHogEvent }) =>
        capturePostHogEvent("login_failed", { error_code: "rate_limit" })
      );
      return;
    }
    if (err instanceof Error && err.message === "LIMITER_UNAVAILABLE") {
      showToast(
        "Rate Limit reached. Please try again later.",
        "Login unavailable. Please try again later."
      );
      return;
    }
    if (err instanceof Error && err.message === "TURNSTILE_FAILED") {
      showToast("Security check failed", "Please try again.");
      return;
    }
    if (
      err instanceof Error &&
      (err.message === "TENANT_DISABLED" || err.message === "WORKSPACE_DISABLED")
    ) {
      showToast("Access blocked", "This account cannot sign in right now. Please contact support.");
      return;
    }
    if (err instanceof Error && err.message === "MAINTENANCE_MODE") {
      showToast("Maintenance mode", "Sign in is temporarily unavailable. Please try again later.");
      return;
    }
    const errorMessage = err instanceof Error ? err.message : "Sign in failed.";
    const signInErrorMessage = getSignInErrorMessage(errorMessage);
    if (signInErrorMessage) {
      showToast("Sign in failed.", signInErrorMessage);
      void runPostHog(({ capturePostHogEvent }) =>
        capturePostHogEvent("login_failed", { error_code: getLoginErrorCode(errorMessage) })
      );
      return;
    }
    void runPostHog(({ capturePostHogEvent }) =>
      // The role is intentionally unknown for failed authentication attempts.
      capturePostHogEvent("login_failed", { error_code: getLoginErrorCode(errorMessage) })
    );
    showToast("Sign in failed", errorMessage);
  } finally {
    isLoading.value = false;
    if (turnstileSiteKey) {
      try {
        resetTurnstile();
      } catch (turnstileError) {
        console.error("Please reload the page. Failed to reset Turnstile widget:", turnstileError);
      }
    }
  }
};

const handlePasskeyLogin = async () => {
  isLoading.value = true;
  clearReplaySessionHandoff();
  try {
    const result = await authClient.signIn.passkey();
    if (result.error) throw new Error(result.error.message ?? "Passkey sign-in failed.");
    const { refreshAuthFromSession, resolveWorkspaceSlug } = await import("../services/auth/sessionBootstrap");
    await refreshAuthFromSession();
    const { isAuthenticated, role, workspaceContextId } = getAuthState();
    if (!isAuthenticated || !workspaceContextId ||
        (role !== "workspace_admin" && role !== "tenant_account" && role !== "individual_account")) {
      throw new Error("Unable to open a workspace for this account.");
    }
    await completeLoginNavigation({
      role,
      workspaceSlug: role === "individual_account" ? null : await resolveWorkspaceSlug(workspaceContextId),
    }, "passkey");
  } catch (cause) {
    showToast(
      "Passkey sign-in failed",
      cause instanceof Error ? cause.message : "Please try again."
    );
  } finally { isLoading.value = false; }
};

const handleSsoLogin = async () => {
  isLoading.value = true;
  clearReplaySessionHandoff();
  try {
    const requested = requestedReturnTo.value;
    const callbackPath = requested
      ? addLoginContext(
          requested,
          requested.startsWith("/admin") ? "admin_login" : "regular_login",
        )
      : "/";
    const result = await authClient.signIn.sso({
      email: email.value.trim().toLowerCase(),
      callbackURL: `${location.origin}${callbackPath}`,
    });
    if (result.error) throw new Error(result.error.message ?? "SSO sign-in failed.");
  } catch (cause) {
    const ssoErrorMessage =
      cause instanceof Error && cause.message ? cause.message : "Please try again.";
    const userFacingMessage = ssoErrorMessage
      .toLowerCase()
      .includes("no provider found for the issuer")
      ? "No SSO provider found for the entered email."
      : ssoErrorMessage;
    showToast("SSO sign-in failed", userFacingMessage);
    isLoading.value = false;
  }
};

onUnmounted(() => {
  if (toastTimer) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (storyTimer) {
    window.clearInterval(storyTimer);
    storyTimer = null;
  }
  if (themeObserver) {
    themeObserver.disconnect();
    themeObserver = null;
  }
});

onMounted(() => {
  clearAdminVerification();
  const syncTheme = () => {
    themeMode.value = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  };
  syncTheme();
  themeObserver = new MutationObserver(syncTheme);
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  storyTimer = window.setInterval(() => {
    activeStoryIndex.value = (activeStoryIndex.value + 1) % storySlides.length;
  }, 4200);
});
</script>

<style scoped>
.login-page-shell {
  --login-page-bg: #101010;
  --login-story-bg: #151515;
  --login-story-brand: #f3f3f0;
  --login-story-text: #f3f3f0;
  --login-story-kicker: #a7a7a0;
  --login-story-body: #a7a7a0;
  --login-story-indicator: #3a3a35;
  --login-story-indicator-active: #f3f3f0;
  --login-back-bg: #20201d;
  --login-back-text: #f3f3f0;
  --login-form-bg: #101010;
  --login-heading: #f3f3f0;
  --login-copy: #a7a7a0;
  --login-label: #f3f3f0;
  --login-input-bg: #151515;
  --login-input-border: #2f2f2c;
  --login-input-text: #f3f3f0;
  --login-input-placeholder: #777770;
  --login-help-link: #f3f3f0;
  --login-help-link-hover: #ffffff;
  --login-support: #a7a7a0;
  --login-support-link: #f3f3f0;
  --login-button-bg: #f3f3f0;
  --login-button-text: #101010;
  min-height: 100vh;
  min-height: 100dvh;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  overflow-y: auto;
  background: var(--login-page-bg);
}

.login-page-shell.theme-light {
  --login-page-bg: #f7f7f5;
  --login-story-bg: #ffffff;
  --login-story-brand: #171717;
  --login-story-text: #171717;
  --login-story-kicker: #5f6368;
  --login-story-body: #5f6368;
  --login-story-indicator: #d8d8d3;
  --login-story-indicator-active: #171717;
  --login-back-bg: #f1f1ee;
  --login-back-text: #171717;
  --login-form-bg: #f7f7f5;
  --login-heading: #171717;
  --login-copy: #5f6368;
  --login-label: #171717;
  --login-input-bg: #ffffff;
  --login-input-border: #d8d8d3;
  --login-input-text: #171717;
  --login-input-placeholder: #818178;
  --login-help-link: #171717;
  --login-help-link-hover: #000000;
  --login-support: #5f6368;
  --login-support-link: #171717;
  --login-button-bg: #171717;
  --login-button-text: #ffffff;
}

.login-page-shell.theme-light .story-back-link {
  box-shadow: none;
}

.login-split-panel {
  width: 100%;
  min-height: 100vh;
  min-height: 100dvh;
  display: grid;
  grid-template-columns: minmax(24rem, 1.02fr) minmax(24rem, 0.9fr);
  gap: 0;
  border-radius: 0;
  overflow: visible;
  background: transparent;
  box-shadow: none;
}

.login-story-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 1.8rem 1.9rem 2rem;
  border-radius: 0;
  overflow: hidden;
  background: var(--login-story-bg);
  border-right: 1px solid var(--login-input-border);
}

.login-story-panel::after {
  display: none;
}

.story-header,
.story-copy-wrap,
.story-indicators {
  position: relative;
  z-index: 1;
}

.story-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.story-back-link:only-child {
  margin-left: auto;
}

.story-brand-logo {
  height: 3.8rem;
  width: auto;
  object-fit: contain;
  display: block;
  transform: translateY(-2px);
}

.story-back-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.65rem 1rem;
  border-radius: var(--button-radius);
  background: var(--login-back-bg);
  color: var(--login-back-text);
  text-decoration: none;
  font-weight: 500;
  transition: transform 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.story-back-link:hover {
  text-decoration: none;
  transform: translateY(-1px);
  background: color-mix(in srgb, var(--login-back-bg) 86%, var(--login-story-text) 14%);
  box-shadow: none;
}

.compact-back-link {
  display: none;
  margin: 0 0 1.1rem;
  width: fit-content;
}

.story-copy-wrap {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}

.story-copy-card {
  max-width: 29rem;
  color: var(--login-story-text);
}

.story-kicker {
  margin: 0 0 0.8rem;
  font-size: 0.82rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--login-story-kicker);
}

.story-copy-card h2 {
  margin: 0 0 0.95rem;
  font-size: clamp(2.6rem, 5vw, 4.25rem);
  line-height: 1.02;
  letter-spacing: -0.05em;
}

.story-body {
  margin: 0;
  max-width: 26rem;
  font-size: 1.15rem;
  line-height: 1.65;
  color: var(--login-story-body);
}

.story-indicators {
  display: flex;
  justify-content: center;
  gap: 0.7rem;
}

.story-indicator {
  width: 2.65rem;
  height: 0.28rem;
  border-radius: 999px;
  background: var(--login-story-indicator);
  transition: background-color 0.25s ease, transform 0.25s ease;
}

.story-indicator.active {
  background: var(--login-story-indicator-active);
  transform: scaleX(1.04);
}

.story-fade-enter-active,
.story-fade-leave-active {
  transition: opacity 0.3s ease, transform 0.3s ease;
}

.story-fade-enter-from,
.story-fade-leave-to {
  opacity: 0;
  transform: translateY(12px);
}

.login-form-panel {
  min-height: 100vh;
  min-height: 100dvh;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2rem 1.75rem 1.25rem;
  background: var(--login-form-bg);
  color: var(--login-heading);
  border-radius: 0;
}

.login-form-wrap {
  width: min(100%, 34rem);
  margin: auto 0;
}

.compact-brand-logo {
  display: none;
  height: 3.2rem;
  width: auto;
  object-fit: contain;
  margin: 0 0 0.85rem;
}

.login-copy-stage {
  min-height: 8rem;
  margin-bottom: 2rem;
}

.login-helper-stage {
  display: grid;
  min-height: 3rem;
  margin-top: 1rem;
}

.login-helper-stage > * {
  grid-area: 1 / 1;
}

.login-copy-enter-active,
.login-copy-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.login-copy-enter-from {
  opacity: 0;
  transform: translateY(0.35rem);
}

.login-copy-leave-to {
  opacity: 0;
  transform: translateY(-0.35rem);
}

.login-sso-suffix {
  position: relative;
  display: inline-block;
}

.login-sso-suffix-reserve {
  visibility: hidden;
}

.login-sso-suffix-text {
  position: absolute;
  top: 0;
  left: 0;
  display: inline-block;
  white-space: nowrap;
}

.login-form-wrap h1 {
  margin: 0;
  font-size: clamp(2.6rem, 4.5vw, 4rem);
  line-height: 1;
  letter-spacing: -0.06em;
  white-space: nowrap;
  color: var(--login-heading);
}

.login-panel-copy {
  margin: 0;
  color: var(--login-copy);
  font-size: 1rem;
}

.login-form :deep(label) {
  color: var(--login-label);
}

.login-email-field,
.password-field {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.login-form input {
  box-sizing: border-box;
  min-height: 3.25rem;
  border-radius: 1rem;
  border: 1px solid var(--login-input-border);
  background: var(--login-input-bg);
  color: var(--login-input-text);
  padding: 0.6rem 1.15rem;
  font-size: 1rem;
  line-height: 1.35;
}

.login-form input::placeholder {
  color: var(--login-input-placeholder);
  font-size: 0.98rem;
}

.password-field {
  position: relative;
  min-height: 5rem;
}

.credential-field-stage {
  display: grid;
  min-height: 5rem;
  margin-top: 0.8rem;
}

.credential-field-stage > * {
  grid-area: 1 / 1;
}

.credential-field-stage > .password-field {
  margin-top: 0;
}

.sso-info-field {
  display: flex;
  align-items: center;
  box-sizing: border-box;
  min-height: 5rem;
  margin-top: 0;
  padding: 0 1.15rem;
  color: var(--login-copy);
  font-size: 1rem;
  line-height: 1.45;
}

.password-input-wrap {
  position: relative;
  display: block;
}

.password-field input {
  padding-right: 4.25rem;
}

.password-visibility-toggle {
  position: absolute;
  top: 50%;
  right: 1rem;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.5rem;
  height: 1.5rem;
  padding: 0;
  border: 0;
  background: transparent;
  color: color-mix(in srgb, var(--login-copy) 78%, white 22%);
  cursor: pointer;
}

.password-visibility-toggle:hover {
  color: var(--login-heading);
  transform: translateY(-50%);
}

.password-visibility-toggle:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  border-radius: 999px;
}

.password-visibility-toggle svg {
  width: 1.1rem;
  height: 1.1rem;
  stroke: currentColor;
  stroke-width: 1.8;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.password-help-link {
  position: absolute;
  right: 0;
  bottom: -1.65rem;
  display: inline-flex;
  color: var(--login-help-link);
  text-decoration: none;
  font-weight: 500;
}

.password-help-link:hover {
  color: var(--login-help-link-hover);
  text-decoration: underline;
}

.security-check-field {
  display: block;
  margin-top: 1.25rem;
  color: var(--login-label);
}

.security-check-field + .form-actions {
  margin-top: 0.5rem;
}

.security-check-field + .form-actions .login-submit-button {
  margin-top: 0.35rem;
}

.login-submit-button {
  width: 100%;
  min-height: 3.4rem;
  margin-top: 1rem;
  border-radius: 999px;
  background: var(--login-button-bg);
  border-color: var(--login-button-bg);
  color: var(--login-button-text);
  box-shadow: none;
}

.login-mode-toggle {
  display: inline-grid;
  place-items: center;
}

.login-mode-toggle-label,
.login-mode-toggle-reserve {
  grid-area: 1 / 1;
  white-space: nowrap;
}

.login-mode-toggle-reserve {
  visibility: hidden;
}

.login-submit-label-stage {
  display: grid;
  min-height: 1.2em;
  overflow: hidden;
  place-items: center;
}

.login-submit-label {
  grid-area: 1 / 1;
  display: block;
  white-space: nowrap;
}

.login-submit-label-enter-active,
.login-submit-label-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.login-submit-label-enter-from {
  opacity: 0;
  transform: translateY(100%);
}

.login-submit-label-leave-to {
  opacity: 0;
  transform: translateY(-100%);
}

.passkey-action-enter-active,
.passkey-action-leave-active {
  transition: opacity 0.22s ease, transform 0.22s ease;
}

.passkey-action-enter-from {
  opacity: 0;
  transform: translateX(-0.65rem);
}

.passkey-action-leave-to {
  opacity: 0;
  transform: translateX(-0.65rem);
}

.login-submit-button:disabled {
  background: #8d99b8;
  border-color: #8d99b8;
  color: rgba(248, 251, 255, 0.92);
  box-shadow: none;
  cursor: not-allowed;
}

.login-submit-button:hover:not(:disabled) {
  background: var(--login-button-bg);
  border-color: var(--login-button-bg);
}

.legal-note {
  width: min(100%, 34rem);
  font-size: 0.8rem;
  line-height: 1.55;
  margin: 1rem 0 0;
  text-align: center;
  color: var(--login-support);
}

.legal-note a {
  color: var(--login-support-link);
}

@media (max-width: 980px) {
  .login-split-panel {
    grid-template-columns: 1fr;
    min-height: 100vh;
    border-radius: 0;
  }

  .login-story-panel {
    min-height: 26rem;
  }

  .login-form-panel {
    border-radius: 0;
  }
}

@media (max-height: 760px), (max-width: 640px), (any-pointer: coarse) and (min-width: 641px) {
  .login-split-panel {
    grid-template-columns: 1fr;
  }

  .login-story-panel {
    display: none;
  }

  .login-form-panel {
    padding: 1.5rem 1.5rem 1.25rem;
  }

  .login-form-wrap {
    width: min(100%, 36rem);
  }

  .compact-brand-logo {
    display: block;
  }

  .compact-back-link {
    display: inline-flex;
  }
}

@media (max-width: 640px) {
  .login-page-shell {
    padding: 0;
  }

  .login-split-panel {
    border-radius: 0;
  }

  .login-story-panel,
  .login-form-panel {
    padding: 1.25rem;
  }

  .login-story-panel,
  .login-form-panel {
    border-radius: 0;
  }

  .story-header {
    flex-direction: column;
    align-items: flex-start;
  }

  .password-help-link {
    position: static;
    margin-top: 0.3rem;
  }

  .sso-info-field {
    min-height: 7rem;
  }

  .password-field {
    min-height: 7rem;
  }

  .credential-field-stage {
    min-height: 7rem;
  }

  .login-copy-stage {
    min-height: 6.75rem;
  }

  .login-form-wrap h1 {
    font-size: clamp(2rem, 10vw, 2.6rem);
  }

  .security-check-field {
    margin-top: 0.75rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .login-sso-suffix,
  .login-copy-enter-active,
  .login-copy-leave-active,
  .login-submit-label-enter-active,
  .login-submit-label-leave-active,
  .passkey-action-enter-active,
  .passkey-action-leave-active {
    transition-duration: 0.01ms;
  }
}
</style>
