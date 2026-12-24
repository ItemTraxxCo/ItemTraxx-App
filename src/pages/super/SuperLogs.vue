<template>
  <main class="page">
    <div class="sa-toolbar">
      <div>
        <h1 class="sa-toolbar-title">Item logs</h1>
        <p class="sa-toolbar-sub">Read-only, immutable cross-tenant logs.</p>
      </div>
    </div>

    <PlatformDialog v-if="record" title="Item log" @close="recordId = ''"
      ><dl>
        <dt>Time</dt>
        <dd>{{ formatDateTime(record.action_time) }}</dd>
        <dt>Workspace</dt>
        <dd>{{ record.workspace?.name || record.workspace_id }}</dd>
        <dt>Action</dt>
        <dd>{{ formatActionLabel(record.action_type) }}</dd>
        <dt>Item</dt>
        <dd>{{ record.item ? `${record.item.name} (${record.item.barcode})` : "Redacted (JIT required)" }}</dd>
        <dt>Borrower</dt>
        <dd>
          {{
            record.borrower
              ? `${record.borrower.username} (${record.borrower.borrower_id})`
              : "Redacted (JIT required)"
          }}
        </dd>
      </dl></PlatformDialog
    >
    <SuperJitAccessBar
      :workspaces="workspaces"
      :default-workspace-id="workspaceFilter"
      @ticket-granted="handleJitGranted"
      @ticket-cleared="handleJitCleared"
    />

    <section class="sa-panel sa-filters log-filters">
      <label
        >Workspace
        <select :disabled="!!props.scope" aria-label="Workspace" v-model="workspaceFilter">
          <option value="all">All workspaces</option>
          <option v-for="t in workspaces" :key="t.id" :value="t.id">{{ t.name }}</option>
        </select>
      </label>
      <label
        >Search
        <input v-model="search" @keyup.enter="loadLogs" type="search" placeholder="Search logs" />
      </label>
      <label
        >Action
        <select v-model="actionFilter">
          <option value="all">All actions</option>
          <option v-for="option in ITEM_LOG_ACTION_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
      <label
        >From
        <input v-model="startAt" type="datetime-local" />
      </label>
      <label
        >To
        <input v-model="endAt" type="datetime-local" />
      </label>
      <button class="sa-btn" @click="loadLogs">Search</button>
    </section>
    <div v-if="!error && !isLoading" class="form-actions inventory-actions"><span class="muted">{{ visibleRows.length }} {{ visibleRows.length === 1 ? "record" : "records" }}</span>
      <button class="sa-btn" @click="exportCsv">Export CSV</button>
      <button class="sa-btn" @click="exportPdf">Export PDF</button>
    </div>

    <BoneyardSkeleton
      name="super-admin-logs-table"
      :loading="isLoading"
      variant="table"
      :rows="7"
      :columns="5"
      label="Loading all logs"
    >
      <template #fixture>
        <BoneyardTableFixture :headers="logFixtureHeaders" :rows="7" />
      </template>

      <div v-if="isLoading">
        <BoneyardTableFixture :headers="logFixtureHeaders" :rows="7" />
      </div>
      <template v-else>
        <p v-if="error" class="sa-error" role="alert">{{ error }} <button class="sa-btn" @click="initialize">Retry</button></p>
        <div v-else class="sa-table-wrap">
          <table class="sa-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Workspace</th>
                <th>Action</th>
                <th>Item</th>
                <th>Borrower</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in visibleRows"
                :key="row.id"
                tabindex="0"
                aria-haspopup="dialog"
                @click="recordId = row.id"
                @keydown.enter.self.prevent="recordId = row.id"
                @keydown.space.prevent="recordId = row.id"
              >
                <td>{{ formatDateTime(row.action_time) }}</td>
                <td>{{ row.workspace?.name || row.workspace_id }}</td>
                <td>{{ formatActionLabel(row.action_type) }}</td>
                <td>{{ row.item ? `${row.item.name} (${row.item.barcode})` : "Redacted (JIT required)" }}</td>
                <td data-session-replay-mask>
                  {{
                    row.borrower
                      ? `${row.borrower.username} (${row.borrower.borrower_id})`
                      : "Redacted (JIT required)"
                  }}
                </td>
              </tr>
              <tr v-if="!visibleRows.length">
                <td colspan="5" class="muted">No matching records.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </BoneyardSkeleton>

    <div v-if="!error" class="form-actions">
      <button class="sa-btn" @click="prevPage" :disabled="page <= 1 || isLoading">Prev</button>
      <span class="muted">Page {{ page }}</span>
      <button class="sa-btn" @click="nextPage" :disabled="isLoading">Next</button>
    </div>

    <div v-if="toastMessage" class="toast">
      <div class="toast-title">{{ toastTitle }}</div>
      <div class="toast-body">{{ toastMessage }}</div>
    </div>
  </main>
</template>

<script setup lang="ts">
import PlatformDialog from "../../components/superadmin/PlatformDialog.vue";
const props = defineProps<{ scope?: string; currentWorkspace?: SuperWorkspace }>();

import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import BoneyardSkeleton from "../../components/BoneyardSkeleton.vue";
import BoneyardTableFixture from "../../components/BoneyardTableFixture.vue";
import SuperJitAccessBar from "../../components/SuperJitAccessBar.vue";
import { handleSuperAdminUnauthorized, isUnauthorizedError } from "../../services/authErrorHandling";
import { listSuperLogs, type SuperLogEntry } from "../../services/superLogsService";
import {
  listWorkspaces as listWorkspaces,
  type SuperWorkspace as SuperWorkspace,
} from "../../services/superWorkspaceService";
import { exportRowsToCsv, exportRowsToPdf } from "../../services/exportService";
import { toUserFacingErrorMessage } from "../../services/appErrors";
import { formatActionLabel, ITEM_LOG_ACTION_OPTIONS } from "../../utils/actionLabel";
import {
  getActiveJitTokenForWorkspace,
  useActiveJitSession,
  type JitTicketScope,
} from "../../store/jitAccessState";

const router = useRouter();
const { activeJitSession } = useActiveJitSession();
const workspaces = ref<SuperWorkspace[]>([]);
const rows = ref<SuperLogEntry[]>([]);
const workspaceFilter = ref(props.scope || "all");
const actionFilter = ref("all");
const search = ref("");
const page = ref(1);
const pageSize = ref(50);
const startAt = ref("");
const endAt = ref("");
const isLoading = ref(false);
const error = ref("");
const toastTitle = ref("");
const toastMessage = ref("");
const logFixtureHeaders = ["Time", "Workspace", "Action", "Item", "Borrower"];
const isBoneyardCapture =
  import.meta.env.VITE_E2E_TEST_UTILS === "true" && new URLSearchParams(window.location.search).has("boneyard");
let toastTimer: number | null = null;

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

const formatDateTime = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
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

const hasJitReadForFilter = computed(() => {
  void activeJitSession.value;
  return (
    workspaceFilter.value !== "all" && Boolean(getActiveJitTokenForWorkspace(workspaceFilter.value, "read_only"))
  );
});

const visibleRows = computed(() =>
  rows.value.map((row) =>
    hasJitReadForFilter.value && row.workspace_id === workspaceFilter.value
      ? row
      : { ...row, item: null, borrower: null },
  ),
);
const recordId = ref("");
const record = computed(() => visibleRows.value.find((row) => row.id === recordId.value));
const handleJitGranted = async (payload: { workspaceId: string; scope: JitTicketScope }) => {
  if (props.scope && payload.workspaceId !== props.scope) return;
  workspaceFilter.value = payload.workspaceId;
  await loadLogs();
};

const handleJitCleared = async () => {
  recordId.value = "";
  rows.value = [];
  await loadLogs();
};

const loadLogs = async () => {
  isLoading.value = true;
  error.value = "";
  try {
    const result = await listSuperLogs({
      workspace_id: workspaceFilter.value,
      action_type: actionFilter.value,
      search: search.value.trim(),
      start_at: startAt.value ? new Date(startAt.value).toISOString() : undefined,
      end_at: endAt.value ? new Date(endAt.value).toISOString() : undefined,
      page: page.value,
      page_size: pageSize.value,
      include_payload: hasJitReadForFilter.value,
    });
    rows.value = result.rows;
  } catch (err) {
    if (isUnauthorizedError(err)) {
      error.value = "Your session expired. Sign in again.";
      await handleSuperAdminUnauthorized(router);
      return;
    }
    error.value = toUserFacingErrorMessage(err, "Unable to load logs.");
  } finally {
    isLoading.value = false;
  }
};

const nextPage = async () => {
  page.value += 1;
  await loadLogs();
};

const prevPage = async () => {
  if (page.value <= 1) return;
  page.value -= 1;
  await loadLogs();
};

const exportCsv = () => {
  if (!rows.value.length) {
    showToast("Export", "No rows to export.");
    return;
  }
  exportRowsToCsv(
    `super-logs-page-${page.value}.csv`,
    ["time", "workspace", "action", "item_name", "item_barcode", "borrower"],
    visibleRows.value.map((row) => ({
      time: formatDateTime(row.action_time),
      workspace: row.workspace?.name ?? row.workspace_id,
      action: formatActionLabel(row.action_type),
      item_name: row.item?.name ?? "",
      item_barcode: row.item?.barcode ?? "",
      borrower: row.borrower ? `${row.borrower.username} (${row.borrower.borrower_id})` : "",
    })),
  );
};

const exportPdf = async () => {
  if (!rows.value.length) {
    showToast("Export", "No rows to export.");
    return;
  }
  await exportRowsToPdf(
    `super-logs-page-${page.value}.pdf`,
    "Super Logs Export",
    ["time", "workspace", "action", "item_name", "item_barcode", "borrower"],
    visibleRows.value.map((row) => ({
      time: formatDateTime(row.action_time),
      workspace: row.workspace?.name ?? row.workspace_id,
      action: formatActionLabel(row.action_type),
      item_name: row.item?.name ?? "",
      item_barcode: row.item?.barcode ?? "",
      borrower: row.borrower ? `${row.borrower.username} (${row.borrower.borrower_id})` : "",
    })),
  );
};

const initialize = async () => {
  isLoading.value = true;
  error.value = "";
  if (await loadTenants()) await loadLogs();
  else isLoading.value = false;
};

onMounted(() => {
  if (!isBoneyardCapture) void initialize();
});
</script>

<style scoped>
.page {
  max-width: 1320px;
  margin: 0 auto;
  padding: 2rem;
}

.form-actions {
  display: flex;
  gap: 0.5rem;
  align-items: center;
  margin-top: 1rem;
  margin-bottom: 1rem;
}

.form-actions .muted {
  font-size: 0.85rem;
  color: var(--muted);
}

.toast {
  position: fixed;
  bottom: 1rem;
  right: 1rem;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 1rem;
  max-width: 20rem;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  z-index: 99;
}

.toast-title {
  font-weight: 600;
  margin-bottom: 0.5rem;
}

.toast-body {
  font-size: 0.85rem;
}
</style>
