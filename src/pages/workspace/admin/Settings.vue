<template>
  <div class="page admin-shell personal-settings">
    <h1>Account settings</h1>
    <section class="profile-summary">
      <h2 data-session-replay-mask>{{ auth.email || "My inventory" }}</h2>
      <p class="muted">Individual account</p>
    </section>
    <div class="card admin-section-card">
      <div class="admin-section-header">
        <div>
          <h2>Account overview</h2>
          <p class="admin-section-copy">Review how this workspace is classified for billing and support.</p>
        </div>
      </div>
      <div v-if="loadingSettings" class="admin-summary-grid" role="status" aria-label="Loading account">
        <div v-for="n in (isIndividualAccount ? 4 : 2)" :key="n" class="admin-summary-card" aria-hidden="true">
          <span class="mgr-bone" style="width: 10ch; margin-block: 4px" />
          <span class="mgr-bone" style="width: 8ch; margin-block: 3px" />
        </div>
      </div>
      <div v-else class="admin-summary-grid">
        <div class="admin-summary-card">
          <strong>{{ accountCategoryLabel }}</strong>
          <span>Account category</span>
        </div>
        <div class="admin-summary-card">
          <strong>{{ planLabel }}</strong>
          <span>Assigned plan</span>
        </div>
        <div v-if="isIndividualAccount" class="admin-summary-card">
          <strong>{{ activeItems == null ? "—" : activeItems + " / " + (maxItems ?? "Unlimited") }}</strong>
          <span>Active items</span>
        </div>
        <div v-if="isIndividualAccount" class="admin-summary-card">
          <strong>{{ activeBorrowers == null ? "—" : activeBorrowers + " / " + (maxBorrowers ?? "Unlimited") }}</strong>
          <span>Active borrowers</span>
        </div>
      </div>
    </div>
    <section class="security-list">
      <h2>Account security</h2>
      <AccountSecurity embedded compact />
      <details class="security-row">
        <summary>
          <span>Active devices<small>{{ isSessionLoading ? "Checking devices…" : sessionError ? "Devices unavailable" : sessions.length + " signed in" }}</small></span>
          <span>Manage devices</span>
        </summary>
        <div class="table-wrap">
          <table class="table device-list">
            <thead class="visually-hidden">
              <tr><th>Device and location</th><th>Sign-in method</th><th>Activity</th><th>Actions</th></tr>
            </thead>
            <LoadingRows v-if="isSessionLoading" :rows="2" :columns="4" label="Loading active devices" />
            <tbody v-else>
              <tr v-for="session in sessions" :key="session.id">
                <td>{{ session.device_label || "Unknown device" }}<small>{{ formatGeneralLocation(session.general_location) }}</small></td>
                <td>{{ formatLoginMethod(session.login_method, session.login_location) }}<small>{{ formatLoginLocation(session.login_location) }}</small></td>
                <td>Last seen {{ formatDate(session.last_seen_at) }}<small>Signed in {{ formatDate(session.created_at) }}</small></td>
                <td class="session-actions-cell">
                  <div v-if="!session.is_current" class="session-actions">
                    <button
                      type="button"
                      class="session-menu-trigger"
                      :aria-label="`Open actions for ${session.device_label || 'Unknown device'}`"
                      aria-haspopup="menu"
                      :aria-expanded="openSessionMenuId === session.id"
                      :aria-controls="`session-menu-${session.id}`"
                      :disabled="isSessionSaving"
                      @click.stop="toggleSessionMenu(session.id)"
                      @keydown.esc.stop="closeSessionMenu"
                    >
                      <svg viewBox="0 0 20 20" aria-hidden="true">
                        <circle cx="10" cy="4" r="1.5" />
                        <circle cx="10" cy="10" r="1.5" />
                        <circle cx="10" cy="16" r="1.5" />
                      </svg>
                    </button>
                    <div
                      v-if="openSessionMenuId === session.id"
                      :id="`session-menu-${session.id}`"
                      class="session-menu"
                      role="menu"
                      @click.stop
                    >
                      <button
                        type="button"
                        class="session-menu-item session-menu-item--danger"
                        role="menuitem"
                        :disabled="isSessionSaving"
                        @click="handleRevokeSession(session)"
                      >
                        Revoke device
                      </button>
                    </div>
                  </div>
                  <span v-else class="session-current-action">This device</span>
                </td>
              </tr>
              <tr v-if="!isSessionLoading && !sessionError && !sessions.length">
                <td colspan="4" class="muted">No active sessions found.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="form-actions session-bulk-actions">
          <button
            type="button"
            class="session-bulk-revoke"
            :disabled="isSessionSaving || !removableSessions.length"
            @click="handleSignOutAllOthers"
          >
            Sign out all other devices
          </button>
        </div>
        <p v-if="sessionError" class="error" v-app-toast-error="{ suppressMessage: toastMessage }">{{ sessionError }}</p>
        <p v-if="sessionSuccess" class="success" v-app-toast-message>{{ sessionSuccess }}</p>
      </details>
    </section>
    <div class="card admin-section-card">
      <div class="admin-section-header">
        <div>
          <h2>Checkout policy</h2>
          <p class="admin-section-copy">Set the default checkout due window.</p>
        </div>
      </div>
      <form class="form" novalidate @submit.prevent="handleSave">
        <label>
          Checkout due limit (hours)
          <input v-model.number="checkoutDueHours" type="number" min="1" max="720" step="1" />
        </label>
        <p class="muted">Default time before a checkout is overdue.</p>
        <div class="form-actions">
          <button type="submit" class="button-primary" :disabled="isSaving">Save settings</button>
          <button type="button" :disabled="isSaving" @click="loadSettings">Reload settings</button>
        </div>
      </form>
      <p v-if="error" class="error" v-app-toast-error="{ suppressMessage: toastMessage }">{{ error }}</p>
      <p v-if="success" class="success" v-app-toast-message>{{ success }}</p>
    </div>

    <div id="offline"><OfflinePackSettings /></div>
    <div v-if="toastMessage" class="toast">
      <div class="toast-title">{{ toastTitle }}</div>
      <div class="toast-body">{{ toastMessage }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import LoadingRows from "../../../components/manager/LoadingRows.vue";
import {defineAsyncComponent} from "vue"
const AccountSecurity=defineAsyncComponent(()=>import("../../AccountSecurity.vue"))
const loadingSettings = ref(true);
import { computed, onMounted, onUnmounted, ref } from "vue";
import { getAuthState } from "../../../store/authState";
const auth = getAuthState();
import OfflinePackSettings from "../../../components/OfflinePackSettings.vue";
import { useManagerContext } from "../../../composables/useManagerContext";
import { toUserFacingErrorMessage } from "../../../services/appErrors";
import {
  fetchWorkspaceSettings,
  listAccountSessions,
  revokeAllAccountSessions,
  revokeAccountSession,
  type AccountSessionItem,
  updateWorkspaceSettings,
  type WorkspaceSettingsPayload,
} from "../../../services/adminOpsService";

const { isIndividualAccount } = useManagerContext();

const isSaving = ref(false);
const error = ref("");
const success = ref("");
const checkoutDueHours = ref(72);
const maxItems = ref<number | null>(null);
const maxBorrowers = ref<number | null>(null);
const activeItems = ref(0);
const activeBorrowers = ref(0);
const accountCategory = ref<"workspace" | "education" | "custom" | "individual" | null>(null);
const planCode = ref<
  | "workspace_core"
  | "workspace_growth"
  | "workspace_enterprise"
  | "education"
  | "custom"
  | "individual_yearly"
  | "individual_monthly"
  | null
>(null);
const sessions = ref<AccountSessionItem[]>([]);
const isSessionLoading = ref(true);
const openSessionMenuId = ref<string | null>(null);
const isSessionSaving = ref(false);
const sessionError = ref("");
const sessionSuccess = ref("");
const toastTitle = ref("");
const toastMessage = ref("");
let toastTimer: number | null = null;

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

const applySettings = (settings: WorkspaceSettingsPayload) => {
  checkoutDueHours.value = settings.checkout_due_hours;
  maxItems.value = settings.max_items;
  maxBorrowers.value = settings.max_borrowers;
  activeItems.value = settings.active_items;
  activeBorrowers.value = settings.active_borrowers;
  accountCategory.value =
    settings.account_category === "individual"
      ? "individual"
      : settings.account_category === "education"
        ? "education"
      : settings.account_category === "custom"
        ? "custom"
      : settings.account_category === "workspace"
        ? "workspace"
        : null;
  planCode.value = settings.plan_code ?? null;
};

const isSsoLoginFlow = (value: AccountSessionItem["login_location"]) =>
  value === "SAML2.0" || value === "OpenID Connect (OIDC)";

const formatLoginMethod = (
  value: AccountSessionItem["login_method"],
  loginFlow: AccountSessionItem["login_location"],
) => {
  if (isSsoLoginFlow(loginFlow) && value && /^[a-z0-9-]+$/i.test(value)) {
    return value;
  }
  if (value === "password") return "Password";
  if (value === "magic_link") return "Magic link";
  if (value === "session_handoff") return "Session handoff";
  return "Unknown";
};

const formatLoginLocation = (value: AccountSessionItem["login_location"]) => {
  if (isSsoLoginFlow(value)) return value;
  if (value === "regular_login") return "Regular login";
  if (value === "admin_login") {
    return isIndividualAccount.value ? "Account sign-in" : "Admin sign in";
  }
  return "Unknown";
};

const formatGeneralLocation = (value: AccountSessionItem["general_location"]) =>
  value?.trim() ? value : "Unknown";

const accountCategoryLabel = computed(() =>
  accountCategory.value === "individual"
    ? "Individual"
    : accountCategory.value === "education"
      ? "Education"
    : accountCategory.value === "custom"
      ? "Custom"
    : accountCategory.value === "workspace"
      ? "Workspace"
      : "Unavailable"
);

const planLabel = computed(() => {
  switch (planCode.value) {
    case "workspace_core":
      return "Workspace Core";
    case "workspace_growth":
      return "Workspace Growth";
    case "workspace_enterprise":
      return "Workspace Enterprise";
    case "education":
      return "Education";
    case "custom":
      return "Custom";
    case "individual_yearly":
      return "Individual Yearly";
    case "individual_monthly":
      return "Individual Monthly";
    default:
      return "Unavailable";
  }
});

const removableSessions = computed(() =>
  sessions.value.filter((session) => !session.is_current)
);

const closeSessionMenu = () => {
  openSessionMenuId.value = null;
};

const toggleSessionMenu = (sessionId: string) => {
  if (isSessionSaving.value) return;
  openSessionMenuId.value = openSessionMenuId.value === sessionId ? null : sessionId;
};

const handleSessionMenuKeydown = (event: KeyboardEvent) => {
  if (event.key === "Escape") closeSessionMenu();
};

const formatDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString();
};

const loadSessions = async () => {
  isSessionLoading.value = true;
  sessionError.value = "";
  sessionSuccess.value = "";
  try {
    const data = await listAccountSessions();
    sessions.value = data.sessions ?? [];
    if (openSessionMenuId.value && !sessions.value.some((row) => row.id === openSessionMenuId.value)) {
      closeSessionMenu();
    }
  } catch (err) {
    sessions.value = [];
    closeSessionMenu();
    sessionError.value = toUserFacingErrorMessage(err, "Unable to load sessions.");
  } finally {
    isSessionLoading.value = false;
  }
};

const loadSettings = async () => {
  error.value = "";
  success.value = "";
  try {
    const settings = await fetchWorkspaceSettings();
    applySettings(settings);
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to load account settings.");
  } finally {
    loadingSettings.value = false;
  }
};

const handleSave = async () => {
  error.value = "";
  success.value = "";
  const nextHours = Number(checkoutDueHours.value);
  if (!Number.isInteger(nextHours) || nextHours < 1 || nextHours > 720) {
    showToast("Invalid input", "Checkout due limit must be between 1 and 720 hours.");
    return;
  }

  isSaving.value = true;
  try {
    const saved = await updateWorkspaceSettings({ checkout_due_hours: Math.round(nextHours) });
    applySettings(saved);
    success.value = "Settings saved.";
    showToast("Saved", "Account settings updated.");
  } catch (err) {
    error.value = toUserFacingErrorMessage(err, "Unable to save tenant settings.");
    showToast("Save failed", error.value);
  } finally {
    isSaving.value = false;
  }
};

const handleRevokeSession = async (session: AccountSessionItem) => {
  if (isSessionSaving.value) return;
  closeSessionMenu();
  const deviceLabel = session.device_label || "this device";
  if (!window.confirm(`Revoke ${deviceLabel}? This device will be signed out.`)) return;
  isSessionSaving.value = true;
  sessionError.value = "";
  sessionSuccess.value = "";
  try {
    await revokeAccountSession(session.id);
    showToast("Session revoked", "Selected device has been signed out.");
    await loadSessions();
    if (!sessionError.value) sessionSuccess.value = "Device revoked.";
  } catch (err) {
    sessionError.value = toUserFacingErrorMessage(err, "Unable to revoke device.");
  } finally {
    isSessionSaving.value = false;
  }
};

const handleSignOutAllOthers = async () => {
  if (!removableSessions.value.length) return;
  if (!window.confirm("Sign out all other devices? This will end every other active session.")) return;
  isSessionSaving.value = true;
  sessionError.value = "";
  sessionSuccess.value = "";
  try {
    await revokeAllAccountSessions(false);
    showToast("Sessions revoked", "All other devices have been signed out.");
    await loadSessions();
    if (!sessionError.value) sessionSuccess.value = "All other devices signed out.";
  } catch (err) {
    sessionError.value = toUserFacingErrorMessage(err, "Unable to sign out all other devices.");
  } finally {
    isSessionSaving.value = false;
  }
};

onMounted(() => {
  document.addEventListener("click", closeSessionMenu);
  document.addEventListener("keydown", handleSessionMenuKeydown);
  void loadSettings();
  void loadSessions();
});

onUnmounted(() => {
  document.removeEventListener("click", closeSessionMenu);
  document.removeEventListener("keydown", handleSessionMenuKeydown);
  if (toastTimer) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
});
</script>

<style scoped>
.account-overview-copy {
  font-size: 0.82rem;
  color: var(--muted);
}

.device-list td small { display:block; margin-top:4px; color:var(--muted); font-weight:400; font-size:12px; }
.device-list td { font-weight:500; }
.device-list .session-current-action { color:var(--return-color); }


.session-actions-cell {
  text-align: right;
  white-space: nowrap;
}

.session-actions-cell {
  width: 1%;
}

.session-actions {
  position: relative;
  display: flex;
  justify-content: flex-end;
}

.session-menu-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.25rem;
  height: 2.25rem;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;
}

.session-menu-trigger:hover:not(:disabled),
.session-menu-trigger:focus-visible {
  border-color: var(--text);
  background: var(--surface-2);
  color: var(--text);
}

.session-menu-trigger:disabled {
  cursor: wait;
  opacity: 0.55;
}

.session-menu-trigger svg {
  width: 1.1rem;
  height: 1.1rem;
  fill: currentColor;
}

.session-menu {
  position: absolute;
  z-index: 20;
  top: calc(100% + 0.35rem);
  right: 0;
  min-width: 9.5rem;
  padding: 0.35rem;
  border: 1px solid var(--border);
  border-radius: 0.75rem;
  background: var(--surface);
}

.session-menu-item {
  width: 100%;
  padding: 0.55rem 0.65rem;
  border: 0;
  border-radius: 0.5rem;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.session-menu-item--danger {
  color: var(--danger);
}

.session-menu-item--danger:hover:not(:disabled),
.session-menu-item--danger:focus-visible {
  background: color-mix(in srgb, var(--danger) 12%, transparent);
}

.session-menu-item:disabled {
  cursor: wait;
  opacity: 0.55;
}

.session-current-action {
  color: var(--muted);
  font-size: 0.8rem;
}

.session-bulk-actions {
  justify-content: flex-end;
  margin-top: 0;
}

.session-bulk-revoke {
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 46%, var(--button-border) 54%);
}

.session-bulk-revoke:hover:not(:disabled) {
  color: var(--danger);
  border-color: var(--danger);
  background: color-mix(in srgb, var(--danger) 10%, var(--surface-2) 90%);
}
</style>
