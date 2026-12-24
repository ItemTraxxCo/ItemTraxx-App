<template>
  <main class="page">
    <div class="sa-toolbar">
      <div>
        <h1 class="sa-toolbar-title">Workspace admins</h1>
        <p class="sa-toolbar-sub">
          Manage admin roles, reset credentials, and assign primary admins (workspaces).
        </p>
      </div>
      <button class="sa-btn primary" @click="creating = true"><Glyph name="plus" />New workspace admin</button>
    </div>

    <section class="sa-panel sa-filters compact-filters">
      <label>Search <input v-model="search" placeholder="Search workspace admins" @keyup.enter="load" /></label>
      <label
        >Workspace
        <select :disabled="!!props.scope" v-model="workspaceId" @change="load">
          <option value="all">All workspaces</option>
          <option v-for="w in workspaces" :key="w.id" :value="w.id">{{ w.name }}</option>
        </select>
      </label>
      <select aria-label="Account status" v-model="statusChoice">
        <option value="all">All statuses</option>
        <option value="active">Active</option>
        <option value="inactive">Suspended</option></select
      ><button class="sa-btn" :disabled="loading || saving || stepUpSubmitting" @click="load">Search</button>
    </section>

    <PlatformDialog v-if="creating" form title="New workspace admin" @close="creating = false">
      <form @submit.prevent="create">
        <div class="form-fields">
          <label
            >Workspace
            <select :disabled="!!props.scope" v-model="createWorkspaceId" required>
              <option value="" disabled>Select workspace</option>
              <option v-for="w in workspaces" :key="w.id" :value="w.id">{{ w.name }}</option>
            </select>
          </label>
          <label
            >Email
            <input v-model="email" type="email" required />
          </label>
        </div>
        <div class="panel-actions">
          <button type="button" @click="creating = false">Cancel <kbd>Esc</kbd></button>
          <button type="submit" class="sa-btn primary" :disabled="saving || stepUpSubmitting">
            Create and send setup
          </button>
        </div>
      </form>
    </PlatformDialog>

    <p v-if="message" class="sa-notice" role="status" v-app-toast-message>{{ message }}</p>
    <p v-if="error" class="sa-error" role="alert" v-app-toast-error>{{ error }}</p>

    <PlatformDialog v-if="selectedAccount" :title="selectedAccount.auth_email" @close="selectedAccount = null">
      <dl>
        <dt>Workspace</dt>
        <dd>{{ selectedAccount.workspace_name }}</dd>
        <dt>Status</dt>
        <dd>{{ selectedAccount.is_active ? "Active" : "Suspended" }}</dd>
        <dt>Role</dt>
        <dd>{{ selectedAccount.is_primary_admin ? "Primary" : "Admin" }}</dd>
        <dt>Profile ID</dt>
        <dd>{{ selectedAccount.id }}</dd>
      </dl>
      <div class="actions">
        <button
          class="sa-btn"
          :disabled="saving || stepUpSubmitting || selectedAccount.is_primary_admin"
          @click="toggle(selectedAccount)"
        >
          {{ selectedAccount.is_active ? "Suspend" : "Restore" }}
        </button>
        <button class="sa-btn" :disabled="saving || stepUpSubmitting" @click="reset(selectedAccount)">
          Reset password
        </button>
        <button class="sa-btn" :disabled="saving || stepUpSubmitting" @click="primary(selectedAccount)">
          Make primary
        </button>
      </div>
    </PlatformDialog>
    <div class="sa-table-wrap">
      <table class="sa-table">
        <colgroup><col v-for="(width, index) in [43, 29, 13, 15]" :key="index" :style="{ width: width + '%' }" /></colgroup>
        <thead>
          <tr>
            <th>Email</th>
            <th>Workspace</th>
            <th>Primary</th>
            <th>Status</th>
          </tr>
        </thead>
        <TableLoading v-if="loading" :columns="4" />
        <tbody v-else>
          <tr
            v-for="a in filteredAccounts"
            :key="a.id"
            tabindex="0"
            aria-haspopup="dialog"
            @click="inspect(a)"
            @keydown.enter.self.prevent="inspect(a)"
            @keydown.space.self.prevent="inspect(a)"
          >
            <td>
              <span data-session-replay-mask>{{ a.auth_email }}</span>
            </td>
            <td>{{ a.workspace_name }}</td>
            <td>
              <span class="sa-tag" :class="a.is_primary_admin ? 'ok' : 'info'">{{
                a.is_primary_admin ? "Yes" : "No"
              }}</span>
            </td>
            <td>
              <span class="sa-tag" :class="a.is_active ? 'ok' : 'warn'">{{
                a.is_active ? "Active" : "Suspended"
              }}</span>
            </td>
          </tr>
          <tr v-if="!filteredAccounts.length">
            <td colspan="4" class="muted">No workspace admins found.</td>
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
import {
  createWorkspaceAdmin,
  listWorkspaceAdmins,
  sendWorkspaceAdminReset,
  setWorkspaceAdminStatus,
  type SuperWorkspaceAdmin,
} from "../../services/superWorkspaceAdminService";
import {
  listWorkspaces,
  setPrimaryWorkspaceAdmin,
  type SuperWorkspace,
} from "../../services/superWorkspaceService";

const admins = ref<SuperWorkspaceAdmin[]>([]);
const workspaces = ref<SuperWorkspace[]>([]);
const search = ref("");
const statusChoice = ref("all");
const filteredAccounts = computed(() =>
  admins.value.filter(
    (entry) => statusChoice.value === "all" || (statusChoice.value === "active") === entry.is_active,
  ),
);
const workspaceId = ref(props.scope || "all");
const createWorkspaceId = ref(props.scope || "");
const email = ref("");
const loading = ref(false);
const saving = ref(false);
const message = ref("");
const error = ref("");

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
  error.value = cause instanceof Error ? cause.message : "Workspace Admin action failed.";
});

const run = async (operation: () => Promise<void>, success: string) => {
  saving.value = true;
  message.value = "";
  error.value = "";
  try {
    await operation();
    message.value = success;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Workspace Admin request failed.";
  } finally {
    saving.value = false;
  }
};

type AccountRow = (typeof admins.value)[number];
const selectedAccount = ref<AccountRow | null>(null);
function inspect(entry: AccountRow) {
  selectedAccount.value = { ...entry };
}
const load = async () => {
  selectedAccount.value = null;
  loading.value = true;
  error.value = "";
  try {
    admins.value = await listWorkspaceAdmins(search.value, workspaceId.value);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Unable to load Workspace Admins.";
  } finally {
    loading.value = false;
  }
};

const create = () =>
  requestStepUp(
    {
      title: "Create Workspace Admin",
      message: `Type CONFIRM and enter your super admin password to create an admin for ${workspaces.value.find((workspace) => workspace.id === createWorkspaceId.value)?.name ?? "the selected workspace"} and send the setup email to ${email.value}.`,
      confirmLabel: "Create Admin",
    },
    () =>
      run(async () => {
        await createWorkspaceAdmin(createWorkspaceId.value, email.value);
        creating.value = false;
        email.value = "";
        await load();
      }, "Workspace Admin created and setup email sent."),
  );

const toggle = (admin: SuperWorkspaceAdmin) =>
  requestStepUp(
    {
      title: `${admin.is_active ? "Suspend" : "Restore"} Workspace Admin`,
      message: `Type CONFIRM and enter your super admin password to ${admin.is_active ? "suspend" : "restore"} ${admin.auth_email}.`,
      confirmLabel: admin.is_active ? "Suspend" : "Restore",
    },
    () =>
      run(async () => {
        await setWorkspaceAdminStatus(admin.id, !admin.is_active);
        await load();
      }, "Workspace Admin status updated."),
  );

const reset = (admin: SuperWorkspaceAdmin) =>
  requestStepUp(
    {
      title: "Send Workspace Admin Reset",
      message: `Type CONFIRM and enter your super admin password to send a password reset to ${admin.auth_email}.`,
      confirmLabel: "Send Reset",
    },
    () =>
      run(async () => {
        await sendWorkspaceAdminReset(admin.id);
      }, "Password reset email sent."),
  );

const primary = (admin: SuperWorkspaceAdmin) => {
  requestStepUp(
    {
      title: "Reassign Primary Workspace Admin",
      message: `Type CONFIRM and enter your super admin password to make ${admin.auth_email} the primary admin for ${admin.workspace_name ?? "this workspace"}.`,
      confirmLabel: "Make Primary",
    },
    () =>
      run(async () => {
        await setPrimaryWorkspaceAdmin(admin.workspace_id, admin.id);
        await load();
      }, "Primary Workspace Admin reassigned."),
  );
};

onMounted(async () => {
  try {
    workspaces.value = await listWorkspaces();
    await load();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Unable to load Workspace Admins.";
  }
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

.form-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
  margin-bottom: 0;
}

.form-fields label {
  display: grid;
  gap: 0.35rem;
}

.form-fields input,
.form-fields select {
  font: inherit;
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
}

@media (max-width: 520px) {
  .form-fields {
    grid-template-columns: 1fr;
  }
}
</style>
