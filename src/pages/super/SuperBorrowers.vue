<template>
  <main class="page">
    <div class="sa-toolbar">
      <div>
        <h1 class="sa-toolbar-title">Borrowers</h1>
        <p class="sa-toolbar-sub">Cross-workspace borrower management.</p>
      </div>
    </div>

    <PlatformDialog v-if="record" title="Borrower metadata" @close="recordId = ''"
      ><dl>
        <dt>Record ID</dt>
        <dd>
          <code>{{ record.id }}</code>
        </dd>
        <dt>Workspace</dt>
        <dd>{{ workspaceNameById.get(record.workspace_id) || record.workspace_id }}</dd>
        <dt>Access mode</dt>
        <dd>{{ record.access_mode }}</dd>
        <dt>Created</dt>
        <dd>{{ new Date(record.created_at).toLocaleString() }}</dd>
      </dl></PlatformDialog
    >
    <SuperJitAccessBar
      :workspaces="workspaces"
      :default-workspace-id="workspaceFilter"
      @ticket-granted="handleJitGranted"
      @ticket-cleared="handleJitCleared"
    />

    <PlatformDialog v-if="creating" form title="New borrower" @close="creating = false">
      <p v-if="!hasBreakGlassForForm" class="muted">Break-glass JIT ticket required to create borrowers.</p>
      <form class="form" @submit.prevent="handleCreate">
        <label
          >Workspace<select :disabled="!!props.scope" v-model="formWorkspaceId">
            <option value="">Select workspace</option>
            <option v-for="t in workspaces" :key="t.id" :value="t.id">{{ t.name }}</option>
          </select></label
        >
        <template v-if="encryptedMode === true">
          <fieldset class="name-format">
            <legend>Name format</legend>
            <label><input v-model="nameMode" type="radio" value="split" /> First &amp; last name</label
            ><label><input v-model="nameMode" type="radio" value="free" /> Single name</label>
          </fieldset>
          <label
            >{{ nameMode === "split" ? "First Name" : "Name / Identifier"
            }}<input v-model="firstName" type="text" maxlength="100" required
          /></label>
          <label v-if="nameMode === 'split'"
            >Last Name<input v-model="lastName" type="text" maxlength="100"
          /></label>
          <label
            >Borrower ID<input v-model="borrowerId" type="text" maxlength="32" pattern="[A-Za-z0-9]+" required
          /></label>
          <label>Email<input v-model="email" type="email" maxlength="254" /></label>
        </template>
        <template v-else-if="encryptedMode === false">
          <label>
            Username
            <input
              v-model="previewUsername"
              type="text"
              readonly
              title="If you need to change this, contact support."
            />
          </label>
          <label>
            Borrower ID
            <input
              v-model="previewBorrowerId"
              type="text"
              readonly
              title="If you need to change this, contact support."
            />
          </label>
        </template>
        <div class="panel-actions">
          <button type="button" @click="creating = false">Cancel <kbd>Esc</kbd></button>
          <button v-if="encryptedMode === false" type="button" class="sa-btn" @click="regenerateIdentity">
            Regenerate
          </button>
          <button type="submit" class="sa-btn primary" :disabled="isSaving || encryptedMode === null">
            Create
          </button>
        </div>
      </form>
    </PlatformDialog>

    <section class="sa-panel">
      <div class="sa-filters compact-filters">
        <label
          >Workspace
          <select
            :disabled="!!props.scope"
            aria-label="Workspace"
            v-model="workspaceFilter"
            @change="loadBorrowers"
          >
            <option value="all">All workspaces</option>
            <option v-for="t in workspaces" :key="t.id" :value="t.id">{{ t.name }}</option>
          </select></label
        >
        <label
          >Search
          <input
            v-model="search"
            @keyup.enter="loadBorrowers"
            type="search"
            :placeholder="hasJitReadForFilter ? 'Username or ID' : 'Search metadata'"
        /></label>
        <button type="button" class="sa-btn" @click="loadBorrowers">Search</button>
      </div>
      <div class="panel-actions inventory-actions">
        <i v-if="isLoading" class="bone" style="width: 210px" />
        <span class="muted" v-else-if="!hasJitReadForFilter"
          >{{ matchingMetadata.length }} records · Break-glass required for changes</span
        >
        <button type="button" class="sa-btn" :disabled="isLoading || !hasJitReadForFilter" @click="exportCsv">
          Export CSV
        </button>
        <button type="button" class="sa-btn" :disabled="isLoading || !hasJitReadForFilter" @click="exportPdf">
          Export PDF
        </button>
        <button class="sa-btn primary" @click="creating = true"><Glyph name="plus" />New borrower</button>
      </div>
      <p v-if="error && !isLoading" class="sa-error" role="alert">{{ error }} <button class="sa-btn" @click="initialize">Retry</button></p>
      <div v-else-if="!hasJitReadForFilter" class="sa-table-wrap">
        <table class="sa-table">
          <colgroup><col v-for="(width, index) in [38, 25, 14, 23]" :key="index" :style="{ width: width + '%' }" /></colgroup>
          <thead>
            <tr>
              <th>Record ID</th>
              <th>Workspace</th>
              <th>Access Mode</th>
              <th>Created</th>
            </tr>
          </thead>
          <TableLoading v-if="isLoading" :columns="4" />
          <tbody v-else>
            <tr
              v-for="row in matchingMetadata"
              :key="row.id"
              tabindex="0"
              aria-haspopup="dialog"
              @click="recordId = row.id"
              @keydown.enter.self.prevent="recordId = row.id"
              @keydown.space.prevent="recordId = row.id"
            >
              <td>
                <code>{{ row.id }}</code>
              </td>
              <td>{{ workspaceNameById.get(row.workspace_id) || row.workspace_id }}</td>
              <td>{{ row.access_mode }}</td>
              <td>{{ new Date(row.created_at).toLocaleString() }}</td>
            </tr>
            <tr v-if="!matchingMetadata.length">
              <td colspan="4" class="muted">No matching records.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="sa-table-wrap">
        <table class="sa-table">
          <colgroup><col v-for="(width, index) in [36, 35, 29]" :key="index" :style="{ width: width + '%' }" /></colgroup>
          <thead>
            <tr>
              <th>Username</th>
              <th>Workspace</th>
              <th>Borrower ID</th>
            </tr>
          </thead>
          <TableLoading v-if="isLoading" :columns="3" />
          <tbody v-else>
            <tr
              v-for="item in borrowers"
              :key="item.id"
              tabindex="0"
              aria-haspopup="dialog"
              @click="startEdit(item)"
              @keydown.enter.self.prevent="startEdit(item)"
              @keydown.space.prevent="startEdit(item)"
            >
              <td data-session-replay-mask>{{ item.username }}</td>
              <td>{{ workspaceNameById.get(item.workspace_id) || item.workspace_id }}</td>
              <td data-session-replay-mask>{{ item.borrower_id }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <PlatformDialog v-if="editItem" form title="Edit Borrower" @close="cancelEdit">
      <p class="muted">Borrower identifiers are locked. If you need to change them, contact support.</p>
      <form class="form">
        <label>
          Username
          <input
            v-model="editUsername"
            type="text"
            readonly
            title="If you need to change this, contact support."
          />
        </label>
        <label>
          Borrower ID
          <input
            v-model="editBorrowerId"
            type="text"
            readonly
            title="If you need to change this, contact support."
          />
        </label>
        <div class="panel-actions">
          <button type="button" class="sa-btn danger" @click="requestDelete(editItem)">Delete</button
          ><button type="button" class="sa-btn" @click="cancelEdit">Close</button>
        </div>
      </form>
    </PlatformDialog>

    <div v-if="toastMessage" class="toast">
      <div class="toast-title">{{ toastTitle }}</div>
      <div class="toast-body">{{ toastMessage }}</div>
    </div>

    <StepUpModal
      :visible="stepUpVisible"
      title="Delete Borrower"
      :message="stepUpMessage"
      confirm-label="Delete"
      @cancel="closeStepUp"
      @confirm="confirmDelete"
    />
  </main>
</template>

<script setup lang="ts">
import TableLoading from "../../components/superadmin/TableLoading.vue";
import Glyph from "../../components/manager/Glyph.vue";
const props = defineProps<{ scope?: string; currentWorkspace?: SuperWorkspace }>();
const creating = ref(!props.scope && new URLSearchParams(window.location.search).get("create") === "1");
import PlatformDialog from "../../components/superadmin/PlatformDialog.vue";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import StepUpModal from "../../components/StepUpModal.vue";
import SuperJitAccessBar from "../../components/SuperJitAccessBar.vue";
import { handleSuperAdminUnauthorized, isUnauthorizedError } from "../../services/authErrorHandling";
import {
  createSuperBorrower,
  deleteSuperBorrower,
  getSuperBorrowerEncryptionMode,
  listSuperBorrowerMetadata,
  listSuperBorrowers,
  type SuperBorrowerItem,
  type SuperBorrowerMetadataItem,
} from "../../services/superBorrowerService";
import {
  listWorkspaces as listWorkspaces,
  type SuperWorkspace as SuperWorkspace,
} from "../../services/superWorkspaceService";
import { exportRowsToCsv, exportRowsToPdf } from "../../services/exportService";
import { generateBorrowerIdentity } from "../../utils/borrowerIdentity";
import { toUserFacingErrorMessage } from "../../services/appErrors";
import { getAuthState } from "../../store/authState";
import {
  getActiveJitTokenForWorkspace,
  useActiveJitSession,
  type JitTicketScope,
} from "../../store/jitAccessState";

const router = useRouter();
const authState = getAuthState();
const { activeJitSession } = useActiveJitSession();
let sessionVersion = 0;
const workspaces = ref<SuperWorkspace[]>([]);
const borrowers = ref<SuperBorrowerItem[]>([]);
const metadataRows = ref<SuperBorrowerMetadataItem[]>([]);
const workspaceFilter = ref(props.scope || "all");
const search = ref("");
const isLoading = ref(false);
const isSaving = ref(false);
const error = ref("");
const formWorkspaceId = ref(props.scope || "");
const encryptedMode = ref<boolean | null>(null);
let modeVersion = 0;
const nameMode = ref<"split" | "free">("split");
const firstName = ref("");
const lastName = ref("");
const borrowerId = ref("");
const email = ref("");
const previewUsername = ref("");
const previewBorrowerId = ref("");
const editItem = ref<SuperBorrowerItem | null>(null);
const editUsername = ref("");
const editBorrowerId = ref("");
const toastTitle = ref("");
const toastMessage = ref("");
const stepUpVisible = ref(false);
const stepUpMessage = ref("");
const deleteTarget = ref<SuperBorrowerItem | null>(null);
let toastTimer: number | null = null;

const workspaceNameById = computed(() => new Map(workspaces.value.map((t) => [t.id, t.name])));
const hasJitReadForFilter = computed(() => {
  void activeJitSession.value;
  return (
    workspaceFilter.value !== "all" && Boolean(getActiveJitTokenForWorkspace(workspaceFilter.value, "read_only"))
  );
});
const hasBreakGlassForForm = computed(() => {
  void activeJitSession.value;
  return Boolean(formWorkspaceId.value && getActiveJitTokenForWorkspace(formWorkspaceId.value, "break_glass"));
});

const recordId = ref("");
const matchingMetadata = computed(() =>
  metadataRows.value.filter((row) => {
    const workspace = workspaceNameById.value.get(row.workspace_id) || row.workspace_id;
    const data = [row.id, workspace, row.created_at, row.access_mode];
    return data.join(" ").toLowerCase().includes(search.value.trim().toLowerCase());
  }),
);
const record = computed(() => matchingMetadata.value.find((row) => row.id === recordId.value));
const handleJitGranted = async (payload: { workspaceId: string; scope: JitTicketScope }) => {
  if (props.scope && payload.workspaceId !== props.scope) return;
  workspaceFilter.value = payload.workspaceId;
  if (payload.scope === "break_glass" && !formWorkspaceId.value) {
    formWorkspaceId.value = payload.workspaceId;
  }
  await loadBorrowers();
};

const handleJitCleared = async () => {
  recordId.value = "";
  borrowers.value = [];
  editItem.value = null;
  editUsername.value = "";
  editBorrowerId.value = "";
  await loadBorrowers();
};

const regenerateIdentity = () => {
  const identity = generateBorrowerIdentity();
  previewUsername.value = identity.username;
  previewBorrowerId.value = identity.borrowerId;
};

const showToast = (title: string, message: string) => {
  toastTitle.value = title;
  toastMessage.value = message;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastTitle.value = "";
    toastMessage.value = "";
    toastTimer = null;
  }, 4000);
};

const loadTenants = async () => {
  if (props.currentWorkspace && props.currentWorkspace.id === props.scope) {
    workspaces.value = [props.currentWorkspace];
    return true;
  }
  const version = sessionVersion;
  try {
    const rows = await listWorkspaces("", "all");
    if (version === sessionVersion) workspaces.value = rows.filter((w) => !props.scope || w.id === props.scope);
    return true;
  } catch (err) {
    if (version !== sessionVersion) return;
    if (isUnauthorizedError(err)) {
      error.value = "Your session expired. Sign in again.";
      await handleSuperAdminUnauthorized(router);
      return;
    }
    error.value = toUserFacingErrorMessage(err, "Unable to load workspaces.");
    return false;
  }
};

const loadBorrowers = async () => {
  const version = sessionVersion;
  isLoading.value = true;
  error.value = "";
  try {
    if (!hasJitReadForFilter.value) {
      borrowers.value = [];
      const rows = await listSuperBorrowerMetadata(workspaceFilter.value);
      if (version !== sessionVersion) return;
      metadataRows.value = rows;
      return;
    }
    const rows = await listSuperBorrowers(workspaceFilter.value, search.value.trim());
    if (version !== sessionVersion) return;
    borrowers.value = [...rows].sort((a, b) =>
      a.username.localeCompare(b.username, undefined, { sensitivity: "base", numeric: true }),
    );
  } catch (err) {
    if (version !== sessionVersion) return;
    if (isUnauthorizedError(err)) {
      error.value = "Your session expired. Sign in again.";
      await handleSuperAdminUnauthorized(router);
      return;
    }
    error.value = toUserFacingErrorMessage(err, "Unable to load borrowers.");
  } finally {
    if (version === sessionVersion) isLoading.value = false;
  }
};

const exportCsv = () => {
  exportRowsToCsv(
    `super-borrowers-${new Date().toISOString().slice(0, 10)}.csv`,
    ["workspace", "username", "borrower_id"],
    borrowers.value.map((item) => ({
      workspace: workspaceNameById.value.get(item.workspace_id) || item.workspace_id,
      username: item.username,
      borrower_id: item.borrower_id,
    })),
  );
};

const exportPdf = async () => {
  await exportRowsToPdf(
    `super-borrowers-${new Date().toISOString().slice(0, 10)}.pdf`,
    "Super Borrowers Export",
    ["workspace", "username", "borrower_id"],
    borrowers.value.map((item) => ({
      workspace: workspaceNameById.value.get(item.workspace_id) || item.workspace_id,
      username: item.username,
      borrower_id: item.borrower_id,
    })),
  );
};

const handleCreate = async () => {
  const version = sessionVersion;
  if (!formWorkspaceId.value) {
    showToast("Invalid input", "Tenant is required.");
    return;
  }
  if (encryptedMode.value === null) return;
  if (encryptedMode.value && (!firstName.value.trim() || !/^[a-z0-9]{1,32}$/i.test(borrowerId.value.trim()))) {
    showToast("Invalid input", "Name and alphanumeric borrower ID are required.");
    return;
  }
  isSaving.value = true;
  try {
    const created = await createSuperBorrower({
      workspace_id: formWorkspaceId.value,
      ...(encryptedMode.value
        ? {
            first_name: firstName.value.trim(),
            last_name: nameMode.value === "split" ? lastName.value.trim() || null : null,
            borrower_id: borrowerId.value.trim(),
            email: email.value.trim() || null,
          }
        : { username: previewUsername.value, borrower_id: previewBorrowerId.value }),
    });
    if (version !== sessionVersion) return;
    borrowers.value = [created, ...borrowers.value];
    creating.value = false;
    previewUsername.value = created.username;
    previewBorrowerId.value = created.borrower_id;
    if (encryptedMode.value) {
      firstName.value = "";
      lastName.value = "";
      borrowerId.value = "";
      email.value = "";
    } else regenerateIdentity();
    showToast("Created", "Borrower created.");
  } catch (err) {
    showToast("Create failed", toUserFacingErrorMessage(err, "Unable to create borrower."));
  } finally {
    isSaving.value = false;
  }
};

const startEdit = (item: SuperBorrowerItem) => {
  editItem.value = item;
  editUsername.value = item.username;
  editBorrowerId.value = item.borrower_id;
};

const cancelEdit = () => {
  editItem.value = null;
  editUsername.value = "";
  editBorrowerId.value = "";
};

const requestDelete = (item: SuperBorrowerItem) => {
  deleteTarget.value = item;
  stepUpMessage.value = `Type CONFIRM and enter super password to delete ${item.username}.`;
  stepUpVisible.value = true;
};

const closeStepUp = () => {
  stepUpVisible.value = false;
  deleteTarget.value = null;
};

const confirmDelete = async (payload: { superPassword: string; confirmPhrase: string }) => {
  const version = sessionVersion;
  if (!deleteTarget.value) return;
  isSaving.value = true;
  try {
    await deleteSuperBorrower({
      id: deleteTarget.value.id,
      super_password: payload.superPassword,
      confirm_phrase: payload.confirmPhrase,
    });
    if (version !== sessionVersion) return;
    borrowers.value = borrowers.value.filter((item) => item.id !== deleteTarget.value!.id);
    cancelEdit();
    showToast("Deleted", "Borrower deleted.");
    closeStepUp();
  } catch (err) {
    showToast("Delete failed", toUserFacingErrorMessage(err, "Unable to delete borrower."));
  } finally {
    isSaving.value = false;
  }
};

watch(
  formWorkspaceId,
  async (workspaceId) => {
    const version = ++modeVersion;
    encryptedMode.value = null;
    firstName.value = "";
    lastName.value = "";
    borrowerId.value = "";
    email.value = "";
    if (!workspaceId) return;
    try {
      const mode = await getSuperBorrowerEncryptionMode(workspaceId);
      if (version !== modeVersion) return;
      encryptedMode.value = mode;
      if (!mode) regenerateIdentity();
    } catch {
      if (version === modeVersion) showToast("Unable to load", "Could not determine borrower encryption status.");
    }
  },
  { immediate: true },
);

watch(
  () => [authState.userId, authState.isAuthenticated],
  () => {
    sessionVersion++;
    modeVersion++;
    borrowers.value = [];
    workspaces.value = [];
    editItem.value = null;
    deleteTarget.value = null;
    editUsername.value = "";
    editBorrowerId.value = "";
    firstName.value = "";
    lastName.value = "";
    borrowerId.value = "";
    email.value = "";
    search.value = "";
    formWorkspaceId.value = props.scope || "";
    toastTitle.value = "";
    toastMessage.value = "";
    stepUpVisible.value = false;
    encryptedMode.value = null;
  },
);

onUnmounted(() => {
  sessionVersion++;
  modeVersion++;
  borrowers.value = [];
  workspaces.value = [];
});

const initialize = async () => {
  isLoading.value = true;
  error.value = "";
  const version = sessionVersion;
  if (await loadTenants() && version === sessionVersion) await loadBorrowers();
  else isLoading.value = false;
};

onMounted(() => {
  void initialize();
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

.form {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem;
}

.form label {
  display: grid;
  gap: 0.35rem;
}

@media (max-width: 800px) {
  .form {
    grid-template-columns: 1fr 1fr;
  }
}

@media (max-width: 520px) {
  .form {
    grid-template-columns: 1fr;
  }
}
</style>
