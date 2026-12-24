<template>
  <div class="page">
    <div class="sa-toolbar">
      <div>
        <h1 class="sa-toolbar-title">Super admins</h1>
        <p class="sa-toolbar-sub">
          Manage privileged operator accounts with step-up enforcement and last-admin safeguards.
        </p>
      </div>
      <button class="sa-btn primary" @click="creating = true"><Glyph name="plus" />New super admin</button>
    </div>

    <div class="sa-stat-strip" aria-label="Super admin summary">
      <div class="sa-stat">
        <div class="n"><i v-if="isLoading" class="bone" style="width: 38px; height: 20px" /><template v-else>{{ admins.length }}</template></div>
        <div class="l">Total super admins</div>
      </div>
      <div class="sa-stat">
        <div class="n"><i v-if="isLoading" class="bone" style="width: 38px; height: 20px" /><template v-else>{{ activeAdminCount }}</template></div>
        <div class="l">Active</div>
      </div>
      <div class="sa-stat">
        <div class="n"><i v-if="isLoading" class="bone" style="width: 38px; height: 20px" /><template v-else>{{ disabledAdminCount }}</template></div>
        <div class="l">Disabled</div>
      </div>
    </div>

    <div class="section-grid">
      <PlatformDialog
        v-if="creating"
        form
        title="New super admin"
        @close="
          creating = false;
          currentPassword = createPassword = createEmail = '';
        "
      >
        <form class="new-operator" @submit.prevent="handleCreate">
          <label>
            Email
            <input v-model="createEmail" type="email" placeholder="superadmin@itemtraxx.com" />
          </label>
          <label>
            Temporary password
            <input
              v-model="createPassword"
              type="password"
              autocomplete="new-password"
              placeholder="Temporary password"
            />
          </label>
          <label>
            Confirm with your current password
            <input
              v-model="currentPassword"
              type="password"
              autocomplete="current-password"
              data-session-replay-mask
            />
          </label>
          <p class="muted">Your current password confirms this change. The new super admin will have platform-wide access.</p>
          <div class="panel-actions">
            <button
              type="button"
              @click="
                creating = false;
                currentPassword = createPassword = createEmail = '';
              "
            >
              Cancel <kbd>Esc</kbd>
            </button>
            <button type="submit" class="sa-btn primary" :disabled="isSaving">Create Super Admin</button>
          </div>
        </form>
      </PlatformDialog>

      <section class="sa-panel section-card">
        <div class="sa-filters compact-filters">
          <label>Search <input v-model="search" type="text" placeholder="Search super admins" /></label>
          <select aria-label="Account status" v-model="statusChoice">
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Disabled</option></select
          ><button type="button" class="sa-btn" @click="loadAdmins">Search</button>
        </div>

        <p v-if="error && !isLoading" class="sa-error" v-app-toast-error="{ suppressMessage: toastMessage }">{{ error }}</p>
        <div v-else class="sa-table-wrap">
          <table class="sa-table">
            <colgroup><col v-for="(width, index) in [50, 22, 28]" :key="index" :style="{ width: width + '%' }" /></colgroup>
            <thead>
              <tr>
                <th>Email</th>
                <th>Status</th>
                <th>Created</th>
              </tr>
            </thead>
            <TableLoading v-if="isLoading" :columns="3" />
            <tbody v-else>
              <tr
                v-for="admin in filteredAccounts"
                :key="admin.id"
                tabindex="0"
                aria-haspopup="dialog"
                @click="openEditModal(admin)"
                @keydown.enter.self.prevent="openEditModal(admin)"
                @keydown.space.self.prevent="openEditModal(admin)"
              >
                <td>
                  <span data-session-replay-mask>{{ admin.auth_email }}</span>
                </td>
                <td>
                  <span class="sa-tag" :class="admin.is_active ? 'ok' : 'critical'">{{
                    admin.is_active ? "active" : "disabled"
                  }}</span>
                </td>
                <td>{{ formatDate(admin.created_at) }}</td>
              </tr>
              <tr v-if="filteredAccounts.length === 0">
                <td colspan="3" class="muted">No super admins found.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <PlatformDialog wide v-if="editModalVisible" @close="closeEditModal" title="Edit Super Admin">
      <form class="form" @submit.prevent="saveEditEmail">
        <label>
          Email
          <input v-model="editEmail" type="email" placeholder="superadmin@itemtraxx.com" />
        </label>
        <div class="panel-actions">
          <button type="submit" class="sa-btn primary" :disabled="isSaving || stepUpSubmitting">Save Email</button>
          <button type="button" class="sa-btn" :disabled="isSaving || stepUpSubmitting" @click="sendEditReset">
            Send Reset Link
          </button>
          <button type="button" class="sa-btn" :disabled="isSaving || stepUpSubmitting" @click="toggleEditStatus">
            {{ editTarget?.is_active ? "Disable" : "Enable" }}
          </button>
          <button type="button" class="sa-btn" @click="closeEditModal">Cancel</button>
        </div>
      </form>
    </PlatformDialog>

    <div v-if="toastMessage" class="toast">
      <div class="toast-title">{{ toastTitle }}</div>
      <div class="toast-body" data-session-replay-mask>{{ toastMessage }}</div>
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
  </div>
</template>

<script setup lang="ts">
import TableLoading from "../../components/superadmin/TableLoading.vue";
import Glyph from "../../components/manager/Glyph.vue";
const creating = ref(new URLSearchParams(window.location.search).get("create") === "1");
import PlatformDialog from "../../components/superadmin/PlatformDialog.vue";
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import StepUpModal from "../../components/StepUpModal.vue";
import { useSuperAdminStepUp } from "../../composables/useSuperAdminStepUp";
import { handleSuperAdminUnauthorized, isUnauthorizedError } from "../../services/authErrorHandling";
import { toUserFacingErrorMessage } from "../../services/appErrors";
import {
  createSuperAdmin,
  listSuperAdmins,
  sendSuperAdminReset,
  setSuperAdminStatus,
  updateSuperAdminEmail,
  type SuperAdminAccount,
} from "../../services/superAdminService";
import { verifySuperAdminPassword } from "../../services/superOps/sessions";

const router = useRouter();
const admins = ref<SuperAdminAccount[]>([]);
const isLoading = ref(false);
const isSaving = ref(false);
const error = ref("");
const search = ref("");
const statusChoice = ref("all");
const filteredAccounts = computed(() =>
  admins.value.filter(
    (entry) => statusChoice.value === "all" || (statusChoice.value === "active") === entry.is_active,
  ),
);
const createEmail = ref("");
const createPassword = ref("");
const currentPassword = ref("");
const toastTitle = ref("");
const toastMessage = ref("");
const editModalVisible = ref(false);
const editTarget = ref<SuperAdminAccount | null>(null);
const editEmail = ref("");
const activeAdminCount = computed(() => admins.value.filter((admin) => admin.is_active).length);
const disabledAdminCount = computed(() => admins.value.filter((admin) => !admin.is_active).length);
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
  showToast(
    "Action failed",
    toUserFacingErrorMessage(cause, "Unable to verify or complete this Super Admin action."),
  );
});

const formatDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString();
};

const loadAdmins = async () => {
  isLoading.value = true;
  error.value = "";
  try {
    admins.value = await listSuperAdmins(search.value.trim());
  } catch (err) {
    if (isUnauthorizedError(err)) {
      error.value = "Your session expired. Sign in again.";
      await handleSuperAdminUnauthorized(router);
      return;
    }
    error.value = toUserFacingErrorMessage(err, "Unable to load super admins.");
  } finally {
    isLoading.value = false;
  }
};

const handleCreate = async () => {
  if (!createEmail.value.trim() || !createPassword.value.trim() || !currentPassword.value) {
    showToast("Invalid input", "Enter the new account details and confirm with your current password.");
    return;
  }

  isSaving.value = true;
  const confirmationPassword = currentPassword.value;
  currentPassword.value = "";
  try {
    await verifySuperAdminPassword(confirmationPassword);
    const created = await createSuperAdmin({
      auth_email: createEmail.value.trim().toLowerCase(),
      password: createPassword.value,
    });
    admins.value = [created, ...admins.value];
    creating.value = false;
    createEmail.value = "";
    createPassword.value = "";
    showToast("Super admin created", `${created.auth_email} was created.`);
  } catch (err) {
    showToast("Create failed", toUserFacingErrorMessage(err, "Unable to create super admin."));
  } finally {
    isSaving.value = false;
  }
};

const openEditModal = (admin: SuperAdminAccount) => {
  editTarget.value = admin;
  editEmail.value = admin.auth_email;
  editModalVisible.value = true;
};

const closeEditModal = () => {
  editModalVisible.value = false;
  editTarget.value = null;
  editEmail.value = "";
};

const toggleEditStatus = () => {
  if (!editTarget.value) return;
  const current = editTarget.value;
  const nextStatus = !current.is_active;
  requestStepUp(
    {
      title: `${nextStatus ? "Enable" : "Disable"} Super Admin`,
      message: `Type CONFIRM and enter your super admin password to ${nextStatus ? "enable" : "disable"} ${current.auth_email}.`,
      confirmLabel: nextStatus ? "Enable" : "Disable",
    },
    async () => {
      const updated = await setSuperAdminStatus({
        id: current.id,
        is_active: nextStatus,
      });
      admins.value = admins.value.map((item) => (item.id === updated.id ? updated : item));
      editTarget.value = updated;
      editEmail.value = updated.auth_email;
      showToast(
        nextStatus ? "Super admin enabled" : "Super admin disabled",
        `${updated.auth_email} is now ${nextStatus ? "active" : "disabled"}.`,
      );
    },
  );
};

const sendEditReset = () => {
  if (!editTarget.value) return;
  const current = editTarget.value;
  requestStepUp(
    {
      title: "Send Super Admin Reset",
      message: `Type CONFIRM and enter your super admin password to send a password reset to ${current.auth_email}.`,
      confirmLabel: "Send Reset",
    },
    async () => {
      await sendSuperAdminReset({ auth_email: current.auth_email });
      showToast("Reset sent", `Password reset flow triggered for ${current.auth_email}.`);
    },
  );
};

const saveEditEmail = () => {
  if (!editTarget.value) return;
  const nextEmail = editEmail.value.trim().toLowerCase();
  if (!nextEmail) {
    showToast("Invalid input", "Enter an email address.");
    return;
  }
  const current = editTarget.value;
  requestStepUp(
    {
      title: "Update Super Admin Email",
      message: `Type CONFIRM and enter your super admin password to change ${current.auth_email} to ${nextEmail}.`,
      confirmLabel: "Save Email",
    },
    async () => {
      const updated = await updateSuperAdminEmail({
        id: current.id,
        auth_email: nextEmail,
      });
      admins.value = admins.value.map((item) => (item.id === updated.id ? updated : item));
      editTarget.value = updated;
      editEmail.value = updated.auth_email;
      showToast("Super admin updated", "Super admin email was updated.");
    },
  );
};

onMounted(() => {
  void loadAdmins();
});
</script>

<style scoped>
.page-nav-left {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-bottom: 0.5rem;
}

.section-grid {
  display: grid;
  grid-template-columns: minmax(300px, 340px) minmax(0, 1fr);
  gap: 1rem;
  align-items: start;
}

.section-card {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.section-heading h2 {
  margin: 0;
}

.section-heading p {
  margin: 0.35rem 0 0;
}

.panel-actions {
  display: flex;
  gap: 0.5rem;
  margin-top: 1rem;
  flex-wrap: wrap;
}

@media (max-width: 900px) {
  .section-grid {
    grid-template-columns: 1fr;
  }
}
</style>
