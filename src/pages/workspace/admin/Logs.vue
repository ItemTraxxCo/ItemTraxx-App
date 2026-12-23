<template>
  <ExportDialog label="item logs" :loading="isLoading" :error="error || ''" @csv="exportCsv" @pdf="exportPdf" />
  <div class="page admin-shell">
    <div class="admin-hero">
      <div class="page-nav-left">
        <RouterLink class="button-link" :to="managerRoot">Back</RouterLink>
      </div>
      <h1>Item Logs</h1>
      <button v-if="route.query.origin==='home'" class="quiet" @click="router.back()">× Back to Overview</button>
      <RouterLink v-if="route.query.item||route.query.borrower" :to="route.path">Show all transactions</RouterLink>
      <Transaction v-if="activeLog" :log="activeLog" @close="activeLog=null"/>
      <p class="admin-hero-copy">Filter checkout and return activity, then export the current view to PDF and CSV.</p>
    </div>

    <div class="card admin-section-card">
      <div class="admin-section-header">
        <div>
          <h2>History</h2>
          <p class="admin-section-copy">Search by action, borrower, item, or date range.</p>
        </div>
        <div class="admin-toolbar-actions">
          <button v-if="error" type="button" :disabled="isLoading" @click="loadLogs">Retry</button>
          <button type="button" :disabled="isLoading || Boolean(error)" @click="exportCsv">Export CSV</button>
          <button type="button" :disabled="isLoading || Boolean(error)" @click="exportPdf">Export PDF</button>
        </div>
      </div>
      <div class="form-grid-2">
        <label>
          Search logs
          <TextField v-model="searchQuery" label="Search logs" placeholder="Search by action, borrower, item name, or barcode" />
        </label>
        <label>
          Action
          <select v-model="actionFilter">
            <option value="all">All actions</option>
            <option
              v-for="option in ITEM_LOG_ACTION_OPTIONS"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
        </label>
        <label>
          From
          <input v-model="dateFrom" type="date" />
        </label>
        <label>
          To
          <input v-model="dateTo" type="date" />
        </label>
      </div>
      <p class="muted">Showing {{ filteredLogs.length }} of {{ logs.length }} log entries.</p>
      <BoneyardSkeleton
        name="admin-item-logs-table"
        :loading="isLoading"
        variant="table"
        :rows="7"
        :columns="5"
        label="Loading item logs"
      >
        <template #fixture>
          <BoneyardTableFixture :headers="logFixtureHeaders" :rows="7" />
        </template>

        <div v-if="isLoading">
          <BoneyardTableFixture :headers="logFixtureHeaders" :rows="7" />
        </div>
        <div v-else class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Action</th>
                <th class="tenant-account-column">Tenant Account</th>
                <th>Borrower</th>
                <th>Item</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="log in filteredLogs" :key="log.id" :data-record="log.id" tabindex="0" @click="activeLog=log" @keydown.enter="activeLog=log">
                <td>{{ formatTime(log.action_time) }}</td>
                <td>{{ formatActionLabel(log.action_type) }}</td>
                <td>
                  <span class="tenant-account-cell" data-session-replay-mask :title="log.tenant_account?.auth_email || 'Unknown account'">
                    {{ log.tenant_account?.auth_email || "Unknown account" }}
                  </span>
                </td>
                <td>
                  <span v-if="log.borrower" data-session-replay-mask>
                    {{ log.borrower.username }} ({{ log.borrower.borrower_id }})
                  </span>
                  <span v-else class="muted">-</span>
                </td>
                <td>
                  <span v-if="log.item">
                    {{ log.item.name }} ({{ log.item.barcode }})
                  </span>
                  <span v-else class="muted">-</span>
                </td>
              </tr>
              <tr v-if="!isLoading && !error && !filteredLogs.length">
                <td colspan="5" class="muted">No logs match your search. If you believe this is an error, please contact support.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </BoneyardSkeleton>
      <p v-if="error" class="error" v-app-toast-error>{{ error }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import TextField from "../../../components/manager/TextField.vue";
import ExportDialog from "../../../components/manager/ExportDialog.vue";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { useRecordJump } from "../../../components/manager/navigation";
const route = useRoute();
const router = useRouter();
import BoneyardSkeleton from "../../../components/BoneyardSkeleton.vue";
import BoneyardTableFixture from "../../../components/BoneyardTableFixture.vue";
import { fetchItemLogs, type ItemLog } from "../../../services/itemService";
import { exportRowsToCsv, exportRowsToPdf } from "../../../services/exportService";
import { useManagerContext } from "../../../composables/useManagerContext";
import { formatActionLabel, ITEM_LOG_ACTION_OPTIONS } from "../../../utils/actionLabel";
import { getAuthState } from "../../../store/authState";

const { managerRoot } = useManagerContext();

import Transaction from "../../../components/manager/Transaction.vue";
const activeLog=ref<ItemLog|null>(null)
const logs = ref<ItemLog[]>([]);
const isLoading = ref(true);
const error = ref("");
const searchQuery = ref("");
const actionFilter = ref("all");
const dateFrom = ref("");
const dateTo = ref("");
const auth = getAuthState();
let requestVersion = 0;
const logFixtureHeaders = ["Time", "Action", "Tenant Account", "Borrower", "Item"];
const isBoneyardCapture =
  import.meta.env.VITE_E2E_TEST_UTILS === "true" &&
  new URLSearchParams(window.location.search).has("boneyard");

const filteredLogs = computed(() => {
  const query = searchQuery.value.trim().toLowerCase();
  return logs.value.filter((log) => {
    if (actionFilter.value !== "all" && log.action_type !== actionFilter.value) {
      return false;
    }

    const timestamp = Date.parse(log.action_time);
    if (dateFrom.value) {
      const fromTs = Date.parse(`${dateFrom.value}T00:00:00`);
      if (!Number.isNaN(timestamp) && !Number.isNaN(fromTs) && timestamp < fromTs) {
        return false;
      }
    }
    if (dateTo.value) {
      const toTs = Date.parse(`${dateTo.value}T00:00:00`);
      if (!Number.isNaN(timestamp) && !Number.isNaN(toTs)) {
        const endExclusive = new Date(toTs);
        endExclusive.setDate(endExclusive.getDate() + 1);
        if (timestamp >= endExclusive.getTime()) return false;
      }
    }

    const rawAction = (log.action_type || "").toLowerCase();
    const actionLabel = formatActionLabel(log.action_type).toLowerCase();
    const borrower = log.borrower
      ? `${log.borrower.username} ${log.borrower.borrower_id}`.toLowerCase()
      : "";
    const item = log.item ? `${log.item.name} ${log.item.barcode}`.toLowerCase() : "";
    const tenantAccount = log.tenant_account?.auth_email?.toLowerCase() ?? "";
    return !query || rawAction.includes(query) || actionLabel.includes(query) || borrower.includes(query) || item.includes(query) || tenantAccount.includes(query);
  });
});

const loadLogs = async () => {
  const version = ++requestVersion;
  isLoading.value = true;
  error.value = "";
  try {
    const param=(k:string)=>typeof route.query[k]==="string"&&/^[a-zA-Z0-9_-]+$/.test(String(route.query[k]))?String(route.query[k]):undefined
    const result = await fetchItemLogs({item:param("item"),borrower:param("borrower")});
    const id=param("focus")
    if(id&&!result.some(row=>row.id===id))result.push(...await fetchItemLogs({id}))
    if(!id&&(param("item")||param("borrower"))&&result.length) void router.replace({path:route.path,query:{...route.query,focus:result[0]!.id}})
    if (version === requestVersion) logs.value = result;
  } catch (err) {
    if (version === requestVersion) error.value = err instanceof Error ? err.message : "Unable to load logs. Please sign out completely and sign back in.";
  } finally {
    if (version === requestVersion) isLoading.value = false;
  }
};

const exportRows = computed(() =>
  filteredLogs.value.map((log) => ({
    action_time: formatTime(log.action_time),
    action_type: formatActionLabel(log.action_type),
    tenant_account: log.tenant_account?.auth_email ?? "",
    borrower: log.borrower
      ? `${log.borrower.username} (${log.borrower.borrower_id})`
      : "",
    item: log.item ? `${log.item.name} (${log.item.barcode})` : "",
  }))
);

const exportCsv = () => {
  exportRowsToCsv(
    `item-logs-${new Date().toISOString().slice(0, 10)}.csv`,
    ["action_time", "action_type", "tenant_account", "borrower", "item"],
    exportRows.value
  );
};

const exportPdf = async () => {
  await exportRowsToPdf(
    `item-logs-${new Date().toISOString().slice(0, 10)}.pdf`,
    "Item Logs Export",
    ["action_time", "action_type", "tenant_account", "borrower", "item"],
    exportRows.value
  );
};

const formatTime = (value: string) => {
  const date = new Date(value);
  return date.toLocaleString();
};

onMounted(() => {
  if (isBoneyardCapture) return;
  void loadLogs();
});
watch(() => [auth.userId, auth.workspaceContextId, auth.isAuthenticated], () => {
  requestVersion++;
  logs.value = [];
  searchQuery.value = '';
  error.value = '';
  if (auth.isAuthenticated && auth.workspaceContextId && !isBoneyardCapture) void loadLogs();
  else isLoading.value = false;
});
onUnmounted(() => { requestVersion++; logs.value = []; searchQuery.value = ''; });
watch(()=>[route.query.item,route.query.borrower].join(":"),()=>void loadLogs())
useRecordJump(isLoading,()=>{},()=>{searchQuery.value=dateFrom.value=dateTo.value="";actionFilter.value="all"})
</script>

<style scoped>
.tenant-account-column { width: 13rem; }
.tenant-account-cell {
  display: inline-block;
  max-width: min(24vw, 13rem);
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
  white-space: nowrap;
}
</style>
