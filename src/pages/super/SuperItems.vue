<template>
  <div class="page">
    <div class="sa-toolbar">
      <div>
        <h1 class="sa-toolbar-title">Items</h1>
        <p class="sa-toolbar-sub">Cross-workspace item management.</p>
      </div>
    </div>

    <PlatformDialog v-if="record" title="Item metadata" @close="recordId = ''"
      ><dl>
        <dt>Item ID</dt>
        <dd>
          <code>{{ record.id }}</code>
        </dd>
        <dt>Workspace</dt>
        <dd>{{ workspaceNameById.get(record.workspace_id) || record.workspace_id }}</dd>
        <dt>Status</dt>
        <dd>{{ formatItemStatus(record.status) }}</dd>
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

    <PlatformDialog v-if="creating" form title="New item" @close="creating = false">
      <p v-if="!hasBreakGlassForForm" class="muted">
        Break-glass JIT ticket required to create, update, or delete tenant items.
      </p>
      <form class="form" @submit.prevent="handleCreate">
        <label
          >Workspace<select :disabled="!!props.scope" v-model="formWorkspaceId">
            <option value="">Select workspace</option>
            <option v-for="t in workspaces" :key="t.id" :value="t.id">{{ t.name }}</option>
          </select></label
        >
        <label>Name<input v-model="formName" type="text" /></label>
        <label>Barcode<input v-model="formBarcode" type="text" /></label>
        <label>Serial Number<input v-model="formSerial" type="text" /></label>
        <label
          >Status<select v-model="formStatus">
            <option v-for="status in itemStatusOptions" :key="status" :value="status">
              {{ formatItemStatus(status) }}
            </option>
          </select></label
        >
        <label>Notes<textarea v-model="formNotes" rows="3" /></label>
        <div class="form-actions">
          <button type="button" @click="creating = false">Cancel <kbd>Esc</kbd></button>
          <button type="submit" class="sa-btn primary" :disabled="isSaving">Create</button>
        </div>
      </form>
    </PlatformDialog>

    <section class="sa-panel">
      <div class="sa-filters compact-filters">
        <select :disabled="!!props.scope" aria-label="Workspace" v-model="workspaceFilter" @change="loadItem">
          <option value="all">All workspaces</option>
          <option v-for="t in workspaces" :key="t.id" :value="t.id">{{ t.name }}</option>
        </select>
        <input
          v-model="search"
          @keyup.enter="loadItem"
          type="search"
          :placeholder="hasJitReadForFilter ? 'Name or barcode' : 'Search metadata'"
        />
        <select aria-label="Item status" v-model="statusFilter">
          <option value="all">All statuses</option>
          <option v-for="status in itemStatusOptions" :key="status" :value="status">
            {{ formatItemStatus(status) }}
          </option>
        </select>
        <button type="button" class="sa-btn" @click="loadItem">Search</button>
      </div>
      <div class="form-actions inventory-actions">
        <i v-if="isLoading" class="bone" style="width: 210px" />
        <span v-else class="muted"
          >{{ hasJitReadForFilter ? filteredItem.length : matchingMetadata.length }} records · Break-glass required
          for changes</span
        >
        <button type="button" class="sa-btn" :disabled="isLoading || !hasJitReadForFilter" @click="exportCsv">
          Export CSV
        </button>
        <button type="button" class="sa-btn" :disabled="isLoading || !hasJitReadForFilter" @click="exportPdf">
          Export PDF
        </button>
        <button class="sa-btn primary" @click="creating = true"><Glyph name="plus" />New item</button>
      </div>
      <p v-if="error && !isLoading" class="sa-error" role="alert">{{ error }} <button class="sa-btn" @click="initialize">Retry</button></p>
      <div v-else-if="!hasJitReadForFilter" class="sa-table-wrap">
        <table class="sa-table">
          <colgroup><col v-for="(width, index) in [38, 25, 14, 23]" :key="index" :style="{ width: width + '%' }" /></colgroup>
          <thead>
            <tr>
              <th>Item ID</th>
              <th>Workspace</th>
              <th>Status</th>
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
              <td>{{ formatItemStatus(row.status) }}</td>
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
          <colgroup><col v-for="(width, index) in [31, 29, 23, 17]" :key="index" :style="{ width: width + '%' }" /></colgroup>
          <thead>
            <tr>
              <th>Name</th>
              <th>Workspace</th>
              <th>Barcode</th>
              <th>Status</th>
            </tr>
          </thead>
          <TableLoading v-if="isLoading" :columns="4" />
          <tbody v-else>
            <tr
              v-for="item in filteredItem"
              :key="item.id"
              tabindex="0"
              aria-haspopup="dialog"
              @click="startEdit(item)"
              @keydown.enter.self.prevent="startEdit(item)"
              @keydown.space.prevent="startEdit(item)"
            >
              <td>{{ item.name }}</td>
              <td>{{ workspaceNameById.get(item.workspace_id) || item.workspace_id }}</td>
              <td>{{ item.barcode }}</td>
              <td>
                <span
                  class="sa-tag"
                  :class="
                    item.status === 'available'
                      ? 'ok'
                      : ['checked_out', 'in_repair'].includes(item.status)
                        ? 'warn'
                        : ['damaged', 'lost'].includes(item.status)
                          ? 'critical'
                          : 'info'
                  "
                  >{{ formatItemStatus(item.status) }}</span
                >
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <PlatformDialog v-if="editItem" form title="Edit Item" @close="cancelEdit">
      <form class="form" @submit.prevent="saveEdit">
        <label>Name<input v-model="editName" type="text" /></label>
        <label>Barcode<input v-model="editBarcode" type="text" /></label>
        <label
          >Status<select v-model="editStatus">
            <option v-for="status in itemStatusOptions" :key="status" :value="status">
              {{ formatItemStatus(status) }}
            </option>
          </select></label
        >
        <label>Notes<textarea v-model="editNotes" rows="3" /></label>
        <div class="form-actions">
          <button type="button" class="sa-btn danger" @click="requestDelete(editItem)">Delete</button
          ><button type="submit" class="sa-btn primary" :disabled="isSaving">Save</button
          ><button type="button" class="sa-btn" @click="cancelEdit">Cancel</button>
        </div>
      </form>
    </PlatformDialog>

    <div v-if="toastMessage" class="toast">
      <div class="toast-title">{{ toastTitle }}</div>
      <div class="toast-body">{{ toastMessage }}</div>
    </div>

    <StepUpModal
      :visible="stepUpVisible"
      :title="stepUpTitle"
      :message="stepUpMessage"
      :confirm-label="stepUpConfirm"
      @cancel="closeStepUp"
      @confirm="confirmStepUp"
    />
  </div>
</template>

<script setup lang="ts">
import TableLoading from "../../components/superadmin/TableLoading.vue";
import Glyph from "../../components/manager/Glyph.vue";
const props = defineProps<{ scope?: string; currentWorkspace?: SuperWorkspace }>();
const creating = ref(!props.scope && new URLSearchParams(window.location.search).get("create") === "1");
import PlatformDialog from "../../components/superadmin/PlatformDialog.vue";
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import StepUpModal from "../../components/StepUpModal.vue";
import SuperJitAccessBar from "../../components/SuperJitAccessBar.vue";
import { handleSuperAdminUnauthorized, isUnauthorizedError } from "../../services/authErrorHandling";
import {
  createSuperItem,
  deleteSuperItem,
  listSuperItem,
  listSuperItemMetadata,
  updateSuperItem,
  type SuperItemMetadataRecord,
  type SuperItemRecord,
} from "../../services/superItemService";
import {
  listWorkspaces as listWorkspaces,
  type SuperWorkspace as SuperWorkspace,
} from "../../services/superWorkspaceService";
import { exportRowsToCsv, exportRowsToPdf } from "../../services/exportService";
import { toUserFacingErrorMessage } from "../../services/appErrors";
import { formatItemStatus, ITEM_STATUS_OPTIONS } from "../../utils/itemStatus";
import {
  getActiveJitTokenForWorkspace,
  useActiveJitSession,
  type JitTicketScope,
} from "../../store/jitAccessState";

const router = useRouter();
const { activeJitSession } = useActiveJitSession();
const workspaces = ref<SuperWorkspace[]>([]);
const items = ref<SuperItemRecord[]>([]);
const metadataRows = ref<SuperItemMetadataRecord[]>([]);
const workspaceFilter = ref(props.scope || "all");
const statusFilter = ref("all");
const search = ref("");
const isLoading = ref(false);
const isSaving = ref(false);
const error = ref("");
const formWorkspaceId = ref(props.scope || "");
const formName = ref("");
const formBarcode = ref("");
const formSerial = ref("");
const formStatus = ref("available");
const formNotes = ref("");
const editItem = ref<SuperItemRecord | null>(null);
const editName = ref("");
const editBarcode = ref("");
const editStatus = ref("available");
const editNotes = ref("");
const toastTitle = ref("");
const toastMessage = ref("");
const stepUpVisible = ref(false);
const stepUpTitle = ref("");
const stepUpMessage = ref("");
const stepUpConfirm = ref("Confirm");
const stepUpAction = ref<
  null | { type: "delete"; item: SuperItemRecord } | { type: "status"; item: SuperItemRecord }
>(null);
let toastTimer: number | null = null;
const itemStatusOptions = ITEM_STATUS_OPTIONS;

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
    const data = [row.id, workspace, row.created_at, formatItemStatus(row.status)];
    return (
      (statusFilter.value === "all" || row.status === statusFilter.value) &&
      data.join(" ").toLowerCase().includes(search.value.trim().toLowerCase())
    );
  }),
);
const record = computed(() => matchingMetadata.value.find((row) => row.id === recordId.value));
const handleJitGranted = async (payload: { workspaceId: string; scope: JitTicketScope }) => {
  if (props.scope && payload.workspaceId !== props.scope) return;
  workspaceFilter.value = payload.workspaceId;
  if (payload.scope === "break_glass" && !formWorkspaceId.value) {
    formWorkspaceId.value = payload.workspaceId;
  }
  await loadItem();
};

const handleJitCleared = async () => {
  recordId.value = "";
  items.value = [];
  editItem.value = null;
  await loadItem();
};
const filteredItem = computed(() => {
  if (statusFilter.value === "all") return items.value;
  return items.value.filter((item) => item.status === statusFilter.value);
});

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
  try {
    workspaces.value = (await listWorkspaces("", "all")).filter((w) => !props.scope || w.id === props.scope);
    return true;
  } catch (err) {
    if (isUnauthorizedError(err)) {
      error.value = "Your session expired. Sign in again.";
      await handleSuperAdminUnauthorized(router);
      return;
    }
    error.value = toUserFacingErrorMessage(err, "Unable to load workspaces.");
    return false;
  }
};

const loadItem = async () => {
  isLoading.value = true;
  error.value = "";
  try {
    if (!hasJitReadForFilter.value) {
      items.value = [];
      metadataRows.value = await listSuperItemMetadata(workspaceFilter.value);
      return;
    }
    items.value = await listSuperItem(workspaceFilter.value, search.value.trim());
  } catch (err) {
    if (isUnauthorizedError(err)) {
      error.value = "Your session expired. Sign in again.";
      await handleSuperAdminUnauthorized(router);
      return;
    }
    error.value = toUserFacingErrorMessage(err, "Unable to load items.");
  } finally {
    isLoading.value = false;
  }
};

const exportCsv = () => {
  exportRowsToCsv(
    `super-item-${new Date().toISOString().slice(0, 10)}.csv`,
    ["workspace", "name", "barcode", "serial_number", "status", "notes"],
    filteredItem.value.map((item) => ({
      workspace: workspaceNameById.value.get(item.workspace_id) || item.workspace_id,
      name: item.name,
      barcode: item.barcode,
      serial_number: item.serial_number,
      status: formatItemStatus(item.status),
      notes: item.notes,
    })),
  );
};

const exportPdf = async () => {
  await exportRowsToPdf(
    `super-item-${new Date().toISOString().slice(0, 10)}.pdf`,
    "Super Item Export",
    ["workspace", "name", "barcode", "serial_number", "status", "notes"],
    filteredItem.value.map((item) => ({
      workspace: workspaceNameById.value.get(item.workspace_id) || item.workspace_id,
      name: item.name,
      barcode: item.barcode,
      serial_number: item.serial_number,
      status: formatItemStatus(item.status),
      notes: item.notes,
    })),
  );
};

const handleCreate = async () => {
  if (!formWorkspaceId.value || !formName.value.trim() || !formBarcode.value.trim()) {
    showToast("Invalid input", "Tenant, name, and barcode are required.");
    return;
  }
  isSaving.value = true;
  try {
    const created = await createSuperItem({
      workspace_id: formWorkspaceId.value,
      name: formName.value.trim(),
      barcode: formBarcode.value.trim(),
      serial_number: formSerial.value.trim() || undefined,
      status: formStatus.value,
      notes: formNotes.value.trim() || undefined,
    });
    items.value = [created, ...items.value];
    creating.value = false;
    formName.value = "";
    formBarcode.value = "";
    formSerial.value = "";
    formNotes.value = "";
    showToast("Created", "Item created.");
  } catch (err) {
    showToast("Create failed", toUserFacingErrorMessage(err, "Unable to create item."));
  } finally {
    isSaving.value = false;
  }
};

const startEdit = (item: SuperItemRecord) => {
  editItem.value = item;
  editName.value = item.name;
  editBarcode.value = item.barcode;
  editStatus.value = item.status;
  editNotes.value = item.notes || "";
};

const cancelEdit = () => {
  editItem.value = null;
  editName.value = "";
  editBarcode.value = "";
  editStatus.value = "available";
  editNotes.value = "";
};

const saveEdit = async () => {
  if (!editItem.value) return;
  const requiresStep = ["lost", "retired"].includes(editStatus.value);
  if (requiresStep) {
    stepUpTitle.value = "Confirm Sensitive Status Change";
    stepUpMessage.value = "Type CONFIRM and enter super password to set this status.";
    stepUpConfirm.value = "Apply";
    stepUpAction.value = { type: "status", item: editItem.value };
    stepUpVisible.value = true;
    return;
  }

  isSaving.value = true;
  try {
    const updated = await updateSuperItem({
      id: editItem.value.id,
      name: editName.value.trim(),
      barcode: editBarcode.value.trim(),
      status: editStatus.value,
      notes: editNotes.value.trim(),
    });
    items.value = items.value.map((item) => (item.id === updated.id ? updated : item));
    cancelEdit();
    showToast("Saved", "Item updated.");
  } catch (err) {
    showToast("Update failed", toUserFacingErrorMessage(err, "Unable to update item."));
  } finally {
    isSaving.value = false;
  }
};

const requestDelete = (item: SuperItemRecord) => {
  stepUpTitle.value = "Delete Item";
  stepUpMessage.value = `Type CONFIRM and enter super password to delete ${item.name}.`;
  stepUpConfirm.value = "Delete";
  stepUpAction.value = { type: "delete", item };
  stepUpVisible.value = true;
};

const closeStepUp = () => {
  stepUpVisible.value = false;
  stepUpAction.value = null;
};

const confirmStepUp = async (payload: { superPassword: string; confirmPhrase: string }) => {
  if (!stepUpAction.value) return;
  isSaving.value = true;
  try {
    if (stepUpAction.value.type === "delete") {
      await deleteSuperItem({
        id: stepUpAction.value.item.id,
        super_password: payload.superPassword,
        confirm_phrase: payload.confirmPhrase,
      });
      items.value = items.value.filter((item) => item.id !== stepUpAction.value!.item.id);
      showToast("Deleted", "Item deleted.");
    } else {
      const updated = await updateSuperItem({
        id: stepUpAction.value.item.id,
        name: editName.value.trim(),
        barcode: editBarcode.value.trim(),
        status: editStatus.value,
        notes: editNotes.value.trim(),
        super_password: payload.superPassword,
        confirm_phrase: payload.confirmPhrase,
      });
      items.value = items.value.map((item) => (item.id === updated.id ? updated : item));
      cancelEdit();
      showToast("Saved", "Item updated.");
    }
    closeStepUp();
  } catch (err) {
    showToast("Action failed", toUserFacingErrorMessage(err, "Action failed."));
  } finally {
    isSaving.value = false;
  }
};

const initialize = async () => {
  isLoading.value = true;
  error.value = "";
  if (await loadTenants()) await loadItem();
  else isLoading.value = false;
};

onMounted(() => {
  void initialize();
});
</script>

<style scoped>
/* The global .form-actions (src/styles/base.css) only adds margin-top, not
   margin-bottom, so a button row followed directly by another element (e.g.
   a table) has zero gap between them. Add the missing space here rather
   than changing the global rule, which is used by other pages too. */
.form-actions {
  margin-bottom: 1rem;
}
</style>
