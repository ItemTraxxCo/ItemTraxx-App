<template>
  <main class="page">
    <div class="section-title">
      <h1>Settings</h1>
      <RouterLink class="sa-btn" to="/super-admin/settings/sso">Enterprise SSO oversight ›</RouterLink>
    </div>
    <p class="muted" data-session-replay-mask>{{ auth.email }}</p>
    <div class="stats" style="--n: 2" aria-label="Settings summary">
      <button class="stat" @click="keySection?.scrollIntoView()">
        Registered passkeys<b>{{ isPasskeyLoading ? "…" : passkeyError ? "—" : passkeys.length }}</b>
      </button>
      <button class="stat" @click="sessionSection?.scrollIntoView()">
        Active sessions<b>{{ isSessionLoading ? "…" : sessionError ? "—" : sessions.length }}</b>
      </button>
    </div>
    <section class="sa-panel reset-panel">
      <div class="section-title">
        <h2>Password reset</h2>
        <button type="button" class="sa-btn" :disabled="isPasswordResetSending" @click="sendPasswordReset">
          Send reset email
        </button>
      </div>
      <p class="muted">
        Reset links are sent to <strong data-session-replay-mask>{{ auth.email || "your account email" }}</strong
        >.
      </p>
      <p v-if="passwordResetMessage" class="sa-notice" v-app-toast-message>{{ passwordResetMessage }}</p>
      <p v-if="passwordResetError" class="sa-error" v-app-toast-error>{{ passwordResetError }}</p>
    </section>

    <section ref="keySection" class="sa-panel">
      <div class="section-title">
        <h2>Passkeys</h2>
        <p class="sa-toolbar-sub">
          Passkeys registered to this account. Add, rename, or remove passkeys from Account Security.
        </p>
        <div class="panel-actions">
          <button
            type="button"
            class="quiet"
            aria-label="Reload passkeys"
            :disabled="isPasskeyLoading"
            @click="loadPasskeys"
          >
            Reload
          </button>
        </div>
      </div>
      <div class="sa-table-wrap">
        <table class="sa-table">
          <colgroup><col v-for="(width, index) in [40, 30, 30]" :key="index" :style="{ width: width + '%' }" /></colgroup>
          <thead>
            <tr>
              <th>Name</th>
              <th>Created</th>
              <th>Last used</th>
            </tr>
          </thead>
          <TableLoading v-if="isPasskeyLoading" :columns="3" :rows="2" />
          <tbody v-else>
            <tr v-for="passkey in passkeys" :key="passkey.id">
              <td>{{ passkey.name?.trim() || "Unnamed passkey" }}</td>
              <td>{{ formatDate(passkey.created_at) }}</td>
              <td>{{ formatLastUsed(passkey.last_used_at) }}</td>
            </tr>

            <tr v-if="!isPasskeyLoading && !passkeyError && !passkeys.length">
              <td colspan="3" class="muted">No passkeys registered.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="muted passkey-inventory-note">
        Last-used timestamps are recorded after a successful passkey sign-in. Existing passkeys may show “Not
        recorded” until they are used again. Passkey changes are intentionally limited to Account Security.
      </p>
      <div class="actions"><RouterLink class="sa-btn" to="/account/security">Account Security ↗</RouterLink></div>
      <p v-if="passkeyError" class="sa-error" v-app-toast-error>{{ passkeyError }}</p>
    </section>

    <section ref="sessionSection" class="sa-panel">
      <div class="section-title">
        <h2>Sessions and devices</h2>
        <button class="quiet" :disabled="isSessionSaving || isSessionLoading" @click="loadSessions">
          Reload sessions
        </button>
      </div>
      <p class="sa-toolbar-sub">Review and revoke active super admin sessions for this account.</p>
      <div class="sa-table-wrap">
        <table class="sa-table">
          <colgroup><col v-for="(width, index) in [14, 13, 14, 21, 23, 15]" :key="index" :style="{ width: width + '%' }" /></colgroup>
          <thead>
            <tr>
              <th>Device</th>
              <th>Method</th>
              <th>Location</th>
              <th>Region</th>
              <th>Last seen</th>
              <th>Status</th>
            </tr>
          </thead>
          <TableLoading v-if="isSessionLoading" :columns="6" :rows="2" />
          <tbody v-else>
            <tr
              v-for="session in sessions"
              :key="session.id"
              tabindex="0"
              aria-haspopup="dialog"
              @click="device = session"
              @keydown.enter.self.prevent="device = session"
              @keydown.space.prevent="device = session"
            >
              <td>{{ session.device_label || "Unknown device" }}</td>
              <td>{{ formatLoginMethod(session.login_method) }}</td>
              <td>{{ formatLoginLocation(session.login_location) }}</td>
              <td>{{ session.general_location || "Unknown" }}</td>
              <td>{{ formatDate(session.last_seen_at) }}</td>
              <td>{{ session.is_current ? "Current" : "Active" }}</td>
            </tr>

            <tr v-if="!isSessionLoading && !sessionError && !sessions.length">
              <td colspan="6" class="muted">No active sessions found.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="panel-actions">
        <label class="session-select">
          Select session
          <select v-model="selectedSessionId">
            <option value="">Choose a session</option>
            <option v-for="session in removableSessions" :key="session.id" :value="session.id">
              {{ session.device_label || "Unknown device" }} — {{ formatDate(session.last_seen_at) }}
            </option>
          </select>
        </label>
      </div>
      <div class="panel-actions">
        <button
          type="button"
          class="sa-btn"
          :disabled="isSessionSaving || !selectedSessionId"
          @click="revokeSelectedSession"
        >
          Sign out selected session
        </button>
        <button
          type="button"
          class="sa-btn"
          :disabled="isSessionSaving || !removableSessions.length"
          @click="revokeAllOtherSessions"
        >
          Sign out all other sessions
        </button>
      </div>
      <p v-if="sessionError" class="sa-error" v-app-toast-error>{{ sessionError }}</p>
      <p v-if="sessionSuccess" class="sa-notice" v-app-toast-message>{{ sessionSuccess }}</p>
    </section>

    <PlatformDialog v-if="device" :title="device.device_label || 'Unknown device'" @close="device = null">
      <dl>
        <dt>Method</dt>
        <dd>{{ formatLoginMethod(device.login_method) }}</dd>
        <dt>Location</dt>
        <dd>{{ formatLoginLocation(device.login_location) }}</dd>
        <dt>Region</dt>
        <dd>{{ device.general_location || "Unknown" }}</dd>
        <dt>Last seen</dt>
        <dd>{{ formatDate(device.last_seen_at) }}</dd>
        <dt>Status</dt>
        <dd>{{ device.is_current ? "Current" : "Active" }}</dd>
      </dl>
      <template #actions
        ><button @click="device = null">Close</button
        ><button
          class="danger"
          v-if="!device.is_current"
          :disabled="isSessionSaving"
          @click="
            selectedSessionId = device.id;
            device = null;
            revokeSelectedSession();
          "
        >
          Sign out device
        </button></template
      >
    </PlatformDialog>
  </main>
</template>

<script setup lang="ts">
import TableLoading from "../../components/superadmin/TableLoading.vue";
import PlatformDialog from "../../components/superadmin/PlatformDialog.vue";
const device = ref<SuperAdminSessionItem | null>(null);
const keySection = ref<HTMLElement>(),
  sessionSection = ref<HTMLElement>();
import { computed, onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import { authClient } from "../../auth/client";
import { toUserFacingErrorMessage } from "../../services/appErrors";
import { getAuthState } from "../../store/authState";
import {
  listSuperAdminPasskeys,
  listSuperAdminSessions,
  revokeAllSuperAdminSessions,
  revokeSuperAdminSession,
  touchSuperAdminSession,
  type SuperAdminPasskeyItem,
  type SuperAdminSessionItem,
} from "../../services/superOps/sessions";
import { getPasswordResetRedirectUrl } from "../../utils/passwordResetRedirect";

const auth = getAuthState();

const isPasswordResetSending = ref(false);
const passwordResetMessage = ref("");
const passwordResetError = ref("");

const passkeys = ref<SuperAdminPasskeyItem[]>([]);
const isPasskeyLoading = ref(true);
const passkeyError = ref("");

const sessions = ref<SuperAdminSessionItem[]>([]);
const isSessionLoading = ref(true);
const selectedSessionId = ref("");
const isSessionSaving = ref(false);
const sessionError = ref("");
const sessionSuccess = ref("");

const removableSessions = computed(() => sessions.value.filter((session) => !session.is_current));

const formatDate = (value: string | null | undefined) => {
  if (!value) return "Unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString();
};

const formatLastUsed = (value: string | null | undefined) => (value ? formatDate(value) : "Not recorded");

const formatLoginMethod = (value: SuperAdminSessionItem["login_method"]) =>
  value === "password" ? "Password" : value === "passkey" ? "Passkey" : "Unknown";

const formatLoginLocation = (value: SuperAdminSessionItem["login_location"]) =>
  value === "super_auth" ? "Super auth" : value === "super_settings" ? "Settings" : "Unknown";

const loadPasskeys = async () => {
  passkeyError.value = "";
  isPasskeyLoading.value = true;
  try {
    passkeys.value = await listSuperAdminPasskeys();
  } catch (err) {
    passkeyError.value = toUserFacingErrorMessage(err, "Unable to load passkeys.");
  } finally {
    isPasskeyLoading.value = false;
  }
};

const loadSessions = async () => {
  sessionError.value = "";
  isSessionLoading.value = true;
  try {
    sessions.value = await listSuperAdminSessions();
    if (!sessions.value.some((session) => session.id === selectedSessionId.value)) {
      selectedSessionId.value = "";
    }
  } catch (err) {
    sessionError.value = toUserFacingErrorMessage(err, "Unable to load active sessions.");
  } finally {
    isSessionLoading.value = false;
  }
};

const sendPasswordReset = async () => {
  passwordResetMessage.value = "";
  passwordResetError.value = "";
  const email = (auth.email || "").trim();
  if (!email) {
    passwordResetError.value = "No account email found for this session.";
    return;
  }

  isPasswordResetSending.value = true;
  try {
    const redirectTo = getPasswordResetRedirectUrl();
    const { error } = await authClient.requestPasswordReset({ email, redirectTo });
    if (error) throw error;
    passwordResetMessage.value = "Password reset email sent.";
  } catch (err) {
    passwordResetError.value = toUserFacingErrorMessage(err, "Unable to send reset email.");
  } finally {
    isPasswordResetSending.value = false;
  }
};

const revokeSelectedSession = async () => {
  if (!selectedSessionId.value) return;
  sessionError.value = "";
  sessionSuccess.value = "";
  isSessionSaving.value = true;
  try {
    await revokeSuperAdminSession(selectedSessionId.value);
    sessionSuccess.value = "Session revoked.";
    selectedSessionId.value = "";
    await loadSessions();
  } catch (err) {
    sessionError.value = toUserFacingErrorMessage(err, "Unable to revoke session.");
  } finally {
    isSessionSaving.value = false;
  }
};

const revokeAllOtherSessions = async () => {
  sessionError.value = "";
  sessionSuccess.value = "";
  isSessionSaving.value = true;
  try {
    const result = await revokeAllSuperAdminSessions(false);
    sessionSuccess.value = `${result.revoked || 0} session(s) revoked.`;
    selectedSessionId.value = "";
    await loadSessions();
  } catch (err) {
    sessionError.value = toUserFacingErrorMessage(err, "Unable to revoke sessions.");
  } finally {
    isSessionSaving.value = false;
  }
};

onMounted(async () => {
  await Promise.all([
    loadPasskeys(),
    loadSessions(),
    touchSuperAdminSession({ loginMethod: null, loginLocation: "super_settings" }).catch(() => undefined),
  ]);
});
</script>

<style scoped>
.page {
  max-width: 1320px;
  margin: 0 auto;
  padding: 2rem;
}

.panel-actions {
  display: flex;
  gap: 0.5rem;
  margin-top: 1rem;
}

.links-row {
  font-size: 0.85rem;
  margin-top: 0.75rem;
}

.session-select {
  max-width: 28rem;
}

.passkey-inventory-note {
  margin-top: 0.75rem;
}
</style>
