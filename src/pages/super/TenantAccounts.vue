<template>
  <main class="page">
    <div class="sa-toolbar">
      <div>
        <h1 class="sa-toolbar-title">Tenant accounts</h1>
        <p class="sa-toolbar-sub">Manage checkout-desk accounts across every workspace.</p>
      </div>
      <button class="sa-btn primary" @click="creating = true"><Glyph name="plus" />New tenant account</button>
    </div>

    <section class="sa-panel sa-filters compact-filters">
      <label
        >Search <input v-model="search" placeholder="Search tenant accounts" @keyup.enter="loadWithStepUp"
      /></label>
      <label
        >Workspace
        <select :disabled="!!props.scope" v-model="workspaceId" @change="loadWithStepUp">
          <option value="all">All workspaces</option>
          <option v-for="workspace in workspaces" :key="workspace.id" :value="workspace.id">
            {{ workspace.name }}
          </option>
        </select>
      </label>
      <select aria-label="Account status" v-model="statusChoice">
        <option value="all">All statuses</option>
        <option value="active">Active</option>
        <option value="inactive">Suspended</option></select
      ><button class="sa-btn" :disabled="loading || stepUpSubmitting" @click="loadWithStepUp">Search</button>
    </section>

    <PlatformDialog v-if="creating" form title="New tenant account" @close="creating = false">
      <form @submit.prevent="create">
        <label>Workspace<select :disabled="!!props.scope" v-model="createWorkspaceId" required>
          <option value="" disabled>Select workspace</option>
          <option v-for="workspace in workspaces" :key="workspace.id" :value="workspace.id">
            {{ workspace.name }}
          </option>
        </select></label>
        <label>Email<input v-model="createEmail" data-session-replay-mask type="email" required /></label>
        <div class="panel-actions">
          <button type="button" @click="creating = false; ">Cancel <kbd>Esc</kbd></button>
          <button class="sa-btn primary" :disabled="saving || stepUpSubmitting">Create and send setup</button>
        </div>
      </form>
    </PlatformDialog>

    <p v-if="message" class="sa-notice" role="status" data-session-replay-mask v-app-toast-message>
      {{ message }}
    </p>
    <p v-if="error" class="sa-error" role="alert" v-app-toast-error>{{ error }}</p>

    <PlatformDialog v-if="selectedAccount" :title="selectedAccount.auth_email" @close="selectedAccount = null">
      <dl>
        <dt>Workspace</dt>
        <dd>{{ selectedAccount.workspace_name }}</dd>
        <dt>Status</dt>
        <dd>{{ selectedAccount.is_active ? "Active" : "Suspended" }}</dd>
      </dl>
      <label
        >Sign-in email<input
          v-model="selectedAccount.auth_email"
          data-session-replay-mask type="email"
          :aria-label="`Email for ${selectedAccount.workspace_name}`"
      /></label>
      <div class="actions">
        <button
          class="sa-btn"
          :disabled="saving || stepUpSubmitting || emailUnchanged(selectedAccount)"
          @click="saveEmail(selectedAccount)"
        >
          Save email
        </button>
        <button class="sa-btn" :disabled="saving || stepUpSubmitting" @click="toggle(selectedAccount)">
          {{ selectedAccount.is_active ? "Suspend" : "Restore" }}
        </button>
        <button class="sa-btn" :disabled="saving || stepUpSubmitting" @click="reset(selectedAccount)">
          Reset password
        </button>
        <button class="sa-btn danger" :disabled="saving || stepUpSubmitting" @click="remove(selectedAccount)">
          Remove
        </button>
      </div>
    </PlatformDialog>
    <div class="sa-table-wrap">
      <table class="sa-table">
        <colgroup><col v-for="(width, index) in [48, 35, 17]" :key="index" :style="{ width: width + '%' }" /></colgroup>
        <thead>
          <tr>
            <th>Email</th>
            <th>Workspace</th>
            <th>Status</th>
          </tr>
        </thead>
        <TableLoading v-if="loading" :columns="3" />
        <tbody v-else>
          <tr
            v-for="account in filteredAccounts"
            :key="account.id"
            tabindex="0"
            aria-haspopup="dialog"
            @click="inspect(account)"
            @keydown.enter.self.prevent="inspect(account)"
            @keydown.space.self.prevent="inspect(account)"
          >
            <td data-session-replay-mask>{{ account.auth_email }}</td>
            <td>{{ account.workspace_name }}</td>
            <td>
              <span class="sa-tag" :class="account.is_active ? 'ok' : 'warn'">
                {{ account.is_active ? "Active" : "Suspended" }}
              </span>
            </td>
          </tr>
          <tr v-if="hasLoaded && !loading && !filteredAccounts.length">
            <td colspan="3">No Tenant Accounts found.</td>
          </tr>
        </tbody>
      </table>
    </div>

    <StepUpModal
      :visible="stepUpVisible"
      :title="stepUpTitle"
      :message="stepUpMessage"
      :confirm-label="stepUpConfirmLabel"
      :busy="stepUpSubmitting"
      :error="stepUpError"
      @cancel="cancelStepUp"
      @confirm="confirmStepUp"
    />
  </main>
</template>

<script setup lang="ts">
import TableLoading from "../../components/superadmin/TableLoading.vue";
import Glyph from "../../components/manager/Glyph.vue";
const props = defineProps<{ scope?: string }>();
const creating = ref(!props.scope && new URLSearchParams(window.location.search).get("create") === "1");
import PlatformDialog from "../../components/superadmin/PlatformDialog.vue";
import { computed, onMounted, ref } from "vue";

import StepUpModal from "../../components/StepUpModal.vue";
import { useSuperAdminStepUp } from "../../composables/useSuperAdminStepUp";
import { listWorkspaces, type SuperWorkspace } from "../../services/superWorkspaceService";
import {
  createTenantAccount,
  listTenantAccounts,
  removeTenantAccount,
  sendTenantAccountReset,
  setTenantAccountStatus,
  updateTenantAccountEmail,
  type SuperTenantAccount,
} from "../../services/superTenantAccountService";

const accounts = ref<SuperTenantAccount[]>([]);
const workspaces = ref<SuperWorkspace[]>([]);
const search = ref("");
const statusChoice = ref("all");
const filteredAccounts = computed(() =>
  accounts.value.filter(
    (entry) => statusChoice.value === "all" || (statusChoice.value === "active") === entry.is_active,
  ),
);
const workspaceId = ref(props.scope || "all");
const createWorkspaceId = ref(props.scope || "");
const createEmail = ref("");
const loading = ref(false);
const hasLoaded = ref(false);
const saving = ref(false);
const message = ref("");
const error = ref("");
const savedEmails = ref<Record<string, string>>({});

const {
  visible: stepUpVisible,
  title: stepUpTitle,
  message: stepUpMessage,
  confirmLabel: stepUpConfirmLabel,
  error: stepUpError,
  isSubmitting: stepUpSubmitting,
  request: requestStepUp,
  cancel: cancelStepUp,
  confirm: confirmStepUp,
} = useSuperAdminStepUp((cause) => {
  error.value = cause instanceof Error ? cause.message : "Tenant Account action failed.";
});

const normalizeEmail = (value: string) => value.trim().toLowerCase();
const emailUnchanged = (account: SuperTenantAccount) =>
  normalizeEmail(account.auth_email) === savedEmails.value[account.id];

const run = async (operation: () => Promise<void>) => {
  saving.value = true;
  message.value = "";
  error.value = "";
  try {
    await operation();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Tenant Account request failed.";
  } finally {
    saving.value = false;
  }
};
type AccountRow = (typeof accounts.value)[number];
const selectedAccount = ref<AccountRow | null>(null);
function inspect(entry: AccountRow) {
  selectedAccount.value = { ...entry };
}
const load = async () => {
  selectedAccount.value = null;
  loading.value = true;
  error.value = "";
  try {
    accounts.value = await listTenantAccounts(search.value, workspaceId.value);
    hasLoaded.value = true;
    savedEmails.value = Object.fromEntries(
      accounts.value.map((account) => [account.id, normalizeEmail(account.auth_email)]),
    );
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Unable to load Tenant Accounts.";
  } finally {
    loading.value = false;
  }
};
const loadWithStepUp = () =>
  requestStepUp(
    {
      title: "Load Tenant Accounts",
      message: "Type CONFIRM and enter your Super Admin password to view tenant account and workspace records.",
      confirmLabel: "Load Accounts",
    },
    async () => {
      workspaces.value = await listWorkspaces();
      await load();
    },
  );
const create = () =>
  requestStepUp(
    {
      title: "Create Tenant Account",
      message: `Type CONFIRM and enter your super admin password to create a Tenant Account for ${workspaces.value.find((workspace) => workspace.id === createWorkspaceId.value)?.name ?? "the selected workspace"} and send the setup email to ${createEmail.value}.`,
      confirmLabel: "Create Account",
    },
    () =>
      run(async () => {
        await createTenantAccount(createWorkspaceId.value, createEmail.value);
        creating.value = false;
        createEmail.value = "";
        message.value = "Tenant Account created and setup email sent.";
        await load();
      }),
  );
const saveEmail = (account: SuperTenantAccount) =>
  requestStepUp(
    {
      title: "Update Tenant Account Email",
      message: `Type CONFIRM and enter your super admin password to change ${savedEmails.value[account.id]} to ${normalizeEmail(account.auth_email)}.`,
      confirmLabel: "Save Email",
    },
    () =>
      run(async () => {
        await updateTenantAccountEmail(account.id, account.auth_email);
        message.value = "Tenant Account email updated.";
        await load();
      }),
  );
const toggle = (account: SuperTenantAccount) =>
  requestStepUp(
    {
      title: `${account.is_active ? "Suspend" : "Restore"} Tenant Account`,
      message: `Type CONFIRM and enter your super admin password to ${account.is_active ? "suspend" : "restore"} ${account.auth_email}.`,
      confirmLabel: account.is_active ? "Suspend" : "Restore",
    },
    () =>
      run(async () => {
        await setTenantAccountStatus(account.id, !account.is_active);
        await load();
      }),
  );
const reset = (account: SuperTenantAccount) =>
  requestStepUp(
    {
      title: "Send Tenant Account Reset",
      message: `Type CONFIRM and enter your super admin password to send a password reset to ${account.auth_email}.`,
      confirmLabel: "Send Reset",
    },
    () =>
      run(async () => {
        await sendTenantAccountReset(account.id);
        message.value = `Password reset sent to ${account.auth_email}.`;
      }),
  );
const remove = (account: SuperTenantAccount) => {
  requestStepUp(
    {
      title: "Remove Tenant Account",
      message: `Type CONFIRM and enter your super admin password to remove ${account.auth_email}. Their active sessions will be revoked.`,
      confirmLabel: "Remove Account",
    },
    () =>
      run(async () => {
        await removeTenantAccount(account.id);
        message.value = "Tenant Account removed.";
        await load();
      }),
  );
};

onMounted(async () => {
  loading.value = true;
  error.value = "";
  try {
    workspaces.value = await listWorkspaces();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Unable to load workspaces.";
  } finally {
    loading.value = false;
  }
  if (!error.value) await load();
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

.sa-panel form {
  display: flex;
  gap: 0.75rem;
  align-items: flex-end;
  flex-wrap: wrap;
}

.sa-panel form select,
.sa-panel form input {
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
}

.sa-table td input {
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
}
</style>
